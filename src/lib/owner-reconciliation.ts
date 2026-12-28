import { and, eq, gte, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { cashLedgerEntries as ledger, cashMovements as moves, cashSessions as shifts } from "@/db/schema";
import { businessDateKey, businessDayRange } from "@/lib/business-date";
import { loadBusinessDayPolicy } from "@/lib/business-date-policy";

function comparison() {
  return { recorded: 0, received: 0, compared: 0, short: 0, over: 0 };
}

// Pisahkan kurang dan lebih agar dua selisih berlawanan tidak saling menutupi.
function compare(row: ReturnType<typeof comparison>, recorded: number, received: number) {
  row.recorded += recorded;
  row.received += received;
  row.compared++;
  row.short += Math.max(0, recorded - received);
  row.over += Math.max(0, received - recorded);
}

export async function ownerReconciliation(outletId: string, now = new Date()) {
  const policy = await loadBusinessDayPolicy();
  const date = businessDateKey(now, policy);
  const { start, end } = businessDayRange(date, date, policy);
  const db = getDb();
  const [closed, deposits] = await Promise.all([
    db.select({
      expected: shifts.expectedCash, actual: shifts.actualCash,
      recorded: shifts.qrisRecorded, counted: shifts.qrisCounted,
    }).from(shifts).where(and(
      eq(shifts.outletId, outletId), eq(shifts.status, "closed"),
      gte(shifts.closedAt, start), lt(shifts.closedAt, end),
    )),
    // Kunci unik memastikan paling banyak satu koreksi mutasi per setoran.
    db.select({
      amount: moves.amount, confirmed: moves.depositConfirmedAt,
      variance: ledger.amount, to: ledger.toAccount, account: moves.depositAccount,
    }).from(moves).leftJoin(ledger, and(
      eq(ledger.outletId, moves.outletId), eq(ledger.sourceType, "deposit_variance"),
      eq(ledger.idempotencyKey, sql`'deposit_variance:' || ${moves.id}::text`),
    )).where(and(
      eq(moves.outletId, outletId), eq(moves.status, "recorded"), isNotNull(moves.depositAccount),
      or(isNull(moves.depositConfirmedAt), and(gte(moves.depositConfirmedAt, start), lt(moves.depositConfirmedAt, end))),
    )),
  ]);
  const cash = { ...comparison(), missing: 0 };
  const qris = { ...comparison(), unchecked: 0, missing: 0 };
  const bank = { ...comparison(), inTransit: 0 };
  for (const row of closed) {
    if (row.actual === null) cash.missing++;
    else compare(cash, row.expected, row.actual);
    if (row.recorded === null) qris.missing++;
    else if (row.counted === null) qris.unchecked += row.recorded;
    else compare(qris, row.recorded, row.counted);
  }
  for (const row of deposits) {
    if (!row.confirmed) bank.inTransit += row.amount;
    else {
      const delta = (row.variance ?? 0) * (row.to === row.account ? 1 : -1);
      compare(bank, row.amount, row.amount + delta);
    }
  }
  return { date, closed: closed.length, cash, qris, bank };
}

export type OwnerReconciliation = Awaited<ReturnType<typeof ownerReconciliation>>;
