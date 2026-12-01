// Menu digital V3 — aturan murni (Owner 30 Nov 2026, docs/digital-menu-v3/AUDIT-2026-11-30.md).
// - Order pelanggan menu digital hanya QRIS / Transfer (tanpa tunai).
// - TIDAK ADA PEMBAYARAN TERVERIFIKASI = TIDAK ADA PRODUKSI: order bertanda `digitalMenu` hanya masuk Bar/Dapur lewat
//   aksi `paid` (kasir memverifikasi transaksi BNI). `accept`, open bill, dan alur uang tunai waiter ditolak.
// - Order kasir/waiter/"Bayar nanti" (tanpa penanda) tidak terpengaruh.

export const DIGITAL_MENU_PAYMENT_METHODS = ["QRIS", "Bank Transfer"] as const;
export type DigitalMenuPaymentMethod = (typeof DIGITAL_MENU_PAYMENT_METHODS)[number];

export const DIGITAL_MENU_CASH_MESSAGE =
  "Menu digital hanya menerima QRIS atau Transfer. Untuk bayar tunai, silakan pesan langsung ke kasir.";

export const DIGITAL_MENU_UNPAID_PRODUCTION_MESSAGE =
  "Pesanan menu digital baru diproses Bar/Dapur setelah pembayarannya diverifikasi. Cocokkan transaksi di BNI Merchant lalu pakai Final Bayar.";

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
      message: `Isi nomor referensi transaksi dari BNI Merchant (minimal ${DIGITAL_MENU_REFERENCE_MIN} huruf/angka).`,
    };
  }
  if (input.bniChecked !== true) {
    return {
      code: "DIGITAL_MENU_BNI_CHECK_REQUIRED",
      message: "Centang \"Sudah dicek di BNI Merchant\" setelah nominal & waktu transaksi cocok.",
    };
  }
  return null;
}
