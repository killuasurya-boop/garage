// Laporan Kas Kasir V10.1 — detail pro (Owner 10 Des 2026, rencana "kas kasir rapi", Fase 4).
// Aturan MURNI (tanpa DB): dipanggil `buildShiftReportV10` bila loader menyertakan data tambahan (`V101Input`).
// Prinsip: setiap angka bisa ditelusuri ke baris sumbernya; data yang tidak tercatat ditulis "tidak tercatat", bukan 0;
// kandidat penyebab selisih = petunjuk pemeriksaan, bukan tuduhan.
import { paymentGroupOf, type ShiftAccountability } from "@/lib/shift-accountability-report";

export const V101_VERSION = "V10.1";

export type V101LedgerLine = { at: string; label: string; signed: number; running: number };
export type V101Ticket = {
  ticketNo: string;
  orderId: string | null;
  orderNo: string | null;
  station: string;
  status: string;
  items: string[];
  createdAt: string;
  /** Produk sudah dibuat (tiket siap/diantar/selesai). */
  produced: boolean;
};
export type V101Audit = { action: string; actor: string; createdAt: string; metadata: Record<string, unknown> | null };
/** Shift pembanding (hari & nomor shift sama, minggu-minggu sebelumnya) — dari pembayaran lunas. */
export type V101CompareRow = { code: string; openedAt: string; sales: number; orders: number; cash: number; qris: number };
export type V101Input = {
  ledgerLines: V101LedgerLine[] | null;
  tickets: V101Ticket[];
  audits: V101Audit[];
  comparison: V101CompareRow[];
};

export type V101Movement = { at: string; type: string; category: string; description: string; amount: number };
export type VarianceCandidate = { kind: "pembayaran" | "kembalian" | "kas" | "pasangan"; label: string; amount: number; at: string | null; hint: string };

const LIVE = new Set(["captured", "paid", "settled", "success"]);
const MAX_PAIR_POOL = 80;
const MAX_PAIRS = 5;
const REPRINT_PREFIX = "Reprint receipt";

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const jakartaHour = (iso: string) =>
  Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).format(new Date(iso))) % 24;

type SessionPayment = { orderNo: string; method: string; amount: number; at: string; metadata: Record<string, unknown> | null };

