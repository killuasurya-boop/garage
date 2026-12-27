import type { CartLine } from "./garage-api-types";

const KEY = "garage:pos:reload:v1";
const MAX_AGE = 10 * 60_000;

export type Recovery = { review: true } | { review: false; items: CartLine[] };

function valid(line: CartLine) {
  return !!line && typeof line.itemId === "string" && !!line.itemId &&
    typeof line.variantId === "string" && !!line.variantId &&
    Number.isSafeInteger(line.qty) && line.qty >= 1 && line.qty <= 999;
}
function products(items: CartLine[]) {
  return items.map(({ itemId, variantId, qty }) => ({ itemId, variantId, qty }));
}

// Only on pagehide, never a live mirror another tab could clone. No notes,
// customer, authorization, prices, discounts or payment data.
export function saveForReload(scope: string, cart: CartLine[], review: boolean, time = Date.now()) {
  try {
    sessionStorage.removeItem(KEY);
    if (!scope || (!review && !cart.length)) return;
    const value: Recovery = review || !cart.every(valid)
      ? { review: true } : { review: false, items: products(cart) };
    sessionStorage.setItem(KEY, JSON.stringify({ scope, time, value }));
  } catch { /* Storage is optional; never prevent the existing unload warning. */ }
}

export type ReloadOffer = { scope: string; time: number; value: Recovery };

export function keepReloadOffer(scope: string, offer: ReloadOffer) {
  if (!scope || scope !== offer.scope) return;
  saveForReload(scope, offer.value.review ? [] : offer.value.items, offer.value.review, offer.time);
}

export function takeReload(scope: string): Recovery | null {
  return takeReloadOffer(scope)?.value ?? null;
}

export function takeReloadOffer(scope: string): ReloadOffer | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (!raw || !scope || navigation?.type !== "reload") return null;
    const { scope: owner, time, value } = JSON.parse(raw);
    const age = Date.now() - time;
    if (scope !== owner || !Number.isFinite(time) || age < 0 || age > MAX_AGE) return null;
    if (value?.review === true) return { scope, time, value: { review: true } };
    if (value?.review !== false || !Array.isArray(value.items) || !value.items.length ||
        !value.items.every(valid)) return null;
    return { scope, time, value: { review: false, items: products(value.items) } };
  } catch { return null; }
}
