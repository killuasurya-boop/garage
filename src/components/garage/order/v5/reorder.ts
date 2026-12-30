import type { MenuItem } from "@/lib/garage-api-types";
import { cartKey, variantPrice } from "../order-ui";
import { restoreCart } from "./saved-cart";

export function reorderKey(outlet?: string | null, member?: string) {
  return `garage:reorder:v1:${outlet || "main"}:${member ? "member-" + member : "guest"}`;
}

// Hanya ambil identitas produk dan jumlah dari payload yang diakui server.
export function encodeReorder(items: unknown): string | null {
  if (!Array.isArray(items) || !items.length) return null;
  const cart: Record<string, number> = {};
  for (const row of items) {
    if (typeof row?.itemId !== "string" || !row.itemId || row.itemId.startsWith("event:") ||
        typeof row.variantId !== "string" || !row.variantId || row.itemId.includes("::") || row.variantId.includes("::") ||
        !Number.isInteger(row.qty) || row.qty < 1 || row.qty > 99) return null;
    cart[cartKey(row.itemId, row.variantId)] = row.qty;
  }
  return JSON.stringify(cart);
}

export function rememberReorder(key: string, items: unknown) {
  try {
    const value = encodeReorder(items);
    if (value) window.localStorage.setItem(key, value);
  } catch { /* Checkout tetap berhasil saat penyimpanan diblokir. */ }
}

export function reviewReorder(raw: string | null, menu: MenuItem[], blockPartners: boolean) {
  if (!raw) return null;
  let saved: unknown;
  try { saved = JSON.parse(raw); } catch { return null; }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return null;
  const keys = Object.keys(saved);
  if (!keys.length || keys.some((key) => key.split("::").length !== 2)) return null;
  const allowed = menu.filter((item) => item.status !== "archived" && item.showInDigitalMenu !== false &&
    item.productType !== "bundle" && !(item.partner && (blockPartners || item.partner.label)));
  const cart = restoreCart({ cart: saved }, allowed)?.cart ?? {};
  const lines = Object.entries(cart).map(([key, qty]) => {
    const [itemId, variantId] = key.split("::");
    const item = allowed.find((entry) => entry.id === itemId)!;
    const variant = item.variants.find((entry) => entry.id === variantId)!;
    return { key, item, variant, qty, amount: variantPrice(item, variant) * qty };
  });
  return {
    cart, lines, skipped: keys.length - lines.length,
    count: lines.reduce((sum, line) => sum + line.qty, 0),
    subtotal: lines.reduce((sum, line) => sum + line.amount, 0),
  };
}
