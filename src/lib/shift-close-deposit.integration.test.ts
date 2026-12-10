import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Role } from "@/lib/garage-data";
import type { GarageSession } from "@/lib/server-auth";
import { cashCount } from "@/lib/test-helpers/cash-count";
import { seedGarageBasics, setupGarageTestDb, teardownGarageTestDb, type GarageTestDb } from "@/lib/test-helpers/garage-test-db";

// =============================================================================
// Owner 29 Okt 2026 — "kasir catat setoran": tutup shift menutup laci di buku kas
// (selisih → setoran dalam perjalanan → modal ditinggal) tanpa mengubah kas seharusnya,
// dan setoran muncul sebagai baris Setoran yang dikonfirmasi lewat bukti bank.
// =============================================================================

/* eslint-disable @typescript-eslint/no-explicit-any */
let t: GarageTestDb;
let svc: typeof import("@/lib/garage-service");
let ledger: typeof import("@/lib/cash-ledger");
let outletId = "";
const KASIR = "user-setoran-kasir";
const MANAJER = "user-setoran-manajer";
const PIN = "582014";

function as(userId: string, role: Role): GarageSession {
  return {
    user: { id: userId, name: `Nama ${userId}`, email: `${userId}@garage.id` },
    profile: {
      id: `sp-${userId}`,
      role,
      shiftLabel: "Pagi",
      deviceLabel: "Kasir-1",
      passwordResetRequired: false,
      outlet: { id: outletId, code: "TST", name: "Outlet Test", timezone: "Asia/Jakarta" },
    },
  } as unknown as GarageSession;
}
const kasir = () => as(KASIR, "Kasir");
const manajer = () => as(MANAJER, "Manajer");

async function openShift(openingCash = 100_000, openingHandoverNote?: string) {
  const opened: any = await svc.createCashSession({ openingCash, managerPin: PIN, openingHandoverNote } as any, kasir());
  return opened.id as string;
}

/** Penjualan tunai di laci (buku kas) supaya ada uang lebih dari modal untuk disetor. */
async function cashSale(sessionId: string, amount: number) {
  await ledger.postDrawerCash(t.getDb(), { sessionId, delta: amount, sourceType: "sale", sourceId: sessionId, actorUserId: KASIR });
}

async function rowsFor(sessionId: string) {
  const { eq } = await import("drizzle-orm");
  return t.getDb().select().from(t.schema.cashLedgerEntries).where(eq(t.schema.cashLedgerEntries.cashSessionId, sessionId));
}

/** Net laci per shift dari SEMUA baris (termasuk penutupan) — harus 0 setelah tutup. */
async function drawerNet(sessionId: string) {
  return (await rowsFor(sessionId)).reduce((sum: number, row: any) => sum + (row.toAccount === "drawer" ? row.amount : row.fromAccount === "drawer" ? -row.amount : 0), 0);
}

async function session(id: string) {
  const { eq } = await import("drizzle-orm");
  const [row] = await t.getDb().select().from(t.schema.cashSessions).where(eq(t.schema.cashSessions.id, id));
  return row;
}

beforeAll(async () => {
  t = await setupGarageTestDb();
  ({ outletId } = await seedGarageBasics(t, { userId: KASIR }));
  svc = await import("@/lib/garage-service");
  ledger = await import("@/lib/cash-ledger");
  const { hashPin } = await import("@/lib/attendance");
  const { eq } = await import("drizzle-orm");
  const d = t.getDb();
  await d.insert(t.schema.user).values({ id: MANAJER, name: "Manajer Setoran", email: `${MANAJER}@garage.id` } as any);
  await d
    .insert(t.schema.staffProfiles)
    .values([
      { userId: KASIR, outletId, role: "Kasir", status: "active" },
      { userId: MANAJER, outletId, role: "Manajer", status: "active", pinHash: hashPin(PIN) },
    ])
    .onConflictDoNothing();
  for (const s of await d.select().from(t.schema.cashSessions).where(eq(t.schema.cashSessions.status, "open"))) {
    await d.update(t.schema.cashSessions).set({ status: "closed", closedAt: new Date() }).where(eq(t.schema.cashSessions.id, s.id));
  }
}, 90_000);

afterAll(async () => {
  if (t) await teardownGarageTestDb(t);
});

