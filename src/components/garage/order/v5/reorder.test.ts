import { expect, it } from "vitest";
import type { MenuItem } from "@/lib/garage-api-types";
import { encodeReorder, reorderKey, reviewReorder } from "./reorder";

const latte: MenuItem = {
  id: "latte", name: "Latte", category: "Coffee", section: "Bar", stock: "ready", prep: "3m", tags: [],
  variants: [{ id: "hot", label: "Hot", price: 20000 }, { id: "ice", label: "Cold", price: 23000 }],
};
const line = { itemId: "latte", variantId: "ice", qty: 2, note: "rahasia", price: 100 };
const raw = encodeReorder([line]);

it("memisahkan outlet dan pelanggan, tanpa catatan atau harga lama", () => {
  expect(reorderKey("A")).not.toBe(reorderKey("B"));
  expect(reorderKey("A", "id")).not.toBe(reorderKey("A"));
  expect(JSON.parse(raw!)).toEqual({ "latte::ice": 2 });
});

it("memakai promo terbaru dan tidak mengganti varian yang hilang", () => {
  const data = encodeReorder([line, { ...line, variantId: "old" }]);
  const review = reviewReorder(data, [{ ...latte, promoActive: true, promoPrice: 18000 }], false);
  expect(review).toMatchObject({ cart: { "latte::ice": 2 }, subtotal: 36000, skipped: 1, count: 2 });
});

it("menolak data rusak, event, stok habis, produk tersembunyi dan mitra terblokir", () => {
  expect(encodeReorder([{ ...line, itemId: "event:1" }])).toBeNull();
  expect(reviewReorder("invalid", [latte], false)).toBeNull();
  for (const patch of [{ stock: "sold_out" as const }, { showInDigitalMenu: false }, { status: "archived" as const },
    { partner: { name: "Mitra", label: "Tutup" } }, { variants: [] }]) {
    expect(reviewReorder(raw, [{ ...latte, ...patch }], false)?.count).toBe(0);
  }
  const partner = { ...latte, partner: { name: "Mitra", label: null } };
  expect(reviewReorder(raw, [partner], true)?.count).toBe(0);
  expect(reviewReorder(raw, [partner], false)?.count).toBe(2);
});