/** Pembayaran lunas yang tercatat di shift ini (bukan shift lain yang melunasi order shift ini). */
export function sessionPayments(acc: Pick<ShiftAccountability, "session" | "transactions">): SessionPayment[] {
  return acc.transactions
    .flatMap((tx) =>
      tx.payments
        .filter((p) => LIVE.has(p.status) && p.cashSessionId === acc.session.id)
        .map((p) => ({ orderNo: tx.orderNo, method: p.method, amount: p.amount, at: p.createdAt, metadata: p.metadata })),
    )
    .sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * 1. Kandidat penyebab selisih: satu baris bernominal sama dengan |selisih|, atau pasangan dua baris yang jumlahnya sama.
 * Pasangan dibatasi (kolam ≤80 baris, ≤5 pasangan) supaya laporan tetap ringkas.
 */
export function varianceCandidates(variance: number, payments: SessionPayment[], movements: V101Movement[]): VarianceCandidate[] {
  const target = Math.abs(Math.round(variance));
  if (!target) return [];
  const pool: VarianceCandidate[] = [];
  for (const p of payments) {
    const group = paymentGroupOf(p.method);
    pool.push({
      kind: "pembayaran",
      label: `${p.orderNo} · ${group}`,
      amount: p.amount,
      at: p.at,
      hint: group === "Tunai" ? "Cek: mungkin sebenarnya QRIS/transfer tapi tercatat Tunai" : "Cek: mungkin dibayar tunai tapi tercatat non-tunai",
    });
    const change = num(p.metadata?.change);
    if (group === "Tunai" && change && change > 0) {
      pool.push({ kind: "kembalian", label: `Kembalian ${p.orderNo}`, amount: change, at: p.at, hint: "Cek: kembalian lebih/kurang diberikan" });
    }
  }
  for (const m of movements) {
    pool.push({ kind: "kas", label: `${m.type} · ${m.category} · ${m.description}`.slice(0, 80), amount: m.amount, at: m.at, hint: "Cek: kas keluar/masuk tidak dicatat atau dicatat dobel" });
  }
  const singles = pool.filter((row) => row.amount === target);
  const pairs: VarianceCandidate[] = [];
  const pairPool = pool.filter((row) => row.amount > 0 && row.amount < target).slice(0, MAX_PAIR_POOL);
  outer: for (let i = 0; i < pairPool.length; i += 1) {
    for (let j = i + 1; j < pairPool.length; j += 1) {
      if (pairPool[i].amount + pairPool[j].amount !== target) continue;
      pairs.push({
        kind: "pasangan",
        label: `${pairPool[i].label} + ${pairPool[j].label}`,
        amount: target,
        at: null,
        hint: "Dua baris yang jumlahnya sama dengan selisih",
      });
      if (pairs.length >= MAX_PAIRS) break outer;
    }
  }
  return [...singles, ...pairs];
}

/**
 * 2. Analisa tunai dari uang diterima & kembalian (metadata pembayaran). Split tender tidak dianalisa (uang diterima
 * berlaku untuk seluruh order). Tidak tercatat ≠ 0: dihitung terpisah.
 */
export function cashTenderAnalysis(payments: SessionPayment[]) {
  const cash = payments.filter((p) => paymentGroupOf(p.method) === "Tunai");
  const split = cash.filter((p) => p.metadata?.kind === "split");
  const single = cash.filter((p) => p.metadata?.kind !== "split");
  const recorded = single
    .map((p) => {
      const received = num(p.metadata?.cashReceived);
      if (received === null) return null;
      // Refund sebagian mengurangi `amount` tetapi uang diterima/kembalian tetap → bandingkan dengan nominal asli (review #304).
      const tendered = num(p.metadata?.originalAmount) ?? p.amount + (num(p.metadata?.refundedAmount) ?? 0);
      const change = num(p.metadata?.change) ?? Math.max(0, received - tendered);
      return { orderNo: p.orderNo, amount: tendered, received, change };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);
  const received = recorded.reduce((total, row) => total + row.received, 0);
  const change = recorded.reduce((total, row) => total + row.change, 0);
  const recordedAmount = recorded.reduce((total, row) => total + row.amount, 0);
  const largest = recorded.reduce<(typeof recorded)[number] | null>((best, row) => (!best || row.change > best.change ? row : best), null);
  return {
    payments: cash.length,
    cashSales: cash.reduce((total, p) => total + p.amount, 0),
    recordedCount: recorded.length,
    notRecordedCount: single.length - recorded.length,
    splitCount: split.length,
    received,
    change,
    net: received - change,
    recordedAmount,
    /** Uang diterima − kembalian = nominal pembayaran tercatat (untuk baris yang punya data); null = tidak ada data. */
    balanced: recorded.length ? received - change === recordedAmount : null,
    exactCount: recorded.filter((row) => row.change === 0).length,
    bigNoteCount: recorded.filter((row) => row.received >= 100_000).length,
    largestChange: largest && largest.change > 0 ? { orderNo: largest.orderNo, change: largest.change, received: largest.received } : null,
  };
}

/** 3. Kronologi laci per jam dari buku kas (saldo akhir jam = saldo berjalan baris terakhir jam itu). */
export function drawerTimeline(lines: V101LedgerLine[]) {
  const byHour = new Map<number, { hour: number; inflow: number; outflow: number; count: number; balance: number }>();
  for (const line of lines) {
    const hour = jakartaHour(line.at);
    const row = byHour.get(hour) ?? { hour, inflow: 0, outflow: 0, count: 0, balance: 0 };
    if (line.signed > 0) row.inflow += line.signed;
    else row.outflow += -line.signed;
    row.count += 1;
    row.balance = line.running;
    byHour.set(hour, row);
  }
  // Urut sesuai kejadian (shift bisa melewati tengah malam).
  const order: number[] = [];
  for (const line of lines) {
    const hour = jakartaHour(line.at);
    if (!order.includes(hour)) order.push(hour);
  }
  return order.map((hour) => byHour.get(hour)!);
}

/** 4. Produk sudah dibuat Bar/Dapur/Mitra tetapi order-nya tidak lunas (void, belum bayar, sebagian). */
export function producedButUnpaid(tickets: V101Ticket[], transactions: ShiftAccountability["transactions"]) {
  const byOrder = new Map(transactions.map((tx) => [tx.id, tx]));
  return tickets
    .filter((ticket) => ticket.produced)
    .map((ticket) => {
      const tx = ticket.orderId ? byOrder.get(ticket.orderId) : undefined;
      return { ticket, status: tx?.paymentStatus ?? "Tanpa order", balanceDue: tx?.balanceDue ?? 0, orderNo: tx?.orderNo ?? ticket.orderNo ?? "-" };
    })
    .filter((row) => row.status !== "Lunas" && row.status !== "Refund")
    .map((row) => ({
      ticketNo: row.ticket.ticketNo,
      orderNo: row.orderNo,
      station: row.ticket.station,
      items: row.ticket.items.join(", ") || "-",
      at: row.ticket.createdAt,
      status: row.status,
      balanceDue: row.balanceDue,
    }));
}

/** 5b. Cetak ulang struk (audit `Reprint receipt <orderNo>`). */
export function reprintsOf(audits: V101Audit[]) {
  return audits
    .filter((log) => log.action.startsWith(REPRINT_PREFIX))
    .map((log) => ({
      orderNo: String(log.metadata?.orderNo ?? log.action.slice(REPRINT_PREFIX.length).trim()) || "-",
      by: log.actor,
      at: log.createdAt,
      number: num(log.metadata?.reprintNumber),
    }));
}

/** 7. Checklist QRIS per transaksi untuk dicocokkan dengan notifikasi/mutasi BNI. */
export function qrisChecklist(payments: SessionPayment[]) {
  const rows = payments
    .filter((p) => paymentGroupOf(p.method) === "QRIS")
    .map((p) => ({
      at: p.at,
      orderNo: p.orderNo,
      amount: p.amount,
      reference: typeof p.metadata?.reference === "string" && p.metadata.reference.trim() ? p.metadata.reference.trim() : null,
    }));
  return { rows, total: rows.reduce((total, row) => total + row.amount, 0), withoutReference: rows.filter((row) => !row.reference).length };
}

/** 8. Pembanding hari & shift yang sama (rata-rata minggu sebelumnya). Angka dari pembayaran lunas di shift. */
export function sameDayComparison(current: Omit<V101CompareRow, "code" | "openedAt">, rows: V101CompareRow[]) {
  if (!rows.length) return null;
  const avg = (pick: (row: V101CompareRow) => number) => Math.round(rows.reduce((total, row) => total + pick(row), 0) / rows.length);
  const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
  const baseline = { sales: avg((r) => r.sales), orders: avg((r) => r.orders), cash: avg((r) => r.cash), qris: avg((r) => r.qris) };
  const pct = (now: number, base: number) => (base > 0 ? Math.round(((now - base) / base) * 100) : null);
  const metric = (label: string, now: number, base: number, unit: "rp" | "count" | "pct") => ({ label, now, base, diffPct: unit === "pct" ? null : pct(now, base), unit });
  const avgOrder = (sales: number, orders: number) => (orders > 0 ? Math.round(sales / orders) : 0);
  return {
    shifts: rows.map((row) => ({ code: row.code, openedAt: row.openedAt, sales: row.sales, orders: row.orders })),
    metrics: [
      metric("Penjualan (lunas di shift)", current.sales, baseline.sales, "rp"),
      metric("Jumlah order", current.orders, baseline.orders, "count"),
      metric("Rata-rata per order", avgOrder(current.sales, current.orders), avgOrder(baseline.sales, baseline.orders), "rp"),
      metric("Porsi tunai (%)", share(current.cash, current.sales), share(baseline.cash, baseline.sales), "pct"),
      metric("Porsi QRIS (%)", share(current.qris, current.sales), share(baseline.qris, baseline.sales), "pct"),
    ],
  };
}

/** Angka shift ini dengan rumus yang sama dengan pembanding (pembayaran lunas di shift). */
export function comparableFigures(payments: SessionPayment[]) {
  const orders = new Set(payments.map((p) => p.orderNo));
  return {
    sales: payments.reduce((total, p) => total + p.amount, 0),
    orders: orders.size,
    cash: payments.filter((p) => paymentGroupOf(p.method) === "Tunai").reduce((total, p) => total + p.amount, 0),
    qris: payments.filter((p) => paymentGroupOf(p.method) === "QRIS").reduce((total, p) => total + p.amount, 0),
  };
}

export function buildV101Details(
  acc: ShiftAccountability,
  input: V101Input,
  ctx: { variance: number | null; closed: boolean; movements: V101Movement[]; showPartnerFinance: boolean },
) {
  const payments = sessionPayments(acc);
  // Hak & laba mitra hanya untuk Owner/Manajer (sama dengan HPP); PDF Kasir tidak memuatnya (review #304).
  const partners = ctx.showPartnerFinance && acc.partners
    ? {
        rows: acc.partners.partners.map((p) => ({ name: p.partnerName, sales: p.sales, payable: p.payable, garageProfit: p.garageProfit })),
        totalPayable: acc.partners.totals.payable,
        note: acc.partners.payoutNote,
      }
    : null;
  return {
    version: V101_VERSION,
    candidates: ctx.closed && ctx.variance ? varianceCandidates(ctx.variance, payments, ctx.movements) : [],
    cashTender: cashTenderAnalysis(payments),
    // Kronologi saldo laci hanya setelah tutup (blind count selama shift buka).
    timeline: ctx.closed && input.ledgerLines ? drawerTimeline(input.ledgerLines) : null,
    producedUnpaid: producedButUnpaid(input.tickets, acc.transactions),
    cancellations: acc.voids.map((v) => ({ orderNo: v.orderNo, at: v.createdAt, scope: v.scope, amount: v.amount, reason: v.reason, status: v.status, by: v.requester })),
    reprints: reprintsOf(input.audits),
    partners,
    qris: qrisChecklist(payments),
    comparison: sameDayComparison(comparableFigures(payments), input.comparison),
  };
}

export type V101Details = ReturnType<typeof buildV101Details>;
