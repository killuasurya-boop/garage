"use client";

// Dipecah dari pos-view.tsx (Des 2026, tahap 1 — tanpa perubahan perilaku): konstanta, tipe, helper murni dan
// komponen jam kecil yang dipakai PosView.

import { useEffect, useMemo, useState } from "react";
import { Clock, Coffee, Cookie, CupSoda, Milk, Package, UtensilsCrossed } from "lucide-react";

import type { QrWorkTab } from "@/components/garage/pos/pos-status";
import type { CashSession } from "@/lib/garage-api-types";

export const GARAGE_BRAND_LOGO_SRC = "/garage-brand/garage-coffee-logo.png";
export const GARAGE_BRAND_LOGO_WIDTH = 1200;
export const GARAGE_BRAND_LOGO_HEIGHT = 282;
export const GARAGE_BUSINESS_NAME = "Garage Coffee";
export type GarageThemeMode = "dark" | "bright";

export type ManualDiscount = {
  type: "amount" | "percent";
  rawValue: number;
  amount: number;
  reason: string;
  approvalId?: string;
  approvalStatus?: "pending" | "approved" | "rejected";
};

/** Jam sekarang (ms) — dipanggil dari handler event (bukan saat render). */
export function currentTimeMs() {
  return Date.now();
}

/** "Terakhir update Ns lalu" peta meja — berdetak sendiri (render ulang hanya komponen ini). */
export function UpdatedAgo({ atRef }: { atRef: { current: number | null } }) {
  // Ref dibaca di timer (bukan saat render), hasilnya disimpan di state komponen kecil ini.
  const [view, setView] = useState<{ now: number; at: number | null }>({ now: 0, at: null });
  useEffect(() => {
    const tick = () => setView({ now: Date.now(), at: atRef.current });
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 10_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [atRef]);
  if (!view.at) return null;
  const secs = Math.max(0, Math.round((view.now - view.at) / 1000));
  return (
    <p className="mt-0.5 text-[10px] text-[#8f8f98]">
      Terakhir update {secs < 60 ? `${secs}s lalu` : `${Math.floor(secs / 60)}m lalu`}
    </p>
  );
}

export function PosHeaderClock() {
  const [now, setNow] = useState(() => new Date());
  const timeLabel = useMemo(
    () =>
      new Intl.DateTimeFormat("id-ID", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(now),
    [now],
  );
  const dateLabel = useMemo(
    () =>
      new Intl.DateTimeFormat("id-ID", {
        weekday: "short",
        day: "2-digit",
        month: "short",
      }).format(now),
    [now],
  );

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNow(new Date());
    }, 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  return (
    <div className="garage-surface flex h-9 shrink-0 items-center gap-2 rounded-md px-2.5 text-xs">
      <Clock className="size-3.5 text-[#f5a742]" />
      <div className="leading-none">
        <p className="garage-mono font-semibold text-white">{timeLabel}</p>
        <p className="mt-0.5 text-[10px] text-[#b8b8bf]">{dateLabel}</p>
      </div>
    </div>
  );
}

/** Ikon tile kategori V6 dari nama kategori data (bukan daftar hardcode kategori). */
export function posV6CategoryIcon(category: string) {
  const c = category.toLowerCase();
  if (c.includes("non")) return CupSoda;
  if (c.includes("coffee") || c.includes("kopi")) return Coffee;
  if (c.includes("cemilan") || c.includes("camilan") || c.includes("snack")) return Cookie;
  if (c.includes("botol") || c.includes("mineral") || c.includes("air")) return Milk;
  if (c.includes("makan") || c.includes("food")) return UtensilsCrossed;
  return Package;
}
export const qrPublicBaseUrl = process.env.NEXT_PUBLIC_GARAGE_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
export const qrPrintPath = "/order/qr-print";

/** Station chit = station tiket produksi (override produk, lalu kategori); "Langsung" = diserahkan kasir, tanpa chit. */
export const pilotQrPrintPath = "/order/qr-print?tables=01,25,50";
export const initialVisibleProducts = 40;
export const productLoadStep = 20;
export const POS_FAVORITE_STORAGE_KEY = "garage:pos-fav-counts";
export const POS_FAVORITE_LIMIT = 8;
export type CashierShiftSummary = {
  session: CashSession & {
    openedAt: string;
    closedAt: string | null;
    businessDate: string;
    shiftLabel: string;
    openedByName?: string | null;
    closedByName?: string | null;
  };
  counts: {
    total: number;
    paid: number;
    refunded: number;
  };
  sales: {
    gross: number;
    subtotal: number;
    service: number;
    tax: number;
    discount: number;
  };
  byMethod: Array<{ method: string; count: number; total: number }>;
};
export type CashierShiftHistory = {
  rows: Array<
    CashSession & {
      openedAt: string;
      closedAt: string | null;
      businessDate: string;
      shiftLabel: string;
      shiftNumber: number;
    }
  >;
  total: number;
  hasMore: boolean;
};

// Idempotency key untuk anti double-submit. Di module scope supaya bukan impure
// call saat render (crypto.randomUUID bila ada, fallback Date.now+random).
export function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Label tombol metode bayar (nilai yang dikirim ke server tetap: Cash, QRIS, dst).
export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  Cash: "Tunai",
  QRIS: "QRIS",
  "Bank Transfer": "Transfer Bank",
  "E-Wallet": "E-Wallet",
};

