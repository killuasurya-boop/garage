import { ChevronDown, Plus } from "lucide-react";

import type { MenuItem } from "@/lib/garage-api-types";
import { MenuPhoto } from "../menu-card";
import { itemHasPromo, rupiah, variantPrice } from "../order-ui";
import { checkoutPairings } from "./menu-v5-model";

export function CheckoutPairings({ catalog, lines, bestSellers, onAdd }: {
  catalog: MenuItem[];
  lines: { item: MenuItem }[];
  bestSellers: ReadonlySet<string>;
  onAdd: (itemId: string, variantId: string, delta: number) => void;
}) {
  const items = checkoutPairings(catalog, lines.map((line) => line.item), bestSellers);
  if (!items.length) return null;

  return (
    <details open className="group rounded-lg border border-garage-line bg-garage-bg-2/60 px-3.5" data-testid="checkout-pairings">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-white [&::-webkit-details-marker]:hidden">
        {items.some(itemHasPromo) ? "Hemat dengan pendamping promo" : "Cocok dinikmati bersama"}
        <ChevronDown aria-hidden className="size-4 text-garage-dim group-open:rotate-180" />
      </summary>
      <ul>
        {items.map((item) => {
          const variant = item.variants[0];
          const amount = variantPrice(item, variant);
          const price = rupiah.format(amount);
          return (
            <li key={item.id} className="flex items-center gap-3 border-t border-garage-line py-2">
              <span aria-hidden className="relative size-11 shrink-0 overflow-hidden rounded-lg bg-garage-bg-1">
                <MenuPhoto item={item} hideLabel iconClassName="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-semibold text-white">{item.name}</p>
                {amount < variant.price && (
                  <span className="text-xs font-semibold text-emerald-300">Hemat {rupiah.format(variant.price - amount)}</span>
                )}
                <p className="font-mono text-sm tabular-nums text-garage-dim">{price}</p>
              </div>
              <button
                type="button"
                className="garage-press flex size-11 shrink-0 items-center justify-center rounded-full border border-garage-red/60 bg-garage-red/10 text-white hover:bg-garage-red"
                aria-label={`Tambah ${item.name}, ${price}`}
                onClick={() => onAdd(item.id, variant.id, 1)}
              >
                <Plus className="size-5" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
