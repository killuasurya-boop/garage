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

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Fetch aset dengan guard SSRF: validasi tiap lompatan redirect (manual),
 * tanpa kredensial, batas waktu. Dipakai pengganti `fetch(assetUrl)` di publisher.
 */
export async function fetchAsset(
  rawUrl: string,
  init: RequestInit = {},
  fetcher: Fetcher = fetch,
): Promise<Response> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    assertAssetUrl(current);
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
