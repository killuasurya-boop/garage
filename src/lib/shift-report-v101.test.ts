import { describe, expect, it } from "vitest";

import {
  buildV101Details,
  cashTenderAnalysis,
  comparableFigures,
  drawerTimeline,
  producedButUnpaid,
  qrisChecklist,
  reprintsOf,
  sameDayComparison,
  varianceCandidates,
} from "@/lib/shift-report-v101";

/* eslint-disable @typescript-eslint/no-explicit-any */
const at = (hm: string) => `2026-12-09T${hm}:00.000Z`; // UTC; WIB = +7 jam
const pay = (orderNo: string, method: string, amount: number, hm: string, metadata: Record<string, unknown> | null = null) => ({
  orderNo,
  method,
  amount,
  at: at(hm),
  metadata,
});

describe("V10.1 — kandidat penyebab selisih", () => {
  it("menemukan baris bernominal sama dan pasangan yang jumlahnya sama", () => {
    const rows = varianceCandidates(
      -15_000,
      [pay("POS-1", "Cash", 15_000, "09:00"), pay("POS-2", "QRIS", 10_000, "09:10"), pay("POS-3", "QRIS", 5_000, "09:20")],
      [{ at: at("10:00"), type: "Keluar", category: "lain_keluar", description: "Es batu", amount: 20_000 }],
    );
    expect(rows.filter((r) => r.kind !== "pasangan").map((r) => r.label)).toEqual(["POS-1 · Tunai"]);
    expect(rows.filter((r) => r.kind === "pasangan")).toHaveLength(1);
    expect(rows.find((r) => r.kind === "pasangan")?.label).toBe("POS-2 · QRIS + POS-3 · QRIS");
  });

  it("selisih 0 = tidak ada kandidat; kembalian ikut dicari", () => {
    expect(varianceCandidates(0, [pay("POS-1", "Cash", 15_000, "09:00")], [])).toEqual([]);
    const rows = varianceCandidates(5_000, [pay("POS-1", "Cash", 45_000, "09:00", { cashReceived: 50_000, change: 5_000 })], []);
    expect(rows.map((r) => r.kind)).toEqual(["kembalian"]);
  });
});

describe("V10.1 — analisa uang tunai", () => {
  it("diterima − kembalian = nominal tercatat; tidak tercatat dihitung terpisah", () => {
    const result = cashTenderAnalysis([
      pay("POS-1", "Cash", 45_000, "09:00", { cashReceived: 50_000, change: 5_000 }),
      pay("POS-2", "Cash", 20_000, "09:10", { cashReceived: 20_000 }),
      pay("POS-3", "Cash", 30_000, "09:20", { cashReceived: 100_000, change: 70_000 }),
      pay("POS-4", "Cash", 12_000, "09:30"),
      pay("POS-5", "Cash", 8_000, "09:40", { kind: "split", cashReceived: 50_000 }),
      pay("POS-6", "QRIS", 99_000, "09:50"),
    ]);
    expect(result).toMatchObject({
      payments: 5,
      cashSales: 115_000,
      recordedCount: 3,
      notRecordedCount: 1,
      splitCount: 1,
      received: 170_000,
      change: 75_000,
      net: 95_000,
      recordedAmount: 95_000,
      balanced: true,
      exactCount: 1,
      bigNoteCount: 1,
    });
    expect(result.largestChange).toEqual({ orderNo: "POS-3", change: 70_000, received: 100_000 });
  });

  it("kembalian tercatat salah → tidak cocok", () => {
    const result = cashTenderAnalysis([pay("POS-1", "Cash", 45_000, "09:00", { cashReceived: 50_000, change: 10_000 })]);
    expect(result.balanced).toBe(false);
    expect(result.net).toBe(40_000);
    expect(cashTenderAnalysis([pay("POS-2", "Cash", 12_000, "09:30")]).balanced).toBeNull();
  });

  it("review #304: refund sebagian tidak membuat analisa tunai 'tidak cocok' (bandingkan dengan nominal asli)", () => {
    const refunded = pay("POS-9", "Cash", 30_000, "10:00", { cashReceived: 50_000, change: 5_000, originalAmount: 45_000, refundedAmount: 15_000 });
    expect(cashTenderAnalysis([refunded])).toMatchObject({ balanced: true, recordedAmount: 45_000, cashSales: 30_000 });
    const legacy = pay("POS-10", "Cash", 30_000, "10:05", { cashReceived: 50_000, change: 5_000, refundedAmount: 15_000 });
    expect(cashTenderAnalysis([legacy]).balanced).toBe(true);
  });

  it("review #304: uang & laba mitra hanya untuk Owner/Manajer", () => {
    const acc = {
      session: { id: "s1" },
      transactions: [],
      voids: [],
      partners: { partners: [{ partnerName: "Mitra A", sales: 50_000, payable: 40_000, garageProfit: 10_000 }], totals: { payable: 40_000 }, payoutNote: null },
    } as any;
    const input = { tickets: [], audits: [], ledgerLines: null, comparison: [] } as any;
    const ctx = { variance: 0, closed: true, movements: [] };
    expect(buildV101Details(acc, input, { ...ctx, showPartnerFinance: false }).partners).toBeNull();
    expect(buildV101Details(acc, input, { ...ctx, showPartnerFinance: true }).partners?.totalPayable).toBe(40_000);
  });
});