describe("tutup shift + setoran tercatat", () => {
  it("ada uang disetor tanpa rekening → ditolak, shift tetap buka", async () => {
    const id = await openShift();
    await cashSale(id, 50_000);
    const counted = { actualCash: 150_000, denominations: cashCount(150_000), recountDenominations: cashCount(150_000) };
    await expect(svc.closeCashSession(id, { ...counted, depositAmount: 50_000 }, kasir())).rejects.toThrow(/rekening tujuan setoran/);
    expect((await session(id)).status).toBe("open");
    await svc.closeCashSession(id, { ...counted, depositAmount: 50_000, depositAccount: "bank_jago" }, kasir());
    const rows = await rowsFor(id);
    expect(rows.filter((r: any) => r.sourceType === "close_deposit").map((r: any) => r.amount)).toEqual([50_000]);
    expect(rows.filter((r: any) => r.sourceType === "close_float").map((r: any) => r.amount)).toEqual([100_000]);
    expect(await drawerNet(id)).toBe(0);
  });

  it("pas: setoran → dalam perjalanan + baris Setoran; modal ditinggal; laci shift = 0; kas seharusnya tidak berubah", async () => {
    const id = await openShift();
    await cashSale(id, 60_000);
    const closed: any = await svc.closeCashSession(
      id,
      { actualCash: 160_000, denominations: cashCount(160_000), recountDenominations: cashCount(160_000), depositAmount: 60_000, depositAccount: "bank_bni" },
      kasir(),
    );
    expect(closed.deposit).toMatchObject({ amount: 60_000, account: "bank_bni" });
    expect(closed.deposit.refNo).toMatch(/^KAS-\d{6}-\d{4}$/);

    const s = await session(id);
    expect(s).toMatchObject({ expectedCash: 160_000, actualCash: 160_000, discrepancy: 0, floatLeft: 100_000, depositAmount: 60_000 });
    expect(await ledger.drawerBalance(id)).toBe(160_000); // kas seharusnya beku
    expect((await ledger.checkDrawerCache(id))?.difference).toBe(0); // tidak memicu alert cache≠buku kas
    expect(await drawerNet(id)).toBe(0);

    const rows = await rowsFor(id);
    const deposit = rows.find((r: any) => r.sourceType === "close_deposit") as any;
    expect(deposit).toMatchObject({ fromAccount: "drawer", toAccount: "deposit_transit", amount: 60_000 });
    expect(rows.find((r: any) => r.sourceType === "close_variance")).toBeUndefined();

    // Fase 1.1 (10 Des 2026): ringkasan/PDF shift tidak menghitung setoran tutup shift sebagai kas keluar
    // → tidak ada baris merah palsu "tidak ada di buku kas laci".
    const summary: any = await svc.getCashSessionSummary(id, KASIR);
    expect(summary.reconciliation).toMatchObject({ cashOut: 0, closingDeposit: 60_000, otherAdjustments: 0, expectedCash: 160_000 });
    expect(summary.cashMovements).toMatchObject({ cashOut: 0, closingDeposit: 60_000 });
    expect(summary.movements.find((m: any) => m.closingDeposit)?.amount).toBe(60_000);
    expect(summary.session).toMatchObject({ floatLeft: 100_000, depositAmount: 60_000 });

    const { eq } = await import("drizzle-orm");
    const [movement] = await t.getDb().select().from(t.schema.cashMovements).where(eq(t.schema.cashMovements.id, closed.deposit.id));
    expect(movement).toMatchObject({ status: "recorded", categoryKey: "setoran", depositAccount: "bank_bni", amount: 60_000, cashSessionId: id, ledgerEntryId: deposit.id, createdBy: KASIR });

    // Konfirmasi bank oleh Manajer (≠ penyetor) → rekening BNI bertambah, dalam perjalanan habis.
    const transitBefore = await ledger.accountBalance("deposit_transit", outletId);
    const bniBefore = await ledger.accountBalance("bank_bni", null);
    await svc.confirmCashDeposit(movement.id, { bankRef: "BNI-TRX-001" }, manajer());
    expect(await ledger.accountBalance("deposit_transit", outletId)).toBe(transitBefore - 60_000);
    expect(await ledger.accountBalance("bank_bni", null)).toBe(bniBefore + 60_000);
    // Setoran shift yang sudah tutup tidak bisa dibatalkan.
    await expect(svc.voidCashMovement(movement.id, "coba batal", manajer())).rejects.toBeTruthy();
  });

  it("kurang: selisih tercatat jujur, setoran dari kas fisik, laci shift = 0", async () => {
    const id = await openShift();
    await cashSale(id, 45_000);
    await svc.closeCashSession(
      id,
      { actualCash: 140_000, denominations: cashCount(140_000), recountDenominations: cashCount(140_000), depositAmount: 40_000, depositAccount: "bank_jago" },
      kasir(),
    );
    const s = await session(id);
    expect(s).toMatchObject({ expectedCash: 145_000, actualCash: 140_000, discrepancy: -5_000, depositAmount: 40_000 });
    const rows = await rowsFor(id);
    expect(rows.find((r: any) => r.sourceType === "close_variance")).toMatchObject({ fromAccount: "drawer", toAccount: "external", amount: 5_000 });
    expect(rows.find((r: any) => r.sourceType === "close_deposit")).toMatchObject({ amount: 40_000 });
    expect(rows.find((r: any) => r.sourceType === "close_float")).toMatchObject({ amount: 100_000 });
    expect(await drawerNet(id)).toBe(0);
    expect(await ledger.drawerBalance(id)).toBe(145_000);
  });

  it("laporan shift: kas seharusnya & buku kas laci tidak berubah, penutupan tampil terpisah; akun laci outlet hanya shift buka", async () => {
    const id = await openShift();
    await svc.closeCashSession(
      id,
      { actualCash: 102_000, denominations: cashCount(102_000), recountDenominations: cashCount(102_000), depositAmount: 2_000, depositAccount: "bank_bni" },
      kasir(),
    );
    const { getShiftAccountability } = await import("@/lib/shift-accountability-report");
    const report: any = await getShiftAccountability(id);
    expect(report.cash.expected).toBe(100_000);
    expect(report.cash.variance).toBe(2_000);
    expect(report.cash.ledgerLines.map((l: any) => l.sourceType)).toEqual(["opening"]);
    expect(report.cash.ledgerLines.at(-1).running).toBe(100_000);
    expect(report.cash.closingLines.map((l: any) => l.sourceType).sort()).toEqual(["close_deposit", "close_float", "close_variance"]);
    const { renderShiftAccountabilityPdf } = await import("@/lib/shift-accountability-pdf");
    expect((await renderShiftAccountabilityPdf(report)).subarray(0, 5).toString()).toBe("%PDF-");

    // Semua shift tes sudah tutup → saldo akun laci outlet = 0 (tidak menumpuk lagi).
    const { eq, and } = await import("drizzle-orm");
    const open = await t.getDb().select().from(t.schema.cashSessions).where(and(eq(t.schema.cashSessions.outletId, outletId), eq(t.schema.cashSessions.status, "open")));
    expect(open).toHaveLength(0);
    const testSessions = (await t.getDb().select({ id: t.schema.cashSessions.id, ledgerMode: t.schema.cashSessions.ledgerMode }).from(t.schema.cashSessions)).filter((s: any) => s.ledgerMode);
    for (const s of testSessions) {
      if ((await rowsFor(s.id)).some((r: any) => r.sourceType.startsWith("close_"))) expect(await drawerNet(s.id)).toBe(0);
    }
  });
  it("Fase 2: jumlah ditransfer > dihitung ditolak; transfer tercatat apa adanya", async () => {
    const id = await openShift();
    await cashSale(id, 70_000);
    const counted = { actualCash: 170_000, denominations: cashCount(170_000), recountDenominations: cashCount(170_000) };
    await expect(svc.closeCashSession(id, { ...counted, depositAmount: 180_000, depositAccount: "bank_bni" }, kasir())).rejects.toThrow(/tidak boleh lebih besar/);
    expect((await session(id)).status).toBe("open");
    const closed: any = await svc.closeCashSession(id, { ...counted, depositAmount: 70_000, depositAccount: "bank_bni" }, kasir());
    expect(closed.deposit).toMatchObject({ amount: 70_000, account: "bank_bni" });
    expect(await session(id)).toMatchObject({ status: "closed", floatLeft: 100_000, depositAmount: 70_000 });
    expect(await drawerNet(id)).toBe(0);
  });

  it("Fase 2: transfer uang bulat, sisa pecahan = modal besok; buka shift dicocokkan dengan sisa kemarin", async () => {
    const id = await openShift();
    await cashSale(id, 1_062_000);
    // Dihitung 1.162.000 → transfer uang bulat 1.080.000 → modal besok 82.000 (bukan lagi = modal awal 100.000).
    await svc.closeCashSession(
      id,
      { actualCash: 1_162_000, denominations: cashCount(1_162_000), recountDenominations: cashCount(1_162_000), depositAmount: 1_080_000, depositAccount: "bank_jago" },
      kasir(),
    );
    expect(await session(id)).toMatchObject({ floatLeft: 82_000, depositAmount: 1_080_000 });
    const rows = await rowsFor(id);
    expect(rows.find((r: any) => r.sourceType === "close_deposit")).toMatchObject({ amount: 1_080_000 });
    expect(rows.find((r: any) => r.sourceType === "close_float")).toMatchObject({ amount: 82_000 });

    // Besok: hitungan modal beda dari sisa kemarin tanpa catatan → ditolak, menyebut sisa kemarin.
    await expect(openShift(80_000)).rejects.toMatchObject({ code: "OPENING_HANDOVER_MISMATCH", expected: 82_000, difference: -2_000 });
    await expect(openShift(80_000, "ok")).rejects.toMatchObject({ code: "OPENING_HANDOVER_MISMATCH" });
    const withNote = await openShift(80_000, "Rp2.000 dipakai beli es batu malam");
    expect(await session(withNote)).toMatchObject({ openingCash: 80_000, openingExpectedFloat: 82_000, openingHandoverNote: "Rp2.000 dipakai beli es batu malam" });
    await svc.closeCashSession(withNote, { actualCash: 80_000, denominations: cashCount(80_000), recountDenominations: cashCount(80_000), depositAmount: 0 }, kasir());

    // Sama dengan sisa kemarin → tanpa catatan.
    const match = await openShift(80_000);
    expect(await session(match)).toMatchObject({ openingExpectedFloat: 80_000, openingHandoverNote: null });
    await svc.closeCashSession(match, { actualCash: 80_000, denominations: cashCount(80_000), recountDenominations: cashCount(80_000), depositAmount: 0 }, kasir());
  });

  it("Fase 2: konfirmasi setoran dengan mutasi bank berbeda → catatan wajib + baris beda; rekening = mutasi bank", async () => {
    const id = await openShift(80_000);
    await cashSale(id, 1_021_000);
    const closed: any = await svc.closeCashSession(
      id,
      { actualCash: 1_101_000, denominations: cashCount(1_101_000), recountDenominations: cashCount(1_101_000), depositAmount: 1_021_000, depositAccount: "bank_jago" },
      kasir(),
    );
    const jagoBefore = await ledger.accountBalance("bank_jago", null);
    const transitBefore = await ledger.accountBalance("deposit_transit", outletId);
    await expect(svc.confirmCashDeposit(closed.deposit.id, { bankRef: "JAGO-0812", bankAmount: 1_080_000 }, manajer())).rejects.toMatchObject({
      code: "DEPOSIT_VARIANCE_NOTE_REQUIRED",
    });
    await svc.confirmCashDeposit(closed.deposit.id, { bankRef: "JAGO-0812", bankAmount: 1_080_000, note: "Kasir transfer dari uang pecahan + 59rb" }, manajer());
    expect(await ledger.accountBalance("bank_jago", null)).toBe(jagoBefore + 1_080_000);
    expect(await ledger.accountBalance("deposit_transit", outletId)).toBe(transitBefore - 1_021_000);
    const { eq } = await import("drizzle-orm");
    const variance = await t.getDb().select().from(t.schema.cashLedgerEntries).where(eq(t.schema.cashLedgerEntries.sourceType, "deposit_variance"));
    expect(variance).toHaveLength(1);
    expect(variance[0]).toMatchObject({ fromAccount: "external", toAccount: "bank_jago", amount: 59_000 });

    // Kontrol Kas Owner: setoran beda mutasi bank + modal buka beda dari sisa kemarin (dari tes sebelumnya).
    const oversight = await import("@/lib/cash-oversight");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    const data = await oversight.getCashOversight({ fromDate: today, toDate: today });
    expect(data.exceptions.deposit_bank_variance.map((item) => item.amount)).toEqual([59_000]);
    expect(data.queues.opening_handover_mismatch.map((item) => item.amount)).toEqual([-2_000]);
    expect(data.queues.opening_handover_mismatch[0].detail).toMatch(/es batu/);
  });

  it("Fase 3: PDF Laporan Kas Kasir V10 dari data asli — kontrol lulus, serah-terima & setoran tercatat", async () => {
    const id = await openShift(80_000);
    await cashSale(id, 182_000);
    await svc.closeCashSession(
      id,
      { actualCash: 262_000, denominations: cashCount(262_000), recountDenominations: cashCount(262_000), depositAmount: 250_000, depositAccount: "bank_bni" },
      kasir(),
    );
    const { loadShiftReportV10 } = await import("@/lib/shift-report-v10-data");
    const report: any = await loadShiftReportV10(id, { showHpp: true });
    expect(report.moneyFlow).toMatchObject({ counted: 262_000, deposit: 250_000, floatLeft: 12_000, depositConfirmed: false });
    expect(report.handover).toMatchObject({ expectedFromPrevious: 80_000, openingCash: 80_000, difference: 0 });
    expect(report.controls.filter((c: any) => c.ok === false)).toEqual([]);
    expect(report.movements).toEqual([]); // setoran tutup shift bukan kas keluar
    expect(report.history.length).toBeGreaterThan(0);
    expect(report.draft).toBe(true);
    // Fase 4 (V10.1): lampiran detail dari data asli.
    expect(report.version).toBe("V10.1");
    expect(report.v101.candidates).toEqual([]); // selisih 0
    expect(report.v101.timeline.at(-1).balance).toBe(262_000); // modal 80.000 + jual 182.000 (tanpa baris penutupan)
    expect(report.v101.producedUnpaid).toEqual([]);
    const { renderShiftReportV10Pdf } = await import("@/lib/shift-report-v10-pdf");
    const pdf = await renderShiftReportV10Pdf(report);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect((pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
