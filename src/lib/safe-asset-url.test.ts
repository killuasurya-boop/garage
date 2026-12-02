import { describe, expect, it } from "vitest";

import { AssetUrlError, assetUrlBlockReason, fetchAsset } from "@/lib/safe-asset-url";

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
    await expect(fetchAsset("https://cdn.example.com/a.mp4", {}, fetcher)).rejects.toBeInstanceOf(AssetUrlError);
  });

  it("mengembalikan respons untuk host publik", async () => {
    const fetcher = async () => new Response("ok", { status: 200 });
    const res = await fetchAsset("https://cdn.example.com/a.mp4", {}, fetcher);
    expect(res.status).toBe(200);
  });
});
