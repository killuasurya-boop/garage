import {
  CASH_DRAWER_GROUP_LABELS,
  CASH_DRAWER_GROUP_ORDER,
  type CashDrawerGroup,
} from "@/lib/cash-drawer";

/**
 * Total kas masuk/keluar laci untuk laporan shift (owner 10 Des 2026, Fase 1.1).
 *
 * Setoran yang dibuat OTOMATIS saat tutup shift (ledger `close_deposit`) bukan kas keluar
 * selama shift: ia dicatat SETELAH kas seharusnya dibekukan dan tidak mengubah `expected_cash`.
 * Dulu ikut dijumlah ke `cashOut` → rekonsiliasi PDF menampilkan baris merah palsu
 * "Tidak ada di buku kas laci" sebesar setoran. Setoran tengah shift (kategori setoran biasa)
 * tetap kas keluar karena memang mengurangi laci.
 */
export type ShiftMovementInput = {
  type: "in" | "out";
  status: string;
  amount: number;
  group: CashDrawerGroup;
  ledgerEntryId?: string | null;
};

export type ShiftMovementTotals = {
  cashIn: number;
  cashOut: number;
  /** Setoran tutup shift (uang yang dibawa ke bank setelah hitung laci). */
  closingDeposit: number;
  pendingCount: number;
  pendingAmount: number;
  byGroup: Array<{ group: CashDrawerGroup; label: string; cashIn: number; cashOut: number; count: number }>;
};

export function isShiftCloseDepositMovement(
  movement: Pick<ShiftMovementInput, "ledgerEntryId">,
  closingDepositLedgerIds: ReadonlySet<string>,
): boolean {
  return Boolean(movement.ledgerEntryId && closingDepositLedgerIds.has(movement.ledgerEntryId));
}

export function summarizeShiftMovements(
  rows: readonly ShiftMovementInput[],
  closingDepositLedgerIds: ReadonlySet<string>,
): ShiftMovementTotals {
  const sum = (list: readonly ShiftMovementInput[]) => list.reduce((acc, row) => acc + row.amount, 0);
  const recorded = rows.filter((row) => row.status === "recorded");
  const closing = recorded.filter((row) => isShiftCloseDepositMovement(row, closingDepositLedgerIds));
  const duringShift = recorded.filter((row) => !isShiftCloseDepositMovement(row, closingDepositLedgerIds));
  const pending = rows.filter((row) => row.status === "pending_approval");
  return {
    cashIn: sum(duringShift.filter((row) => row.type === "in")),
    cashOut: sum(duringShift.filter((row) => row.type === "out")),
    closingDeposit: sum(closing),
    pendingCount: pending.length,
    pendingAmount: sum(pending),
    byGroup: CASH_DRAWER_GROUP_ORDER.map((group) => {
      const groupRows = duringShift.filter((row) => row.group === group);
      return {
        group,
        label: CASH_DRAWER_GROUP_LABELS[group],
        cashIn: sum(groupRows.filter((row) => row.type === "in")),
        cashOut: sum(groupRows.filter((row) => row.type === "out")),
        count: groupRows.length,
      };
    }).filter((row) => row.count > 0),
  };
}
