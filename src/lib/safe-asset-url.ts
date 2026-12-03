// =============================================================================
// Pengaman SSRF untuk URL aset publishing (audit Des 2026, F2).
//
// Beberapa publisher (TikTok, YouTube) membuat SERVER Garage mengunduh
// `assetUrl` yang diberi pengguna (`marketing:write`). Tanpa validasi, URL bisa
// menunjuk ke alamat internal (localhost, 169.254.169.254 metadata VM, IP privat)
// → SSRF. Guard ini (pola sama dengan `mcp-photo-staging.ts`):
//  - hanya https, tanpa kredensial, port 443 saja;
//  - TOLAK semua IP literal (v4/v6) dan nama host internal (localhost/.local/
//    .internal/metadata.google.internal) — aset sah selalu di host publik;
//  - resolusi DNS tiap lompatan: tolak bila host publik ternyata mengarah ke
//    alamat privat/reserved (DNS rebinding) — cek teks hostname saja tak cukup;
//  - redirect diikuti manual, tiap lompatan dicek ulang, tanpa kredensial.
// Aset sah = media publik milik Owner (domain app / CDN), jadi memblokir IP
// literal & host internal tidak menghalangi pemakaian normal.
// =============================================================================

const DOWNLOAD_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;

const INTERNAL_HOST_SUFFIXES = [".local", ".internal", ".localhost"];
const INTERNAL_HOST_EXACT = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
]);

export class AssetUrlError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
    this.name = "AssetUrlError";
  }
}

/** Alasan URL aset ditolak, atau null bila boleh. Murni — dites di safe-asset-url.test.ts. */
export function assetUrlBlockReason(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return "URL aset tidak valid.";
  }
  if (url.protocol !== "https:") return "URL aset hanya boleh https.";
  if (url.username || url.password) return "URL aset tidak boleh memuat kredensial.";
  if (url.port && url.port !== "443") return "URL aset tidak boleh memakai port khusus.";
  const host = url.hostname.toLowerCase();
  // IPv6 literal: URL menormalkan jadi "[....]" → hostname mengandung ":".
  if (host.includes(":") || host.startsWith("[")) return "URL aset harus nama host publik, bukan alamat IP.";
  // IPv4 literal (termasuk 127.x, 10.x, 169.254.x, 192.168.x, 172.16-31.x, 0.0.0.0).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return "URL aset harus nama host publik, bukan alamat IP.";
  if (INTERNAL_HOST_EXACT.has(host) || INTERNAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return "URL aset tidak boleh menunjuk ke alamat internal.";
  }
  return null;
}

export function assertAssetUrl(rawUrl: string) {
  const reason = assetUrlBlockReason(rawUrl);
  if (reason) throw new AssetUrlError("ASSET_URL_DITOLAK", reason, 403);
}

/** true bila IP (v4/v6) privat, loopback, link-local, atau reserved. */
export function isPrivateAddress(ip: string): boolean {
  const addr = ip.trim().toLowerCase();
  // IPv4-mapped IPv6 (::ffff:a.b.c.d) → nilai v4 di belakang yang menentukan.
  const mapped = addr.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (addr.includes(":")) {
    // IPv6: loopback/unspecified, ULA (fc00::/7), link-local (fe80::/10).
    if (addr === "::1" || addr === "::") return true;
    const head = addr.replace(/^\[|\]$/g, "");
    if (/^f[cd][0-9a-f]{2}:/.test(head)) return true; // fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(head)) return true; // fe80::/10
    return false;
  }
  const parts = addr.split(".");
  if (parts.length !== 4) return true; // bentuk tak dikenal → anggap tak aman
  const o = parts.map((p) => Number(p));
  if (o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = o;
  if (a === 0 || a === 10 || a === 127) return true; // this-net, privat, loopback
  if (a === 169 && b === 254) return true; // link-local (metadata VM)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 168) return true; // 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 192 && b === 0 && o[2] === 0) return true; // 192.0.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18/15
  if (a >= 224) return true; // multicast/reserved (224/3)
  return false;
}

type Resolver = (hostname: string) => Promise<string[]>;

const defaultResolver: Resolver = async (hostname) => {
  const { lookup } = await import("node:dns/promises");
  const records = await lookup(hostname, { all: true });
  return records.map((record) => record.address);
};

/** Tolak host yang (setelah resolusi DNS) mengarah ke alamat privat/reserved. */
export async function assertResolvedHostPublic(hostname: string, resolver: Resolver = defaultResolver) {
  let addresses: string[];
  try {
    addresses = await resolver(hostname);
  } catch {
    throw new AssetUrlError("ASSET_URL_DITOLAK", "Nama host aset tidak dapat diresolusi.", 502);
  }
  if (addresses.length === 0) {
    throw new AssetUrlError("ASSET_URL_DITOLAK", "Nama host aset tidak dapat diresolusi.", 502);
  }
  if (addresses.some((address) => isPrivateAddress(address))) {
    throw new AssetUrlError("ASSET_URL_DITOLAK", "Nama host aset mengarah ke alamat internal.", 403);
  }
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Fetch aset dengan guard SSRF: validasi tiap lompatan redirect (manual),
 * tanpa kredensial, batas waktu. Dipakai pengganti `fetch(assetUrl)` di publisher.
 */
export async function fetchAsset(
  rawUrl: string,
  init: RequestInit = {},
  fetcher: Fetcher = fetch,
  resolver: Resolver = defaultResolver,
): Promise<Response> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    assertAssetUrl(current);
    await assertResolvedHostPublic(new URL(current).hostname, resolver);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
      const response = await fetcher(current, {
        ...init,
        method: init.method ?? "GET",
        redirect: "manual",
        credentials: "omit",
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get("location");
        if (!next) throw new AssetUrlError("ASSET_URL_GAGAL", "Sumber aset mengalihkan tanpa tujuan.", 502);
        current = new URL(next, current).toString();
        continue;
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new AssetUrlError("ASSET_URL_GAGAL", "Terlalu banyak pengalihan saat mengambil aset.", 502);
}
