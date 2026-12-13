// Saldo utang mitra & umurnya (Owner 10 Des 2026, rencana "kas kasir rapi", Fase 5). Aturan MURNI.
// Utang = (1) baris mitra yang sudah wajib dibayar (DEC-03) tetapi belum masuk setoran mitra mana pun, dan
// (2) setoran mitra yang sudah dibuat (draft/diajukan/disetujui) tetapi belum lunas dibayar. Umur = hari sejak baris/periode tertua.
// Hanya informasi Owner/Manajer: tidak ada jalur uang baru; pembayaran tetap lewat setoran mitra + payout bank.

export const PARTNER_DEBT_WARN_DAYS = 7;
const DAY_MS = 86_400_000;

export type PartnerDebtLine = { createdAt: string; liability: number };
export type PartnerDebtSettlement = { settlementNo: string; status: string; periodFrom: string; outstanding: number };
export type PartnerDebtInput = {
  partnerId: string;
  partnerName: string;
  partnerCode: string;
  unsettled: PartnerDebtLine[];
  openSettlements: PartnerDebtSettlement[];
};

/** Umur dalam hari kalender (dibulatkan ke bawah) — 0 = hari ini. */
export function ageDays(fromIso: string, now: Date) {
  return Math.max(0, Math.floor((now.getTime() - new Date(fromIso).getTime()) / DAY_MS));
}

export function partnerDebtAging(inputs: PartnerDebtInput[], now: Date) {
  const rows = inputs
    .map((input) => {
      // Penyesuaian negatif (refund/koreksi) mengurangi saldo; umur & jumlah baris hanya dari baris utang (> 0).
      const unsettled = input.unsettled.filter((line) => line.liability > 0);
      const unsettledAmount = Math.max(0, input.unsettled.reduce((sum, line) => sum + line.liability, 0));
      const approved = input.openSettlements.filter((s) => s.outstanding > 0);
      const approvedAmount = approved.reduce((sum, s) => sum + s.outstanding, 0);
      const dates = [...unsettled.map((line) => line.createdAt), ...approved.map((s) => s.periodFrom)].sort();
      const oldestAt = dates[0] ?? null;
      const oldestDays = oldestAt ? ageDays(oldestAt, now) : 0;
      const total = unsettledAmount + approvedAmount;
      return {
        partnerId: input.partnerId,
        partnerName: input.partnerName,
        partnerCode: input.partnerCode,
        unsettledAmount,
        unsettledCount: unsettled.length,
        openSettlementAmount: approvedAmount,
        openSettlementCount: approved.length,
        total,
        oldestAt,
        oldestDays,
        overdue: total > 0 && oldestDays > PARTNER_DEBT_WARN_DAYS,
      };
    })
    .filter((row) => row.total > 0)
    .sort((a, b) => b.oldestDays - a.oldestDays || b.total - a.total);
  return {
    rows,
    total: rows.reduce((sum, row) => sum + row.total, 0),
    overdueTotal: rows.filter((row) => row.overdue).reduce((sum, row) => sum + row.total, 0),
    overdueCount: rows.filter((row) => row.overdue).length,
    warnDays: PARTNER_DEBT_WARN_DAYS,
  };
}

export type PartnerDebtAging = ReturnType<typeof partnerDebtAging>;
