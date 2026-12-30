"use client";

import { useSyncExternalStore, useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import type { MenuItem } from "@/lib/garage-api-types";
import { rupiah } from "../order-ui";
import { VariantPhoto } from "../menu-card";
import { displayVariantLabel } from "./menu-v5-model";
import { reviewReorder } from "./reorder";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}

export function ReorderV5({ storageKey, menu, blockPartners, onRestore }: {
  storageKey: string;
  menu: MenuItem[];
  blockPartners: boolean;
  onRestore: (cart: Record<string, number>) => void;
}) {
  const [removed, setRemoved] = useState(false);
  const raw = useSyncExternalStore(subscribe, () => {
    try {
      if (window.localStorage.getItem("garage:trackedOrder")) return null;
      return window.localStorage.getItem(storageKey);
    } catch { return null; }
  }, () => null);
  const order = reviewReorder(raw, menu, blockPartners);
  if (removed || !order) return null;

  return (
    <div className="mt-3 flex items-center gap-2 rounded-xl border border-garage-line bg-garage-bg-2/60 px-3">
      <details
        className="peer group min-w-0 flex-1 scroll-mt-20"
        data-testid="reorder"
        onToggle={({ currentTarget }) => {
          if (currentTarget.open && currentTarget.getBoundingClientRect().bottom > window.innerHeight - 140) {
            currentTarget.scrollIntoView({ block: "start", behavior: "instant" });
          }
        }}
      >
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 text-sm text-white [&::-webkit-details-marker]:hidden">
          <RotateCcw className="size-4 shrink-0" aria-hidden />
          <span className="flex min-w-0 flex-1 flex-col py-2">
            <strong>Pesan lagi</strong>
            <span className="text-xs tabular-nums text-garage-dim">
              {order.count ? `${order.count} item · ${rupiah.format(order.subtotal)}` : "Tidak tersedia"}
            </span>
          </span>
          <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
        </summary>
        <p className="pb-2 text-xs leading-5 text-garage-dim">Harga terbaru. Catatan lama tidak disalin.</p>
        {order.skipped > 0 && (
          <p className="pb-2 text-sm text-garage-amber">{order.skipped} pilihan tidak tersedia dan tidak akan ditambahkan.</p>
        )}
        {order.lines.map(({ key, item, variant, qty, amount }) => (
          <div key={key} className="flex items-center gap-2 border-t border-garage-line py-2 text-sm text-white">
            <span aria-hidden className="relative size-11 shrink-0 overflow-hidden rounded-lg">
              <VariantPhoto eager item={item} variantId={variant.id} hideLabel iconClassName="size-5" />
            </span>
            <div className="min-w-0 flex-1 break-words">
              <strong>{qty} × {item.name}</strong>
              {item.variants.length > 1 && <p className="text-garage-dim">{displayVariantLabel(variant.label)}</p>}
            </div>
            <span className="shrink-0 font-mono tabular-nums">{rupiah.format(amount)}</span>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 pt-1 text-sm font-bold">
          <button type="button" className="min-h-11 text-garage-dim hover:text-white" onClick={() => {
            try { window.localStorage.removeItem(storageKey); } catch { /* Sembunyikan di halaman ini. */ }
            setRemoved(true);
          }}>Hapus riwayat</button>
          {order.count > 0 && (
            <button type="button" className="gm5-btn-red min-h-11 px-3" onClick={() => onRestore(order.cart)}>
              Tambah {order.count} item
            </button>
          )}
        </div>
      </details>
      {order.count > 0 && !order.skipped && (
        <button type="button" className="gm5-btn-red min-h-11 shrink-0 px-3 text-sm peer-open:hidden"
          aria-label={`Tambah ulang ${order.count} item ke keranjang`} onClick={() => onRestore(order.cart)}>
          + Tambah
        </button>
      )}
    </div>
  );
}
