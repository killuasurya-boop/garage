// =============================================================================
// Cocokkan QRIS sebelum hitung laci (Owner 6 Des 2026, "kasir sering selisih").
//
// Data 30 hari (Nov–Des 2026): di 15 dari 19 shift, total QRIS di aplikasi BNI
// LEBIH BESAR dari QRIS tercatat, dan di shift yang sama laci sering KURANG.
// Pola klasik: pelanggan bayar QRIS tapi kasir menekan Tunai → kas seharusnya
// naik padahal uangnya masuk rekening → laci "kurang" saat tutup shift.
//
// Aturan murni (dipakai form tutup shift + test). Tidak memindah uang; koreksi
// tetap lewat Koreksi metode bayar (method_fix di buku kas, PIN Manajer untuk Kasir).
// Blind count tetap: yang dibandingkan hanya QRIS (non-tunai, sudah terlihat kasir),
// bukan kas seharusnya. Kandidat yang ditunjukkan = transaksi kasir sendiri.
// =============================================================================

import { tenderKindOf } from "@/lib/tender-guard";

export type QrisReconcileStatus = "unknown" | "match" | "bni_more" | "system_more";

export type QrisReconcile = {
  status: QrisReconcileStatus;
  /** Aplikasi BNI − tercatat sistem (positif = BNI lebih besar). */
  diff: number;
  systemTotal: number;
  bniTotal: number | null;
  title: string;
  detail: string;
};

const rupiah = (value: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);

/** Total QRIS tercatat dari ringkasan non-tunai shift (per metode). */
export function systemQrisTotal(nonCash: Array<{ method: string; total: number }>) {
  return nonCash.filter((row) => tenderKindOf(row.method) === "qris").reduce((sum, row) => sum + row.total, 0);
}

/** Baca input "Total QRIS di aplikasi BNI": kosong/tidak valid = belum diisi. */
export function parseQrisInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const value = Math.round(Number(trimmed));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function qrisReconcile(systemTotal: number, bniTotal: number | null): QrisReconcile {
  if (bniTotal == null) {
    return {
      status: "unknown",
      diff: 0,
      systemTotal,
      bniTotal,
      // Cek buta (Fase 1.4): angka sistem TIDAK disebut sebelum kasir mengetik total BNI.
      title: "Ketik total QRIS di aplikasi BNI",
      detail: "Isi total QRIS di aplikasi BNI lalu tekan Cocokkan, sebelum menghitung laci.",
    };
  }
  const diff = bniTotal - systemTotal;
  if (diff === 0) {
    return {
      status: "match",
      diff,
      systemTotal,
      bniTotal,
      title: "QRIS cocok dengan aplikasi BNI",
      detail: `${rupiah(systemTotal)} — lanjut hitung laci.`,
    };
  }
  if (diff > 0) {
    return {
      status: "bni_more",
      diff,
      systemTotal,
      bniTotal,
      title: `Aplikasi BNI lebih ${rupiah(diff)} dari QRIS tercatat`,
      detail:
        "Biasanya pelanggan bayar QRIS tapi tercatat TUNAI — laci nanti terlihat KURANG. Cari transaksi Tunai dengan nominal itu lalu koreksi ke QRIS, atau cek pesanan yang sudah dibayar QRIS tapi belum di-Final Bayar.",
    };
  }
  return {
    status: "system_more",
    diff,
    systemTotal,
    bniTotal,
    title: `QRIS tercatat lebih ${rupiah(-diff)} dari aplikasi BNI`,
    detail:
      "Biasanya pelanggan bayar TUNAI tapi tercatat QRIS (laci nanti terlihat LEBIH), atau pembayaran QRIS gagal/belum masuk. Cek transaksi QRIS dengan nominal itu di mutasi BNI.",
  };
}

/**
 * Cek QRIS buta (owner 10 Des 2026, Fase 1.4): angka QRIS sistem baru dibandingkan/ditampilkan setelah kasir
 * mengetik total dari aplikasi BNI dan menekan "Cocokkan". Kalau angka sistem tampil lebih dulu, kasir cenderung
 * menyalin angka itu tanpa membuka BNI → salah tekan Tunai/QRIS tidak pernah ketahuan.
 */
export function blindQrisCheck(systemTotal: number, bniTotal: number | null, revealed: boolean): QrisReconcile | null {
  if (!revealed || bniTotal == null) return null;
  return qrisReconcile(systemTotal, bniTotal);
}

/** Catatan audit cek buta (disimpan di checklist tutup shift). */
export function qrisBlindAuditLabel(firstEntry: number, finalEntry: number) {
  const base = `QRIS dicocokkan buta: BNI diketik dulu ${rupiah(firstEntry)}`;
  return finalEntry === firstEntry ? base : `${base}, diketik ulang jadi ${rupiah(finalEntry)}`;
}

/** Metode yang kemungkinan salah tekan untuk status ini (untuk menyorot transaksi). */
export function suspectMethodFor(status: QrisReconcileStatus): "cash" | "qris" | null {
  if (status === "bni_more") return "cash";
  if (status === "system_more") return "qris";
  return null;
}

/**
 * Transaksi yang nominalnya persis sama dengan selisih QRIS dan metodenya tersangka
 * (Tunai bila BNI lebih, QRIS bila sistem lebih). Petunjuk saja — kasir tetap
 * mencocokkan dengan mutasi BNI sebelum mengoreksi.
 */
export function qrisSuspectIds<T extends { id: string; method: string; amount: number }>(
  rows: T[],
  reconcile: Pick<QrisReconcile, "status" | "diff">,
): Set<string> {
  const method = suspectMethodFor(reconcile.status);
  const amount = Math.abs(reconcile.diff);
  if (!method || amount <= 0) return new Set();
  return new Set(rows.filter((row) => tenderKindOf(row.method) === method && row.amount === amount).map((row) => row.id));
}
