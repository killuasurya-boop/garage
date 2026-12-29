"use client";

// Arah A "Menu Dulu" (Owner 2 Des 2026): bilah pesanan di atas navigasi bawah HP. Satu ketukan langsung ke checkout
// (mode Daftar Pilihan → "Tunjukkan ke Waiter"; pesanan staf → "Kirim ke kasir"). Tampil hanya bila pesanan berisi.

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });

export function CartBarV5({
  confirmation,
  count,
  total,
  label,
  bottom,
  onOpen,
}: {
  confirmation?: string;
  count: number;
  total: number;
  label: string;
  /** Jarak dari bawah layar (px) = tinggi navigasi bawah + celah. */
  bottom: number;
  onOpen: () => void;
}) {
  if (count <= 0) return null;
  return (
    <div className="fixed inset-x-0 z-40 px-3 lg:hidden" style={{ bottom }} data-testid="cart-bar">
      <button type="button" className="gm5-cart-bar" data-aya-anchor="checkout" onClick={onOpen} aria-label={`${label}, ${count} item, ${rupiah.format(total)}`}>
        <span className="gm5-cart-bar-count" aria-hidden>
          {count}
        </span>
        <span className="min-w-0 flex-1 text-left text-sm font-bold leading-tight min-[380px]:text-base">
          {label}
          {confirmation && <span className="block truncate text-xs font-medium">✓ {confirmation}</span>}
        </span>
        <span className="shrink-0 font-mono text-sm font-extrabold tabular-nums min-[380px]:text-[17px]">{rupiah.format(total)}</span>
      </button>
      <span className="sr-only" role="status">{confirmation && `${confirmation} ditambahkan. ${count} item, ${rupiah.format(total)}`}</span>
    </div>
  );
}

/** Tinggi bilah + celah (px) — dipakai jalur AYA & ruang bawah halaman. */
export const CART_BAR_SPACE = 68;
