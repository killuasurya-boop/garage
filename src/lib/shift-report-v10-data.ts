// Loader Laporan Kas Kasir V10 (Fase 3, Owner 10 Des 2026): satu sumber angka = `getShiftAccountability` (buku kas laci)
// + riwayat selisih kasir yang sama + ringkasan HPP (hanya Owner/Manajer). Aturan & susunan di `shift-report-v10.ts`.

import { and, desc, eq, lt } from "drizzle-orm";

import { getDb } from "@/db";
import { cashSessions } from "@/db/schema";
import { salesHppForCashSession } from "@/lib/sales-hpp-report";
import { getShiftAccountability } from "@/lib/shift-accountability-report";
import { buildShiftReportV10, type V10HistoryRow } from "@/lib/shift-report-v10";

export async function loadShiftReportV10(sessionId: string, options: { showHpp: boolean; now?: Date }) {
  const acc = await getShiftAccountability(sessionId);
  if (!acc) return null;
  const db = getDb();
  const [current] = await db
    .select({ outletId: cashSessions.outletId, openedBy: cashSessions.openedBy, openedAt: cashSessions.openedAt })
    .from(cashSessions)
    .where(eq(cashSessions.id, sessionId))
    .limit(1);
  const history: V10HistoryRow[] =
    current?.outletId && current.openedBy
      ? (
          await db
            .select({
              code: cashSessions.code,
              openedAt: cashSessions.openedAt,
              discrepancy: cashSessions.discrepancy,
              reviewStatus: cashSessions.reviewStatus,
            })
            .from(cashSessions)
            .where(
              and(
                eq(cashSessions.outletId, current.outletId),
                eq(cashSessions.openedBy, current.openedBy),
                eq(cashSessions.status, "closed"),
                lt(cashSessions.openedAt, current.openedAt),
              ),
            )
            .orderBy(desc(cashSessions.openedAt))
            .limit(7)
        ).map((row) => ({ ...row, openedAt: row.openedAt.toISOString() }))
      : [];
  // HPP/laba produk hanya Owner/Manajer; gagal dimuat = laporan tetap jadi tanpa HPP.
  const hpp = options.showHpp ? await salesHppForCashSession(sessionId).catch(() => null) : null;
  return buildShiftReportV10(acc, { history, hpp, generatedAt: (options.now ?? new Date()).toISOString() });
}
