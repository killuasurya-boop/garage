// Menu digital V3 — aturan murni (Owner 30 Nov 2026, docs/digital-menu-v3/AUDIT-2026-11-30.md).
// - Order pelanggan menu digital hanya QRIS / Transfer bank / DANA (E-Wallet), tanpa tunai (Owner 1 Des 2026: + DANA).
// - TIDAK ADA PEMBAYARAN TERVERIFIKASI = TIDAK ADA PRODUKSI: order bertanda `digitalMenu` hanya masuk Bar/Dapur lewat
//   aksi `paid` (kasir memverifikasi transaksi BNI). `accept`, open bill, dan alur uang tunai waiter ditolak.
// - Order kasir/waiter/"Bayar nanti" (tanpa penanda) tidak terpengaruh.

export const DIGITAL_MENU_PAYMENT_METHODS = ["QRIS", "Bank Transfer", "E-Wallet"] as const;
export type DigitalMenuPaymentMethod = (typeof DIGITAL_MENU_PAYMENT_METHODS)[number];

export const DIGITAL_MENU_CASH_MESSAGE =
  "Menu digital hanya menerima QRIS, Transfer bank, atau DANA. Untuk bayar tunai, silakan pesan langsung ke kasir.";

export const DIGITAL_MENU_UNPAID_PRODUCTION_MESSAGE =
  "Pesanan menu digital baru diproses Bar/Dapur setelah pembayarannya diverifikasi. Cocokkan transaksi di BNI Merchant / aplikasi DANA lalu pakai Final Bayar.";

export function isDigitalMenuPaymentMethod(method: unknown): method is DigitalMenuPaymentMethod {
  return typeof method === "string" && (DIGITAL_MENU_PAYMENT_METHODS as readonly string[]).includes(method.trim());
}

/** Penanda order menu digital V3 di metadata pembayaran (order lama tanpa penanda = alur lama). */
export function isDigitalMenuOrderPayment(metadata: unknown): boolean {
  return Boolean(metadata && typeof metadata === "object" && (metadata as Record<string, unknown>).digitalMenu === true);
}

/** Aksi status yang membuat tiket produksi tanpa pembayaran terverifikasi. */
const UNVERIFIED_PRODUCTION_ACTIONS = new Set(["accept", "waiter_cash_received", "waiter_cash_deposited"]);

/**
 * Pesan penolakan bila aksi ini akan mengirim order menu digital ke Bar/Dapur sebelum lunas; `null` = boleh.
 * `paid` (Final Bayar / verifikasi) dan `reject` selalu boleh.
 */
export function digitalMenuActionBlock(action: string, paymentMetadata: unknown): string | null {
  if (!isDigitalMenuOrderPayment(paymentMetadata)) return null;
  if (UNVERIFIED_PRODUCTION_ACTIONS.has(action)) return DIGITAL_MENU_UNPAID_PRODUCTION_MESSAGE;
  return null;
}

// ─── F3 verifikasi pembayaran BNI (Owner 1 Des 2026) ─────────────────────────────────────────────────────────────────
// Final Bayar order menu digital = kasir sudah mencocokkan transaksi di BNI Merchant. Referensi WAJIB diketik kasir
// (referensi yang diketik pelanggan saat checkout tidak dihitung) untuk QRIS & Transfer, dan kasir wajib mencentang
// "sudah dicek di BNI Merchant". Screenshot/WhatsApp hanya pendukung, tidak pernah melunasi.

export const DIGITAL_MENU_REFERENCE_MIN = 6;

export type DigitalMenuVerificationInput = {
  /** Referensi yang diketik kasir (bukan dari pelanggan). */
  cashierReference: string | null | undefined;
  bniChecked: boolean | null | undefined;
};

