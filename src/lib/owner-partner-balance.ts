import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { partnerSettlements as settlements } from "@/db/schema";

// Saldo saat dibaca, lintas periode. Tidak mengubah HPP atau laba.
export async function approvedPartnerBalance(outletId: string) {
  const [row] = await getDb().select({
    balance: sql<string>`coalesce(sum(greatest(${settlements.liabilityTotal} - ${settlements.paidAmount}, 0)), 0)`,
  }).from(settlements).where(and(
    eq(settlements.outletId, outletId),
    inArray(settlements.status, ["approved", "partially_paid"]),
  ));
  const amount = Number(row?.balance);
  if (!Number.isSafeInteger(amount)) throw new Error("Saldo mitra tidak valid.");
  return amount;
}
