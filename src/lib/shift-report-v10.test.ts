import { describe, expect, it } from "vitest";

import { buildShiftAccountability, type ShiftRaw } from "@/lib/shift-accountability-report";
import { buildShiftReportV10, v10ReportId } from "@/lib/shift-report-v10";
import { partnerShiftSales } from "@/lib/partner-cashier-rules";

/* eslint-disable @typescript-eslint/no-explicit-any */
const at = (hm: string) => `2026-12-09T${hm}:00.000Z`;

function fixture(overrides: Partial<ShiftRaw["session"]> = {}): ShiftRaw {
  const order = (id: string, total: number, status: string, hm: string) => ({
    id,
    orderNo: `POS-${id}`,
    status,
    subtotal: total,
    service: 0,
    tax: 0,
    discount: 0,
    deliveryFee: 0,
    total,
    tableLabel: "Meja 1",
    channel: "pos",
    orderSource: "pos",
    fulfillment: "dine-in",
    customerName: null,
    customerNote: null,
    createdAt: at(hm),
    cashierName: "Kasir A",
  });
  const pay = (id: string, orderId: string, method: string, amount: number, hm: string) => ({
    id,
    orderId,
    method,
    amount,
    status: "captured",
    cashSessionId: "s1",
    createdAt: at(hm),
    metadata: null,
  });
  return {
    session: {
      id: "s1",
      code: "CS-TST-1",
      outletCode: "TST",
      outletName: "Outlet Test",
      status: "closed",
      businessDate: "2026-12-09",
      shiftNumber: 1,
      cashierId: "u1",
      cashierName: "Kasir A",
      openedAt: at("08:00"),
      closedAt: at("16:00"),
      openingCash: 100_000,
      openingDenominations: { "50000": 2 },
      openingVerifiedByName: null,
      openingVerifiedAt: null,
      denominations: { "100000": 1, "50000": 1 },
      expectedCash: 150_000,
      actualCash: 150_000,
      discrepancy: 0,
      discrepancyStatus: "ok",
      closingNote: null,
      checklist: [],
      closedByName: "Kasir A",
      managerSignOffByName: null,
      managerSignOffAt: null,
      reviewStatus: "pending",
      reviewNote: null,
      reviewedByName: null,
      reviewedAt: null,
      countSkippedReason: null,
      recountCash: null,
      recountDenominations: null,
      recountAt: null,
      discrepancyAcknowledged: false,
      reviewSelfVerified: false,
      floatLeft: 100_000,
      depositAmount: 50_000,
      qrisRecorded: 20_000,
      qrisCounted: 20_000,
      qrisDiscrepancy: 0,
      ledgerMode: true,
      finalStatus: "pending",
      finalVersion: 0,
      openingExpectedFloat: 98_000,
      openingHandoverNote: "Rp2.000 ditambah dari dompet",
      ...overrides,
    },
    orders: [order("o1", 60_000, "paid", "09:00"), order("o2", 20_000, "paid", "10:30"), order("o3", 15_000, "accepted", "11:00")],
    items: [],
    payments: [pay("p1", "o1", "Cash", 60_000, "09:00"), pay("p2", "o2", "QRIS", 20_000, "10:30")],
    movements: [
      { id: "m1", type: "cash_out", category: "Belanja Operasional", description: "Es batu", amount: 10_000, counterparty: "Toko A", referenceNo: "KAS-1", orderNo: null, movementAt: at("12:00"), createdByName: "Kasir A", approvedByName: null, status: "recorded", depositAccount: null, depositConfirmedAt: null, ledgerEntryId: "l-out" },
      { id: "m2", type: "cash_out", category: "Setoran", description: "Setoran tutup shift", amount: 50_000, counterparty: null, referenceNo: "KAS-2", orderNo: null, movementAt: at("16:00"), createdByName: "Kasir A", approvedByName: null, status: "recorded", depositAccount: "bank_bni", depositConfirmedAt: null, ledgerEntryId: "l-dep" },
    ],
    approvals: [],
    audits: [],
    pettyEntries: [],
    incidents: [],
    previous: { code: "CS-TST-0", cashierName: "Kasir B", openedAt: at("00:00"), closedAt: at("07:00"), openingCash: 90_000, floatLeft: 98_000 },
    next: { code: "CS-TST-2", cashierName: "Kasir B", openedAt: at("17:00"), closedAt: null, openingCash: 100_000, floatLeft: null },
    ledger: {
      balance: 150_000,
      lines: [],
      summary: [
        { sourceType: "opening", label: "Modal awal", inflow: 100_000, outflow: 0, net: 100_000, count: 1 },
        { sourceType: "sale", label: "Penjualan tunai", inflow: 60_000, outflow: 0, net: 60_000, count: 1 },
        { sourceType: "drawer_out", label: "Kas keluar", inflow: 0, outflow: 10_000, net: -10_000, count: 1 },
      ],
      closingLines: [
        { id: "l-dep", seq: 9, at: at("16:00"), sourceType: "close_deposit", label: "Setoran", sourceRef: null, note: null, signed: -50_000 },
        { id: "l-float", seq: 10, at: at("16:00"), sourceType: "close_float", label: "Modal", sourceRef: null, note: null, signed: -100_000 },
      ],
    } as any,
  };
}

