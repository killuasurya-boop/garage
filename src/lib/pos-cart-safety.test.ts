import { afterEach, expect, it, vi } from "vitest";
import { changeParking, createActionGate, parkedSnapshot, parkingKey } from "./pos-cart-safety";
import type { ParkedOrder } from "@/components/garage/garage-app-helpers";

const key = parkingKey("staff", "outlet");
function bill(id: string): ParkedOrder {
  return { id, label: id, parkedAt: "2026-01-01T10:00:00Z", cart: [{ itemId: "coffee", variantId: "hot", qty: 1 }],
    itemCount: 1, estimatedTotal: 100, guestName: "", guestPhone: "", memberPhone: "", voucherCode: "",
    orderType: "takeaway", selectedTableNumber: "", posCustomerMode: "guest" };
}
function storage(rows: ParkedOrder[]) {
  let raw = JSON.stringify(rows);
  const setItem = vi.fn((_key: string, value: string) => { raw = value; });
  vi.stubGlobal("localStorage", { getItem: () => raw, setItem });
  return setItem;
}
afterEach(() => { vi.unstubAllGlobals(); });

it("separates users, outlets and delimiter collisions", () => {
  expect(new Set([key, parkingKey("b","outlet"), parkingKey("staff","b"),
    parkingKey("a:b","c"), parkingKey("a","b:c")]).size).toBe(5);
  expect(() => parkingKey("", "b")).toThrow();
});
it("does not drop the 20th bill and swaps at capacity in one write", async () => {
  const rows = Array.from({ length: 20 }, (_, i) => bill(String(i)));
  const write = storage(rows);
  const apply = vi.fn();
  expect(await changeParking(key, rows, null, bill("new"), () => true, apply)).toContain("penuh");
  expect(apply).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(await changeParking(key, rows, "0", bill("new"), () => true, apply)).toBeNull();
  expect(write).toHaveBeenCalledOnce();
  expect(parkedSnapshot(key)).toEqual([bill("new"), ...rows.slice(1)]);
});
it("keeps the cart if storage fails", async () => {
  storage([]).mockImplementation(() => { throw new Error("quota"); });
  const apply = vi.fn();
  expect(await changeParking(key, [], null, bill("a"), () => true, apply)).toBeTruthy();
  expect(apply).not.toHaveBeenCalled();
});
it("does not overwrite malformed records, stale tabs or a changed cart", async () => {
  const apply = vi.fn();
  const write = storage([bill("a")]);
  expect(await changeParking(key, [], null, bill("b"), () => true, apply)).toBeTruthy();
  expect(await changeParking(key, [bill("a")], "a", null, () => false, apply)).toBeTruthy();
  expect(write).not.toHaveBeenCalled();
  const bad = storage([{ ...bill("a"), cart: [] }]);
  expect(await changeParking(key, [], null, bill("new"), () => true, apply)).toBeTruthy();
  expect(bad).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});
it("does not replay a double tap and unlocks after failure", async () => {
  const run = createActionGate();
  const second = vi.fn(async () => {});
  const first = run(async () => { await Promise.resolve(); throw new Error("offline"); });
  await run(second);
  await expect(first).rejects.toThrow("offline");
  expect(second).not.toHaveBeenCalled();
  await run(second);
  expect(second).toHaveBeenCalledOnce();
});
