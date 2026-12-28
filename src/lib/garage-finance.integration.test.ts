import { describe, it, expect, beforeAll, afterAll } from "vitest";

import type { GarageSession } from "@/lib/server-auth";
import type { Role } from "@/lib/garage-data";
import {
  setupGarageTestDb,
  teardownGarageTestDb,
  seedGarageBasics,
  type GarageTestDb,
} from "@/lib/test-helpers/garage-test-db";

// =============================================================================
// STEP 5 (Admin Finance) — TEST INTEGRASI: transaksi kasir OTOMATIS masuk ke
// laporan keuangan. Membuktikan getFinanceSummary mengagregasi payment
// (status "captured") jadi omzet + rincian metode bayar, dan kas terpantau.
// =============================================================================

/* eslint-disable @typescript-eslint/no-explicit-any */
let t: GarageTestDb;
let createOrder: any;
let getFinanceSummary: any;
let outletId = "";
const KASIR = "user-itest-kasir";

function kasirSession(): GarageSession {
  return {
    user: { id: KASIR, name: "Kasir Test" },
    profile: {
      id: "sp-kasir",
      role: "Kasir" as Role,
      shiftLabel: "Pagi",
      deviceLabel: "Kasir-1",
      passwordResetRequired: false,
      outlet: { id: outletId, code: "TST", name: "Outlet Test", timezone: "Asia/Jakarta" },
    },
  } as unknown as GarageSession;
}

let totalCash = 0;
let totalQris = 0;

beforeAll(async () => {
  t = await setupGarageTestDb();
  const seeded = await seedGarageBasics(t, { userId: KASIR });
  outletId = seeded.outletId;

  const svc = await import("@/lib/garage-service");
  createOrder = svc.createOrder;
  getFinanceSummary = svc.getFinanceSummary;

  // Kasir buat 2 transaksi: 1 Cash (kopi) + 1 QRIS (nasi).
  const cash = await createOrder(
    {
      orderType: "takeaway",
      paymentMethod: "Cash",
      cashReceived: 100_000,
      items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
    },
    kasirSession(),
  );
  totalCash = cash.total;

  const qris = await createOrder(
    {
      orderType: "takeaway",
      paymentMethod: "QRIS",
      paymentReference: "QR-TEST-001",
      items: [{ itemId: "itm-food", variantId: "reg", qty: 1 }],
    },
    kasirSession(),
  );
  totalQris = qris.total;
}, 60_000);

afterAll(async () => {
  await teardownGarageTestDb(t);
});

describe("Finance — transaksi kasir teragregasi (DB nyata)", () => {
  it("rincian metode bayar memuat Cash & QRIS dengan nominal benar", async () => {
    const summary = await getFinanceSummary({ outletId, openedBy: KASIR });
    const byMethod: Record<string, number> = {};
    for (const row of summary.paymentBreakdown) byMethod[row.method] = row.amount;

    expect(byMethod.Cash).toBe(totalCash);
    expect(byMethod.QRIS).toBe(totalQris);
  });

  it("omzet total = jumlah seluruh pembayaran captured", async () => {
    const summary = await getFinanceSummary({ outletId, openedBy: KASIR });
    const total = summary.paymentBreakdown.reduce((s: number, r: any) => s + r.amount, 0);
    expect(total).toBe(totalCash + totalQris);

    // share metode menjumlah ~100% (toleransi pembulatan).
    const shareSum = summary.paymentBreakdown.reduce((s: number, r: any) => s + r.share, 0);
    expect(Math.abs(shareSum - 100)).toBeLessThanOrEqual(1);
  });

  it("menghubungkan transaksi, laba Owner, PDF, Excel dan saldo mitra outlet", async () => {
    const { getDb } = await import("@/db");
    const { partners, partnerSettlements } = await import("@/db/schema");
    const db = getDb();
    const [partner] = await db.insert(partners).values({ outletId, name: "Uji", code: "MIT-TEST" }).returning();
    await db.insert(partnerSettlements).values(["approved", "partially_paid", "draft", "submitted", "cancelled", "disputed", "paid"].map(status => ({
      outletId, partnerId: partner.id, periodFrom: new Date(), periodTo: new Date(), status,
      settlementNo: "P-" + status, liabilityTotal: 20_000, paidAmount: status === "partially_paid" ? 4_000 : 0,
    })));
    const { approvedPartnerBalance } = await import("@/lib/owner-partner-balance");
    expect(await approvedPartnerBalance(crypto.randomUUID())).toBe(0);
    const { getOwnerReportData } = await import("@/lib/garage-owner-report");
    const { getFinanceOverview } = await import("@/lib/garage-service");
    const data = await getOwnerReportData(undefined, outletId);
    const { today } = await getFinanceOverview();
    expect(data.partnerBalance).toBe(36_000);
    expect(data.pnl.revenue).toBeGreaterThan(0);
    expect(data.pnl).toMatchObject({ revenue: today.netSales, net: today.netProfit, expenses: today.expense });
    const { generateOwnerReportPdf } = await import("@/lib/garage-owner-report-pdf");
    const { generateOwnerReportXlsx } = await import("@/lib/garage-owner-report-xlsx");
    expect((await generateOwnerReportPdf(data)).subarray(0, 4).toString()).toBe("%PDF");
    const Excel = (await import("exceljs")).default;
    const wb = new Excel.Workbook();
    await wb.xlsx.load(await generateOwnerReportXlsx(data));
    const values = new Map();
    wb.getWorksheet("Ringkasan")!.eachRow(row => values.set(row.getCell(1).value, row.getCell(2).value));
    expect(values.get("Laba bersih")).toBe(today.netProfit);
    expect(values.get("Sisa setoran disetujui - outlet aktif, semua periode")).toBe(36_000);
    expect((await getOwnerReportData("2026-01-02", outletId)).partnerBalance).toBeNull();
  }, 60_000);

  it("kas terpantau: shift terbuka, cash order menambah expectedCash", async () => {
    const summary = await getFinanceSummary({ outletId, openedBy: KASIR });
    expect(summary.cashSession.status).toBe("open");
    // opening 100.000 + total transaksi Cash (QRIS tidak menambah kas).
    expect(summary.cashSession.expectedCash).toBe(100_000 + totalCash);
  });
});