/** Kunci perbandingan referensi: huruf/angka saja (sama dengan `paymentReferenceKey` di tender-guard). */
function referenceKey(value: string | null | undefined) {
  return (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Pesan + kode bila verifikasi belum lengkap; `null` = boleh dilunasi. */
export function digitalMenuVerificationError(input: DigitalMenuVerificationInput): { code: string; message: string } | null {
  if (referenceKey(input.cashierReference).length < DIGITAL_MENU_REFERENCE_MIN) {
    return {
      code: "DIGITAL_MENU_REFERENCE_REQUIRED",
      message: `Isi nomor referensi transaksi dari BNI Merchant / DANA (minimal ${DIGITAL_MENU_REFERENCE_MIN} huruf/angka).`,
    };
  }
  if (input.bniChecked !== true) {
    return {
      code: "DIGITAL_MENU_BNI_CHECK_REQUIRED",
      message: "Centang \"Sudah dicek\" setelah nominal & waktu transaksi cocok di BNI Merchant / aplikasi DANA.",
    };
  }
  return null;
}

// ─── F4 tahapan pesanan untuk pelanggan (Owner 1 Des 2026) ───────────────────────────────────────────────────────────
// Pelanggan harus bisa membedakan: pesanan dibuat ≠ bukti terkirim ≠ lunas ≠ sedang dibuat. Satu langkah aktif.

/** Alasan tolak otomatis batas bayar (lihat AUTO_REJECT_REASON di garage-delivery-rules). */
export function isExpiryRejection(reason: string | null | undefined) {
  return typeof reason === "string" && /^Tidak dibayar dalam \d+ menit/.test(reason);
}

export type JourneyInput = {
  orderStatus: string;
  kitchenStatus: string;
  proofUploaded: boolean;
  closedReason?: "rejected" | "expired" | null;
  rejectionReason?: string | null;
};

export type JourneyStep = { key: string; label: string; hint: string; state: "done" | "current" | "todo" };

export type Journey = {
  /** "closed" = ditolak/kedaluwarsa; selain itu urutan langkah normal. */
  outcome: "open" | "closed";
  headline: string;
  detail: string;
  steps: JourneyStep[];
};

const STEP_DEFS = [
  { key: "created", label: "Pesanan dibuat", hint: "Pesananmu sudah tercatat." },
  { key: "proof", label: "Bukti terkirim", hint: "Bukti bayar sudah kamu kirim. Belum lunas sampai kasir mengecek." },
  { key: "checking", label: "Dicek kasir", hint: "Kasir mencocokkan transaksimu di BNI Merchant." },
  { key: "paid", label: "Lunas", hint: "Pembayaran sudah diverifikasi kasir." },
  { key: "making", label: "Sedang dibuat", hint: "Bar/Dapur sedang membuat pesananmu." },
  { key: "ready", label: "Siap", hint: "Pesananmu siap." },
  { key: "done", label: "Selesai", hint: "Terima kasih!" },
] as const;

/** Indeks langkah aktif (-1 = semua selesai). Langkah sebelum aktif = selesai. */
function currentIndex(input: JourneyInput) {
  const paid = input.orderStatus === "paid" || input.orderStatus === "completed";
  if (!paid) return input.proofUploaded ? 2 : 1; // Dicek kasir / Bukti terkirim (yang harus dilakukan pelanggan)
  if (input.kitchenStatus === "delivered" || input.kitchenStatus === "completed") return -1;
  if (input.kitchenStatus === "ready") return 5;
  return 4; // lunas: antre / sedang dibuat
}

/** Tahapan pesanan menu digital untuk HP pelanggan (murni, tanpa data rahasia). */
export function paymentJourney(input: JourneyInput): Journey {
  if (input.orderStatus === "rejected" || input.closedReason) {
    const expired = input.closedReason === "expired" || isExpiryRejection(input.rejectionReason);
    return {
      outcome: "closed",
      headline: expired ? "Pesanan kedaluwarsa" : "Pesanan ditolak",
      detail: expired
        ? `${input.rejectionReason ?? "Batas bayar habis"}. Tidak ada tagihan. Silakan pesan lagi bila masih ingin memesan.`
        : `${input.rejectionReason ?? "Ditolak kasir"}. Hubungi kasir bila kamu sudah membayar.`,
      steps: [],
    };
  }
  const current = currentIndex(input);
  const steps = STEP_DEFS.map((def, index) => ({
    ...def,
    state: (current === -1 || index < current ? "done" : index === current ? "current" : "todo") as JourneyStep["state"],
  }));
  const headline =
    current === 1
      ? "Bayar lalu kirim bukti"
      : current === 2
        ? "Bukti terkirim — menunggu dicek kasir"
        : current === 4
          ? "Lunas — pesanan sedang dibuat"
          : current === 5
            ? "Pesanan siap"
            : "Selesai";
  return {
    outcome: "open",
    headline,
    detail:
      current === 1
        ? "Bayar lewat QRIS/Transfer, lalu kirim bukti di bawah. Pesanan dibuat setelah kasir mengecek pembayaranmu."
        : current === 2
          ? "Bukti bukan tanda lunas. Kasir mencocokkan transaksimu di BNI Merchant."
          : STEP_DEFS[current === -1 ? 6 : current].hint,
    steps,
  };
}
