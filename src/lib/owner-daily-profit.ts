import type { DayFigure } from "./finance-control-core";

// Semua biaya disajikan sebagai nominal. Subtotal dan belanja informatif
// tidak dijumlahkan lagi. Snapshot lama tidak selalu menyimpan basis HPP.
export function ownerDailyProfit(day: DayFigure) {
  const expenses = day.cogs + day.payroll + day.operatingExpense + day.nonOperatingExpense;
  const rows: Array<[string, number]> = [
    ["Omzet bruto", day.grossSales],
    ["Diskon", day.discount],
    ["Refund", day.refund],
    ["Omzet bersih", day.netSales],
    ["HPP bahan di luar mitra", day.cogs - day.cogsPartner],
    ["HPP mitra tercatat", day.cogsPartner],
    ["Total HPP", day.cogs],
    ["Laba kotor", day.grossProfit],
    ["Upah", day.payroll],
    ["Biaya operasional di luar upah", day.operatingExpense],
    ["Laba operasi", day.operatingProfit],
    ["Pendapatan lain", day.otherIncome],
    ["Biaya nonoperasional", day.nonOperatingExpense],
    ["Total biaya termasuk HPP", expenses],
    ["Laba bersih", day.netProfit],
    ["Belanja diterima (informasi)", day.purchaseBar + day.purchaseDapur + day.purchaseUmum],
  ];
  return {
    rows, expenses, revenue: day.netSales, orderCount: day.orderCount, net: day.netProfit,
    avgOrderValue: day.orderCount ? Math.round(day.netSales / day.orderCount) : 0,
    status: day.source === "locked" ? "Terkunci" : "Sementara",
  };
}
