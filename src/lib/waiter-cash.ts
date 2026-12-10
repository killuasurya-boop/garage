/**
 * Setoran tunai waiter ke kasir (owner 10 Des 2026, Fase 1.6). Kurang = `cash_discrepancy` (lama). Lebih dari tagihan
 * dulu diam-diam dianggap pas → uang lebih ikut masuk laci dan muncul sebagai "laci lebih" tanpa penjelasan.
 * Sekarang status tetap `handed_to_cashier` (alur lama tidak berubah) + `cashOver` dicatat & ditampilkan di Final Bayar.
 */
export type WaiterDepositOutcome = {
  cashFlowStatus: "handed_to_cashier" | "cash_discrepancy";
  /** Uang lebih yang disetor waiter (kembalian belum diberikan / salah hitung); 0 bila pas/kurang. */
  cashOver: number;
};

export function waiterDepositOutcome(cashDeposited: number, total: number): WaiterDepositOutcome {
  if (cashDeposited < total) return { cashFlowStatus: "cash_discrepancy", cashOver: 0 };
  return { cashFlowStatus: "handed_to_cashier", cashOver: cashDeposited - total };
}

export function waiterCashOverMessage(cashOver: number | null | undefined): string | null {
  if (!cashOver || cashOver <= 0) return null;
  const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(cashOver);
  return `Waiter menyetor ${rupiah} lebih dari tagihan. Kembalikan ke pelanggan/waiter — jangan masuk laci (laci jadi lebih).`;
}