export function paymentMethodLabel(method: string) {
  return PAYMENT_METHOD_LABEL[method] ?? method;
}

export const qrOrderActionGuides = [
  {
    label: "Terima",
    tone: "border-[#d11a2a]/45 bg-[#d11a2a]/12 text-[#ffc2c8]",
    description: "Validasi order dan buat tiket dapur (KDS). Order belum dianggap lunas.",
  },
  {
    label: "Terima Pembayaran",
    tone: "border-[var(--pos-success)]/45 bg-[var(--pos-success)]/12 text-[var(--pos-success)]",
    description: "Konfirmasi cash, QRIS, atau transfer. Sistem mencatat pembayaran, membuat struk, dan memproses poin member bila ada.",
  },
  {
    label: "Tolak",
    tone: "border-[#4a4a54] bg-[#202027] text-[#d6d6dc]",
    description: "Tolak order agar tidak masuk antrean dapur.",
  },
];

export const qrControlStatusFilters = [
  { value: "all", label: "Semua status" },
  { value: "pending_cashier", label: "Menunggu kasir" },
  { value: "accepted", label: "Diterima" },
  { value: "paid", label: "Lunas" },
  { value: "rejected", label: "Ditolak" },
];

export const qrControlSourceFilters = [
  { value: "all", label: "Semua sumber" },
  { value: "qr_table", label: "QR meja" },
  { value: "qr_takeaway", label: "QR takeaway" },
  { value: "instagram", label: "Instagram" },
  { value: "campaign", label: "Campaign" },
];

export const qrControlSelectContentClass =
  "z-[90] rounded-md border border-[#34343c] bg-[#111116] p-1 shadow-[0_16px_42px_rgba(0,0,0,0.42)] ring-1 ring-white/[0.06]";
export const qrControlSelectItemClass =
  "h-9 rounded px-2 pr-8 text-xs font-semibold text-[#f4f4f5] focus:bg-[#d11a2a]/16 focus:text-white data-[state=checked]:bg-white/[0.06]";

export const qrWorkTabs: Array<{ value: QrWorkTab; label: string }> = [
  { value: "incoming", label: "Antrean" },
  { value: "history", label: "Riwayat" },
  { value: "table_map", label: "Meja" },
  { value: "qr_control", label: "Control" },
  { value: "follow_up", label: "Follow-up" },
  { value: "qr_tables", label: "QR Meja" },
];

/** "Mitra X" tanpa dobel bila nama mitra sudah diawali "Mitra". */
export function partnerTag(name: string) {
  return /^mitra\b/i.test(name.trim()) ? name.trim() : `Mitra ${name}`;
}
