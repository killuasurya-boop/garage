// Loader Laporan Kas Kasir V10 (Fase 3, Owner 10 Des 2026): satu sumber angka = `getShiftAccountability` (buku kas laci)
// + riwayat selisih kasir yang sama + ringkasan HPP (hanya Owner/Manajer). Aturan & susunan di `shift-report-v10.ts`.

import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";

import { getDb } from "@/db";
import { cashSessions, kitchenTickets, payments } from "@/db/schema";
import { salesHppForCashSession } from "@/lib/sales-hpp-report";
import { buildShiftAccountability, loadShiftRaw, paymentGroupOf } from "@/lib/shift-accountability-report";
import type { V101CompareRow, V101Input } from "@/lib/shift-report-v101";
import { buildShiftReportV10, type V10HistoryRow } from "@/lib/shift-report-v10";

export async function loadShiftReportV10(sessionId: string, options: { showHpp: boolean; now?: Date }) {
  const raw = await loadShiftRaw(sessionId);
  if (!raw) return null;
  const acc = buildShiftAccountability(raw);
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
  // V10.1 (Fase 4): detail tambahan; gagal dimuat = laporan tetap V10 (tidak menggagalkan PDF).
  const v101 = await loadV101Input(raw, current?.outletId ?? null).catch(() => null);
  return buildShiftReportV10(acc, {
    history,
    hpp,
    generatedAt: (options.now ?? new Date()).toISOString(),
    v101,
    showPartnerFinance: Boolean(options.showHpp),
  });
}

const LIVE_PAYMENT_STATUSES = ["captured", "paid", "settled", "success"];
const PRODUCED_TICKET_STATUSES = new Set(["ready", "delivered"]);
const COMPARE_LOOKBACK_DAYS = 35;
const COMPARE_MAX = 4;
const jakartaParts = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).formatToParts(date);
  return { weekday: parts.find((p) => p.type === "weekday")?.value ?? "", hour: Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24 };
};

async function loadV101Input(raw: NonNullable<Awaited<ReturnType<typeof loadShiftRaw>>>, outletId: string | null): Promise<V101Input> {
  const db = getDb();
  const orderIds = raw.orders.map((order) => order.id);
  const tickets = orderIds.length
    ? await db
        .select({
          ticketNo: kitchenTickets.ticketNo,
          orderId: kitchenTickets.orderId,
          orderNo: kitchenTickets.orderNo,
          station: kitchenTickets.station,
          status: kitchenTickets.status,
          items: kitchenTickets.items,
          readyAt: kitchenTickets.readyAt,
          createdAt: kitchenTickets.createdAt,
        })
        .from(kitchenTickets)
        .where(inArray(kitchenTickets.orderId, orderIds))
    : [];

  // Pembanding: shift tertutup outlet yang sama, hari (WIB) sama & jam buka ±2 jam, maks 4 terakhir dalam 5 minggu.
  let comparison: V101CompareRow[] = [];
  const openedAt = new Date(raw.session.openedAt);
  if (outletId) {
    const target = jakartaParts(openedAt);
    const candidates = await db
      .select({ id: cashSessions.id, code: cashSessions.code, openedAt: cashSessions.openedAt })
      .from(cashSessions)
      .where(
        and(
          eq(cashSessions.outletId, outletId),
          eq(cashSessions.status, "closed"),
          lt(cashSessions.openedAt, openedAt),
          gte(cashSessions.openedAt, new Date(openedAt.getTime() - COMPARE_LOOKBACK_DAYS * 86_400_000)),
        ),
      )
      .orderBy(desc(cashSessions.openedAt));
    const picked = candidates
      .filter((row) => {
        const parts = jakartaParts(row.openedAt);
        const hourGap = Math.min(Math.abs(parts.hour - target.hour), 24 - Math.abs(parts.hour - target.hour));
        return parts.weekday === target.weekday && hourGap <= 2;
      })
      .slice(0, COMPARE_MAX);
    if (picked.length) {
      const rows = await db
        .select({ cashSessionId: payments.cashSessionId, orderId: payments.orderId, method: payments.method, amount: payments.amount })
        .from(payments)
        .where(and(inArray(payments.cashSessionId, picked.map((row) => row.id)), inArray(payments.status, LIVE_PAYMENT_STATUSES)));
      comparison = picked.map((session) => {
        const own = rows.filter((row) => row.cashSessionId === session.id);
        const sumOf = (group: string) => own.filter((row) => paymentGroupOf(row.method) === group).reduce((total, row) => total + row.amount, 0);
        return {
          code: session.code,
          openedAt: session.openedAt.toISOString(),
          sales: own.reduce((total, row) => total + row.amount, 0),
          orders: new Set(own.map((row) => row.orderId ?? "")).size,
          cash: sumOf("Tunai"),
          qris: sumOf("QRIS"),
        };
      });
    }
  }

  return {
    ledgerLines: raw.ledger ? raw.ledger.lines.map((line) => ({ at: line.at, label: line.label, signed: line.signed, running: line.running })) : null,
    tickets: tickets.map((ticket) => ({
      ticketNo: ticket.ticketNo,
      orderId: ticket.orderId,
      orderNo: ticket.orderNo,
      station: ticket.station,
      status: ticket.status,
      items: Array.isArray(ticket.items) ? ticket.items : [],
      createdAt: ticket.createdAt.toISOString(),
      produced: ticket.readyAt !== null || PRODUCED_TICKET_STATUSES.has(ticket.status),
    })),
    audits: raw.audits.map((log) => ({ action: log.action, actor: log.actor, createdAt: log.createdAt, metadata: log.metadata })),
    comparison,
  };
}
