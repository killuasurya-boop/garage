import { afterEach, expect, it, vi } from "vitest";
import { keepReloadOffer, saveForReload, takeReload, takeReloadOffer } from "./pos-recovery";
import { confirmedSale, saleContext } from "./pos-offline-rules";
import { markAttemptAfterError } from "./idempotency-client";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
function session(type = "reload") {
  let raw = "";
  vi.stubGlobal("sessionStorage", {
    removeItem: () => { raw = ""; },
    setItem: (_key: string, value: string) => { raw = value; },
    getItem: () => raw,
  });
  vi.stubGlobal("performance", { getEntriesByType: () => [{ type }] });
  return () => raw;
}
const item = { itemId: "coffee", variantId: "hot", qty: 2 };
it("offers only the product selection once, never contact, notes or prices", () => {
  const read = session();
  const line = { ...item, note: "private", phone: "private", price: 123 };
  saveForReload("one", [line], false);
  expect(read()).not.toContain("private");
  expect(takeReload("one")).toEqual({ review: false, items: [item] });
  expect(takeReload("one")).toBeNull();
});
it("requires matching shift and a reload, with no fallback to another account", () => {
  session();
  saveForReload("one", [item], false);
  expect(takeReload("other")).toBeNull();
  expect(takeReload("one")).toBeNull();
  session("back_forward");
  saveForReload("one", [item], false);
  expect(takeReload("one")).toBeNull();
});
it("dua kali reload mempertahankan tawaran tanpa memperpanjang umur atau mengganti shift", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  session();
  saveForReload("one", [item], false);
  const offer = takeReloadOffer("one")!;
  vi.setSystemTime(Date.now() + 300000);
  keepReloadOffer("two", offer);
  expect(takeReload("two")).toBeNull();
  keepReloadOffer("one", offer);
  const again = takeReloadOffer("one")!;
  expect(again).toEqual(offer);
  vi.setSystemTime(Date.now() + 301000);
  keepReloadOffer("one", again);
  expect(takeReload("one")).toBeNull();
});
it("transaksi belum pasti tetap hanya peringatan setelah reload kedua", () => {
  session();
  saveForReload("one", [item], true);
  keepReloadOffer("one", takeReloadOffer("one")!);
  expect(takeReload("one")).toEqual({ review: true });
});
it("expires old selections", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  session();
  saveForReload("one", [item], false);
  vi.setSystemTime(Date.now() + 601000);
  expect(takeReload("one")).toBeNull();
});
it("never restores an attempted sale as a new basket", () => {
  const read = session();
  saveForReload("one", [item], true);
  expect(read()).not.toContain("coffee");
  expect(takeReload("one")).toEqual({ review: true });
});
it("keeps an uncertain attempt after a malformed successful response", () => {
  expect(markAttemptAfterError({ key: "k", fingerprint: "f" }, { status: 200 }).uncertain).toBe(true);
});
it("requires a nonempty order id and number before deleting offline sales", () => {
  for (const body of [null, {}, { data: {} }, { data: { orderNo: "123" } },
    { data: { orderId: "a", orderNo: " " } }, { error: {}, data: { orderId: "a", orderNo: "1" } }]) {
    expect(confirmedSale(body)).toBe(false);
  }
  expect(confirmedSale({ data: { orderId: "a", orderNo: "1" } })).toBe(true);
  expect(saleContext("a", "b:c")).not.toBe(saleContext("a:b", "c"));
});
