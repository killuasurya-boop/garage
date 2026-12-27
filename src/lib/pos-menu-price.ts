type Promo = { promoActive?: boolean | null; promoPrice?: number | null };

// Keep in sync with effectiveMenuPrice in garage-service.
export function posVariantPrice(price: number, promo: Promo) {
  const offer = promo.promoPrice;
  return promo.promoActive && offer != null && offer > 0 && offer < price ? offer : price;
}

export function menuPriceSummary(item: Promo & { variants: readonly { price: number }[] }) {
  const prices = item.variants.map(variant => variant.price);
  const original = prices.length ? Math.min(...prices) : 0;
  return {
    original,
    minimum: posVariantPrice(original, item),
    hasPromo: prices.some(price => posVariantPrice(price, item) < price),
  };
}
