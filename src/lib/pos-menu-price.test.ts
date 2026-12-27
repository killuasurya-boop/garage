import { expect, it } from "vitest";
import { menuPriceSummary, posVariantPrice } from "./pos-menu-price";

const variants = [{ price: 20000 }, { price: 10000 }];

it.each([
  [true, 15000, 10000, true],
  [true, 20000, 10000, false],
  [true, 0, 10000, false],
  [false, 5000, 10000, false],
  [true, 5000, 5000, true],
] as const)("promo %s at %i respects the cheapest variant", (promoActive, promoPrice, minimum, hasPromo) => {
  const item = { variants, promoActive, promoPrice };
  expect(menuPriceSummary(item)).toEqual({ minimum, original: 10000, hasPromo });
  expect(Math.min(...variants.map(v => posVariantPrice(v.price, item)))).toBe(minimum);
});
