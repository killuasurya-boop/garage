// Kas Kasir Rapi — Fase 2 (Owner 10 Des 2026): setor uang bulat & serah-terima modal.
// Menggantikan "modal tetap" 6 Des (`requiredFloatLeft`): saat tutup shift Kasir mengisi nominal yang BENAR-BENAR
// ditransfer (uang bulat); sisanya = modal besok. Saat buka shift, hitungan modal dicocokkan dengan sisa shift kemarin.
// Aturan murni, aman diimport dari client.

export type CloseSplitInput = {
  /** Uang laci yang dihitung (hitungan sah). */
  actualCash: number;
  /** Nominal yang ditransfer ke rekening usaha (baru, Fase 2). */
  depositAmount?: number;
  /** Uang yang ditinggal di laci (format lama; Manajer/Owner). */
  floatLeft?: number;
  /** Kasir wajib menyebut nominal transfer (isi 0 bila tidak ada). */
  requireDepositAmount: boolean;
};

export type CloseSplit = { ok: true; floatLeft: number; deposit: number } | { ok: false; message: string };

const isRupiah = (value: number) => Number.isInteger(value) && value >= 0;

/** Pembagian uang dihitung = setoran (transfer) + modal ditinggal. */
export function resolveCloseSplit(input: CloseSplitInput): CloseSplit {
  const { actualCash, depositAmount, floatLeft } = input;
  if (depositAmount !== undefined) {
    if (!isRupiah(depositAmount)) return { ok: false, message: "Jumlah ditransfer harus rupiah bulat, minimal Rp0." };
    if (depositAmount > actualCash) {
      return { ok: false, message: "Jumlah ditransfer tidak boleh lebih besar dari uang yang dihitung di laci." };
    }
    const left = actualCash - depositAmount;
    if (floatLeft !== undefined && floatLeft !== left) {
      return { ok: false, message: "Jumlah ditransfer + modal ditinggal harus sama dengan uang yang dihitung." };
    }
    return { ok: true, floatLeft: left, deposit: depositAmount };
  }
  if (input.requireDepositAmount) {
    return { ok: false, message: "Isi jumlah uang yang ditransfer ke rekening (isi 0 bila tidak ada transfer)." };
  }
  if (floatLeft !== undefined) {
    if (!isRupiah(floatLeft)) return { ok: false, message: "Modal ditinggal harus rupiah bulat, minimal Rp0." };
    if (floatLeft > actualCash) {
      return { ok: false, message: "Uang yang ditinggal di laci tidak boleh lebih besar dari uang yang dihitung." };
    }
    return { ok: true, floatLeft, deposit: actualCash - floatLeft };
  }
  // Tanpa nominal: semua uang tetap di laci (tidak ada setoran).
  return { ok: true, floatLeft: actualCash, deposit: 0 };
}

export const HANDOVER_NOTE_MIN = 5;

export type OpeningHandover =
  | { status: "unknown"; expected: null; difference: null }
  | { status: "match"; expected: number; difference: 0 }
  | { status: "mismatch"; expected: number; difference: number };

/** Modal dihitung saat buka vs modal yang ditinggal shift tertutup terakhir (null = format lama / belum ada). */
export function openingHandover(openingCash: number, expectedFloat: number | null | undefined): OpeningHandover {
  if (expectedFloat === null || expectedFloat === undefined) return { status: "unknown", expected: null, difference: null };
  const difference = openingCash - expectedFloat;
  return difference === 0
    ? { status: "match", expected: expectedFloat, difference: 0 }
    : { status: "mismatch", expected: expectedFloat, difference };
}

/** Catatan wajib bila modal berbeda dengan sisa kemarin; null = boleh lanjut. */
export function openingHandoverNoteError(handover: OpeningHandover, note: string | null | undefined): string | null {
  if (handover.status !== "mismatch") return null;
  if ((note?.trim().length ?? 0) >= HANDOVER_NOTE_MIN) return null;
  return openingHandoverMismatchMessage(handover);
}

export function openingHandoverMismatchMessage(handover: Extract<OpeningHandover, { status: "mismatch" }>): string {
  const rp = (n: number) => `Rp${Math.abs(n).toLocaleString("id-ID")}`;
  const direction = handover.difference > 0 ? "lebih" : "kurang";
  return (
    `Modal yang dihitung ${direction} ${rp(handover.difference)} dari sisa laci shift sebelumnya (${rp(handover.expected)}). ` +
    `Hitung ulang, atau tulis catatan penyebabnya (minimal ${HANDOVER_NOTE_MIN} huruf).`
  );
}

export type DepositVariance = { bankAmount: number; recorded: number; difference: number };

/** Beda nominal setoran tercatat vs mutasi bank; null bila sama / bank tidak diisi. */
export function depositVariance(recorded: number, bankAmount: number | null | undefined): DepositVariance | null {
  if (bankAmount === null || bankAmount === undefined) return null;
  const difference = bankAmount - recorded;
  return difference === 0 ? null : { bankAmount, recorded, difference };
}

/** Pecahan yang disarankan untuk ditransfer: lembar Rp100.000 & Rp50.000 (uang bulat); sisanya jadi modal. */
export const TRANSFER_SUGGESTION_MIN_NOTE = 50_000;

export function suggestedTransfer(denominations: Record<string, number>): number {
  return Object.entries(denominations).reduce((sum, [key, qty]) => {
    const value = Number(key);
    if (!Number.isFinite(value) || value < TRANSFER_SUGGESTION_MIN_NOTE) return sum;
    const count = Number(qty);
    return Number.isInteger(count) && count > 0 ? sum + value * count : sum;
  }, 0);
}

/** Parse input nominal transfer di form ("" = belum diisi → null). */
export function parseTransferInput(raw: string): number | null {
  const input = raw.trim();
  if (!/^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)$/.test(input)) return null;
  const value = Number(input.replaceAll(".", ""));
  return value <= 100_000_000 ? value : null;
}