describe("V10.1 — kronologi laci, produksi, cetak ulang, QRIS, pembanding", () => {
  it("kronologi per jam WIB dengan saldo akhir jam", () => {
    const rows = drawerTimeline([
      { at: at("08:05"), label: "Modal", signed: 100_000, running: 100_000 },
      { at: at("08:30"), label: "Jual", signed: 20_000, running: 120_000 },
      { at: at("09:15"), label: "Kas keluar", signed: -10_000, running: 110_000 },
    ]);
    expect(rows).toEqual([
      { hour: 15, inflow: 120_000, outflow: 0, count: 2, balance: 120_000 },
      { hour: 16, inflow: 0, outflow: 10_000, count: 1, balance: 110_000 },
    ]);
  });

  it("tiket sudah dibuat tapi order void/belum bayar ditandai; yang lunas atau belum dibuat tidak", () => {
    const tx = (id: string, orderNo: string, paymentStatus: string, balanceDue = 0) => ({ id, orderNo, paymentStatus, balanceDue }) as any;
    const ticket = (ticketNo: string, orderId: string, produced: boolean) => ({
      ticketNo,
      orderId,
      orderNo: null,
      station: "Bar",
      status: produced ? "delivered" : "queue",
      items: ["1x Kopi Susu"],
      createdAt: at("09:00"),
      produced,
    });
    const rows = producedButUnpaid(
      [ticket("T-1", "o1", true), ticket("T-2", "o2", true), ticket("T-3", "o3", true), ticket("T-4", "o4", false)],
      [tx("o1", "POS-1", "Lunas"), tx("o2", "POS-2", "Void"), tx("o3", "POS-3", "Pending", 18_000), tx("o4", "POS-4", "Pending", 5_000)],
    );
    expect(rows.map((r) => [r.ticketNo, r.status, r.balanceDue])).toEqual([
      ["T-2", "Void", 0],
      ["T-3", "Pending", 18_000],
    ]);
  });

  it("cetak ulang dari audit; checklist QRIS menghitung yang tanpa referensi", () => {
    expect(
      reprintsOf([
        { action: "Reprint receipt POS-7", actor: "Kasir A / Kasir", createdAt: at("09:00"), metadata: { orderNo: "POS-7", reprintNumber: 2 } },
        { action: "Order dibatalkan POS-8", actor: "x", createdAt: at("09:00"), metadata: null },
      ]),
    ).toEqual([{ orderNo: "POS-7", by: "Kasir A / Kasir", at: at("09:00"), number: 2 }]);
    const qris = qrisChecklist([pay("POS-1", "QRIS", 20_000, "09:00", { reference: "BNI123" }), pay("POS-2", "QRIS BNI", 15_000, "09:10"), pay("POS-3", "Cash", 5_000, "09:20")]);
    expect(qris).toMatchObject({ total: 35_000, withoutReference: 1 });
    expect(qris.rows.map((r) => r.reference)).toEqual(["BNI123", null]);
  });

  it("pembanding: rata-rata shift sebelumnya, beda persen & porsi tunai", () => {
    const current = comparableFigures([pay("POS-1", "Cash", 60_000, "09:00"), pay("POS-2", "QRIS", 60_000, "09:10")]);
    expect(current).toEqual({ sales: 120_000, orders: 2, cash: 60_000, qris: 60_000 });
    const result = sameDayComparison(current, [
      { code: "A", openedAt: at("01:00"), sales: 100_000, orders: 4, cash: 80_000, qris: 20_000 },
      { code: "B", openedAt: at("01:00"), sales: 100_000, orders: 4, cash: 80_000, qris: 20_000 },
    ]);
    expect(result?.metrics.map((m) => [m.label, m.now, m.base, m.diffPct])).toEqual([
      ["Penjualan (lunas di shift)", 120_000, 100_000, 20],
      ["Jumlah order", 2, 4, -50],
      ["Rata-rata per order", 60_000, 25_000, 140],
      ["Porsi tunai (%)", 50, 80, null],
      ["Porsi QRIS (%)", 50, 20, null],
    ]);
    expect(sameDayComparison(current, [])).toBeNull();
  });
});
