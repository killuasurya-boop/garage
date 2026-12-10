// =============================================================================
// Blind count di SERVER (owner, Okt 2026): Kasir tidak boleh melihat "kas
// seharusnya" & selisih selama shift masih buka — dulu hanya disembunyikan di
// layar, padahal API tetap mengirim angkanya. Owner/Manajer tetap melihat.
//
// Audit Des 2026 (F3/F4):
//  - F4: gerbang redaksi berbasis KAPABILITAS, bukan string role "Kasir" —
//    sembunyikan untuk peran yang pegang laci (`shift:cash`) tetapi tanpa
//    otoritas pengawasan (`finance:write`). Owner/Manajer (punya finance:write)
//    tetap lihat penuh. Robust bila kelak ada peran operasional baru.
//  - F3: selain expected/selisih, ikut sembunyikan modal awal, penjualan tunai,
//    kas masuk & kas keluar. Dulu keempatnya masih dikirim ke Kasir, sehingga
//    kas seharusnya bisa dihitung ulang: openingCash + cashSales + cashIn −
//    cashOut (+ penyesuaian) = expected cash — mematahkan tujuan blind count.
// =============================================================================

import type { Role } from "@/lib/garage-data";
import { canUseApi } from "@/lib/role-access";
import { isCashMethod } from "@/lib/shift-close-check";

type CashFigures = {
  status?: string | null;
  expectedCash?: number | null;
  discrepancy?: number | null;
  openingCash?: number | null;
};

export function hidesOpenShiftCash(role: string | null | undefined) {
  if (!role) return false;
  // Pegang laci tapi bukan pengawas keuangan → buta saat shift buka.
  return canUseApi(role as Role, "shift:cash") && !canUseApi(role as Role, "finance:write");
}

/** Nolkan kas seharusnya, selisih & modal awal bila sesi masih buka dan peminta buta. */
export function redactOpenShiftCash<T extends CashFigures>(session: T, role: string | null | undefined): T {
  if (!hidesOpenShiftCash(role) || session.status !== "open") return session;
  return {
    ...session,
    ...(session.expectedCash !== undefined ? { expectedCash: 0 } : {}),
    ...(session.discrepancy !== undefined ? { discrepancy: 0 } : {}),
    ...(session.openingCash !== undefined ? { openingCash: 0 } : {}),
    cashFiguresHidden: true,
  };
}

type ReconciliationFigures = {
  expectedCash: number;
  otherAdjustments: number;
  openingCash?: number;
  cashSales?: number;
  cashIn?: number;
  cashOut?: number;
} & Record<string, unknown>;

type CashMovementTotals = {
  cashIn?: number;
  cashOut?: number;
  byGroup?: unknown[];
} & Record<string, unknown>;

type PaymentMethodRow = { method: string; count?: number; total?: number } & Record<string, unknown>;

type SummaryWithDrawer = {
  session: CashFigures;
  reconciliation?: ReconciliationFigures;
  cashMovements?: CashMovementTotals;
  byMethod?: PaymentMethodRow[];
  movements?: Array<{ balanceBefore: number | null; balanceAfter: number | null } & Record<string, unknown>>;
};

/** Ringkasan shift: ikut sembunyikan saldo laci per transaksi & semua komponen kas seharusnya. */
export function redactOpenShiftSummary<T extends SummaryWithDrawer>(summary: T, role: string | null | undefined): T {
  if (!hidesOpenShiftCash(role) || summary.session.status !== "open") return summary;
  return {
    ...summary,
    session: redactOpenShiftCash(summary.session, role),
    ...(summary.reconciliation
      ? {
          // Semua komponen kas seharusnya disembunyikan: kalau tidak, bersama modal
          // awal & penjualan tunai, kasir bisa menghitung ulang kas seharusnya.
          reconciliation: {
            ...summary.reconciliation,
            expectedCash: 0,
            otherAdjustments: 0,
            openingCash: 0,
            cashSales: 0,
            cashIn: 0,
            cashOut: 0,
            closingDeposit: 0,
            adjustmentsBreakdown: [],
            adjustmentLines: [],
            hidden: true,
          },
        }
      : {}),
    ...(summary.cashMovements
      ? {
          // Total kas masuk/keluar juga menyusun kas seharusnya → disembunyikan.
          cashMovements: { ...summary.cashMovements, cashIn: 0, cashOut: 0, byGroup: [], hidden: true },
        }
      : {}),
    ...(summary.byMethod
      ? {
          // F3: total metode tunai (byMethod) = penjualan tunai; kalau dibiarkan,
          // kasir yang tahu modal awal bisa menghitung ulang kas seharusnya.
          byMethod: summary.byMethod.map((row) =>
            isCashMethod(row.method) ? { ...row, total: 0, cashHidden: true } : row,
          ),
        }
      : {}),
    ...(summary.movements
      ? {
          movements: summary.movements.map((row) => ({
            ...row,
            balanceBefore: null,
            balanceAfter: null,
            balanceHidden: row.balanceBefore != null,
          })),
        }
      : {}),
  };
}
