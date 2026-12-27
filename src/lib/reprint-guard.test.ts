import { afterEach, expect, it, vi } from "vitest";
import { claimReprint } from "./reprint-guard";

afterEach(() => { vi.unstubAllGlobals(); });

it.each([1, 3, 4])("accepts audited claim %i including supervisor overage", async (count) => {
  const data = { count, max: 3, remaining: 3 - count };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data })));
  expect(await claimReprint("POS-1")).toEqual({ ok: true, remaining: data.remaining });
});

it.each([
  {}, { data: {} }, { data: { count: 0, max: 3, remaining: 3 } },
  { data: { count: 1, max: 3, remaining: 1 } }, { data: { count: "1", max: 3, remaining: 2 } },
])("rejects unverified responses %#", async (body) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
  expect((await claimReprint("POS-1")).ok).toBe(false);
});

it("blocks duplicate claims and unlocks after network, login and quota errors", async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response("<html>login</html>"))
    .mockResolvedValueOnce(Response.json({ error: { message: "Batas" } }, { status: 429 }));
  vi.stubGlobal("fetch", request);
  const first = claimReprint("POS-1");
  expect((await claimReprint("POS-1")).ok).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
  expect((await first).ok).toBe(false);
  expect((await claimReprint("POS-1")).ok).toBe(false);
  expect(await claimReprint("POS-1")).toEqual({ ok: false, message: "Batas" });
  expect(request).toHaveBeenCalledTimes(3);
});