const build = (raw: ShiftRaw, history: any[] = []) =>
  buildShiftReportV10(buildShiftAccountability(raw), { history, hpp: null, generatedAt: at("16:05") });

describe("Laporan Kas Kasir V10 — builder", () => {
  it("rekonsiliasi bisa dijumlah: modal + tunai − kas keluar = seharusnya; setoran tutup shift tidak dihitung kas keluar", () => {
    const report = build(fixture());
    const rows = Object.fromEntries(report.reconciliation.map((row) => [row.label, row.amount]));
    expect(rows["− Kas keluar laci"]).toBe(-10_000);
    expect(report.reconciliation.find((row) => row.kind === "total")?.amount).toBe(150_000);
    expect(report.reconciliation.find((row) => row.kind === "result")).toMatchObject({ amount: 0, tone: "ok" });
    expect(report.movements.map((m) => m.description)).toEqual(["Es batu"]);
    expect(report.controls.every((c) => c.ok !== false)).toBe(true);
  });

  it("ke mana uang pergi: dihitung = transfer + modal besok; serah-terima beda tercatat sebagai temuan", () => {
    const report = build(fixture());
    expect(report.moneyFlow).toMatchObject({ counted: 150_000, deposit: 50_000, floatLeft: 100_000, depositAccount: "bank_bni", depositConfirmed: false });
    expect(report.controls.find((c) => c.label.startsWith("Dihitung ="))?.ok).toBe(true);
    expect(report.handover).toMatchObject({ expectedFromPrevious: 98_000, difference: 2_000, previousCode: "CS-TST-0", next: { difference: 0 } });
    expect(report.statuses.find((s) => s.key === "handover")).toMatchObject({ tone: "warn" });
    const titles = report.findings.map((f) => f.title);
    expect(titles.some((t) => /Modal buka beda \+Rp2\.000/.test(t))).toBe(true);
    expect(titles.some((t) => /Setoran Rp50\.000 belum dikonfirmasi/.test(t))).toBe(true);
    expect(titles.some((t) => /1 bill belum lunas/.test(t))).toBe(true);
  });

  it("penjualan per saluran & lampiran = penjualan bersih; QRIS cocok", () => {
    const report = build(fixture());
    expect(report.sales.netSales).toBe(80_000);
    expect(report.byChannel.reduce((n, r) => n + r.total, 0)).toBe(80_000);
    expect(report.nonCash).toEqual([expect.objectContaining({ method: "QRIS", recorded: 20_000, counted: 20_000, difference: 0, status: "Cocok" })]);
    expect(report.unpaid).toEqual([expect.objectContaining({ orderNo: "POS-o3", due: 15_000 })]);
  });

  it("satu perbandingan BNI untuk seluruh nama QRIS, tanpa pembayaran gagal atau refund", () => {
    const raw = fixture();
    const qr = raw.payments[1];
    raw.payments = [raw.payments[0], { ...qr, amount: 8000 },
      { ...qr, id: "q2", method: "QRIS BNI", amount: 12000 },
      ...["pending", "failed", "refunded", "voided"].map(status => ({ ...qr, status, id: status }))];
    const report = build(raw);
    expect(report.nonCash).toEqual([expect.objectContaining({ method: "QRIS", count: 2, recorded: 20000, difference: 0 })]);
    expect(report.sales.paymentsReceived).toBe(80000);
  });

  it("BNI berisi nominal meski POS tanpa QRIS tetap menampilkan selisih", () => {
    const raw = fixture({ qrisRecorded: 0, qrisCounted: 12000 });
    raw.payments[1].method = "Transfer";
    expect(build(raw).nonCash).toContainEqual(expect.objectContaining({ group: "QRIS", recorded: 0, counted: 12000, difference: 12000, status: "Beda" }));
  });

  it("diskon dan bruto hanya di shift pelunasan, penerimaan per bagian tetap di shift asal", () => {
    const raw = fixture();
    raw.orders[0].discount = 5000;
    raw.orders[0].subtotal = 65000;
    raw.payments[0].amount = 10000;
    raw.payments.push({ ...raw.payments[0], id: "p3", cashSessionId: "s2", createdAt: at("12:00"), amount: 50000 });
    expect(build(raw).sales).toMatchObject({ netSales: 20000, grossSales: 20000, discountTotal: 0, paymentsReceived: 30000 });
  });

  it("review #302: order lunas di shift lain (pembayaran terakhir di shift B) tidak dihitung penjualan shift ini", () => {
    const raw = fixture();
    // POS-o1 (Rp60.000) dibuat di shift ini, tetapi pembayarannya tercatat di shift berikutnya.
    raw.payments = raw.payments.map((p: any) => (p.orderId === "o1" ? { ...p, cashSessionId: "s2" } : p));
    const report = build(raw);
    expect(report.sales.netSales).toBe(20_000);
    expect(report.sales.paidElsewhere).toEqual({ count: 1, total: 60_000 });
    expect(report.byChannel.reduce((n, r) => n + r.total, 0)).toBe(20_000);
    expect(report.byHour.reduce((n, r) => n + r.total, 0)).toBe(20_000);
    expect(report.transactions.find((tx) => tx.orderNo === "POS-o1")?.status).toBe("Lunas di shift lain");
    expect(report.controls.filter((c) => c.ok === false).map((c) => c.label)).not.toContain("Lampiran transaksi lunas = penjualan bersih");
  });

  it("selisih & riwayat: lebih dan kurang tidak saling menutup; shift format lama tanpa data serah-terima", () => {
    const report = build(fixture({ actualCash: 140_000, discrepancy: -10_000, openingExpectedFloat: null, openingHandoverNote: null, floatLeft: 90_000 }), [
      { code: "A", openedAt: at("01:00"), discrepancy: 5_000, reviewStatus: "verified" },
      { code: "B", openedAt: at("02:00"), discrepancy: -7_000, reviewStatus: "verified" },
      { code: "C", openedAt: at("03:00"), discrepancy: 0, reviewStatus: "verified" },
    ]);
    expect(report.reconciliation.find((row) => row.kind === "result")).toMatchObject({ amount: -10_000, tone: "warn" });
    expect(report.historyTotals).toEqual({ shifts: 3, exact: 1, over: 5_000, short: -7_000 });
    expect(report.handover.difference).toBeNull();
    expect(report.statuses.find((s) => s.key === "handover")?.value).toBe("Format lama");
    // 140.000 = 50.000 + 90.000 → kontrol serah-terima tetap OK walau laci kurang.
    expect(report.controls.find((c) => c.label.startsWith("Dihitung ="))?.ok).toBe(true);
  });

  it("nomor laporan: DRAFT V01 sebelum final; snapshot final dipakai bila ada", () => {
    expect(v10ReportId({ code: "CS-1", finalReportId: null, finalVersion: 0 })).toBe("FIN-CS-1-V01");
    expect(v10ReportId({ code: "CS-1", finalReportId: "FIN-CS-1-V02", finalVersion: 2 })).toBe("FIN-CS-1-V02");
    const report = build(fixture({ finalStatus: "approved", finalReportId: "FIN-CS-TST-1-V01", finalVersion: 1 }));
    expect(report).toMatchObject({ draft: false, reportId: "FIN-CS-TST-1-V01" });
    expect(report.audit.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});


describe("Format closing V13", () => {
  it("memisahkan nilai produk mitra order lunas dari hak mitra dan diskon/biaya", () => {
    const raw = fixture();
    raw.items = [
      { orderId: "o1", itemName: "Dimsum", variantLabel: "Regular", category: "Mitra", qty: 1, unitPrice: 60_000, lineTotal: 60_000, note: null },
      { orderId: "o2", itemName: "Coffee", variantLabel: "Regular", category: "Coffee", qty: 1, unitPrice: 20_000, lineTotal: 20_000, note: null },
    ];
    raw.partnerSales = { ...partnerShiftSales([]), itemKeys: ["Dimsum\u0000Regular"] };
    const report = build(raw);
    expect(report.productBreakdown).toEqual({ itemTotal: 80_000, partnerLineTotal: 60_000, garageLineTotal: 20_000, netDifference: 0 });
    raw.payments = raw.payments.map((p) => p.orderId === "o1" ? { ...p, cashSessionId: "s2" } : p);
    expect(build(raw).productBreakdown).toEqual({ itemTotal: 20_000, partnerLineTotal: 0, garageLineTotal: 20_000, netDifference: 0 });
    raw.partnerSales = null;
    expect(build(raw).productBreakdown.partnerLineTotal).toBeNull();
    expect(build(raw).partnerSalesAvailable).toBe(false);
  });

  it.each([true, false])("merender PDF V13 dengan lampiran QRIS AcroForm, mitra %s", async (withPartner) => {
    const raw = fixture();
    if (withPartner) raw.partnerSales = { itemKeys: [], ...partnerShiftSales([{
      id: "p-line", partnerId: "p", partnerName: "Mitra Uji", itemName: "Kopi", variantLabel: "Es",
      orderNo: "TEST", orderPayment: "pending", createdAt: at("12:30"), qty: 1, unitPrice: 15000,
      unitCost: 10000, status: "ready", cancelledQty: 0, fulfilledQty: 1,
    }]) };
    const report = buildShiftReportV10(buildShiftAccountability(raw), {
      history: [], hpp: null, generatedAt: at("16:05"),
      v101: { ledgerLines: null, tickets: [], audits: [], comparison: [] },
    });
    const { renderShiftReportV10Pdf } = await import("@/lib/shift-report-v10-pdf");
    if (withPartner) expect(report.partners?.totals).toMatchObject({ payable: 10000, garageProfit: 5000, unpaidBillSales: 15000 });
    const pdf = await renderShiftReportV10Pdf(report);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.toString("latin1")).toContain("/AcroForm");
    expect(report.reportId).toBe("FIN-CS-TST-1-V01");
    expect(report.hpp).toBeNull();
  });
});
