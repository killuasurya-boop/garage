import { describe, expect, it } from "vitest";

import { AssetUrlError, assetUrlBlockReason, fetchAsset, isPrivateAddress } from "@/lib/safe-asset-url";

// Resolver publik palsu agar tes hermetik (tanpa DNS nyata).
const publicResolver = async () => ["93.184.216.34"];

describe("assetUrlBlockReason (F2 SSRF)", () => {
  it("menerima URL https publik", () => {
    expect(assetUrlBlockReason("https://cdn.garagecoffee.id/video/promo.mp4")).toBeNull();
    expect(assetUrlBlockReason("https://storage.googleapis.com/bucket/a.mp4")).toBeNull();
  });

  it("menolak non-https, kredensial, port khusus", () => {
    expect(assetUrlBlockReason("http://cdn.example.com/a.mp4")).toMatch(/https/);
    expect(assetUrlBlockReason("https://user:pass@cdn.example.com/a.mp4")).toMatch(/kredensial/);
    expect(assetUrlBlockReason("https://cdn.example.com:8080/a.mp4")).toMatch(/port/);
  });

  it("menolak IP literal & alamat internal (target SSRF)", () => {
    for (const u of [
      "https://169.254.169.254/latest/meta-data/",
      "https://127.0.0.1/a.mp4",
      "https://10.0.0.5/a.mp4",
      "https://192.168.1.10/a.mp4",
      "https://[::1]/a.mp4",
      "https://localhost/a.mp4",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://db.internal/a.mp4",
      "https://host.local/a.mp4",
    ]) {
      expect(assetUrlBlockReason(u), u).not.toBeNull();
    }
  });

  it("menolak URL tak valid", () => {
    expect(assetUrlBlockReason("bukan-url")).not.toBeNull();
  });
});

describe("fetchAsset", () => {
  it("melempar sebelum fetch bila URL internal", async () => {
    let called = false;
    const fetcher = async () => {
      called = true;
      return new Response("x");
    };
    await expect(fetchAsset("https://169.254.169.254/x", {}, fetcher)).rejects.toBeInstanceOf(AssetUrlError);
    expect(called).toBe(false);
  });

  it("memvalidasi ulang tujuan redirect (redirect ke internal ditolak)", async () => {
    const fetcher = async (url: string) => {
      if (url === "https://cdn.example.com/a.mp4") {
        return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/" } });
      }
      return new Response("should-not-reach", { status: 200 });
    };
    await expect(fetchAsset("https://cdn.example.com/a.mp4", {}, fetcher, publicResolver)).rejects.toBeInstanceOf(
      AssetUrlError,
    );
  });

  it("menolak host publik yang resolusi DNS-nya mengarah ke IP privat (rebinding)", async () => {
    let called = false;
    const fetcher = async () => {
      called = true;
      return new Response("x");
    };
    const rebindResolver = async () => ["169.254.169.254"];
    await expect(fetchAsset("https://cdn.example.com/a.mp4", {}, fetcher, rebindResolver)).rejects.toBeInstanceOf(
      AssetUrlError,
    );
    expect(called).toBe(false);
  });

  it("mengembalikan respons untuk host publik", async () => {
    const fetcher = async () => new Response("ok", { status: 200 });
    const res = await fetchAsset("https://cdn.example.com/a.mp4", {}, fetcher, publicResolver);
    expect(res.status).toBe(200);
  });
});

describe("isPrivateAddress", () => {
  it("menandai IP privat/loopback/link-local/reserved", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.5",
      "192.168.1.10",
      "172.16.0.1",
      "172.31.255.255",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "fe80::1",
      "fc00::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it("membiarkan IP publik", () => {
    for (const ip of ["93.184.216.34", "8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:2800:220:1:248:1893:25c8:1946"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });
});
