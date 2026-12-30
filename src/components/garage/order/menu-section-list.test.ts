import { expect, it } from "vitest";
import type { MenuItem } from "@/lib/garage-api-types";
import { buildMenuGroups } from "./menu-section-list";
import { availableFirst, menuSearchIndex, searchMenu } from "./v5/menu-v5-model";

const coffee: MenuItem = {
  id: "a", name: "Coffee Latte", category: "Coffee", section: "Bar", tags: [], prep: "5m",
  stock: "ready", variants: [{ id: "reg", price: 20000, label: "Regular" }],
};
const partner = { name: "Kedai", label: null };
const other = { ...coffee, id: "b", name: "Latte", partner };
const dimsum = { ...other, id: "c", name: "Dimsum", category: "Dimsum" };
const food = { ...coffee, id: "d", name: "Nasi Goreng", category: "Makanan" };

it("memisahkan kategori campuran dan menempatkan semua mitra setelah Garage", () => {
  const groups = buildMenuGroups([dimsum, other, coffee, food]);
  expect(groups.map((group) => group.category)).toEqual(["Coffee", "Makanan", "Mitra · Dimsum", "Mitra · Coffee"]);
  expect(groups.flatMap((g) => g.sections.flatMap((s) => s.items))).toEqual([coffee, food, dimsum, other]);
});

it("mendahulukan Garage di pencarian dan filter tanpa menyembunyikan mitra", () => {
  expect(searchMenu(menuSearchIndex([other, coffee]), "latte")).toEqual([coffee, other]);
  expect([other, coffee].sort(availableFirst)).toEqual([coffee, other]);
  expect(searchMenu(menuSearchIndex([dimsum, coffee]), "dimsum")).toEqual([dimsum]);
});
