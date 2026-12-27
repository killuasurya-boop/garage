import { describe, it, expect, beforeAll, afterAll } from "vitest";

import { cashCount } from "@/lib/test-helpers/cash-count";

import type { GarageSession } from "@/lib/server-auth";
import type { Role } from "@/lib/garage-data";
import {
  setupGarageTestDb,
  teardownGarageTestDb,
  seedGarageBasics,
  type GarageTestDb,
} from "@/lib/test-helpers/garage-test-db";

// =============================================================================
// Buka/tutup shift kasir: hak tutup, sign-off Manajer via PIN, anti tutup ganda,
// guard 1 sesi terbuka per pengguna, dan kas keluar yang tidak di-clamp ke 0.
// =============================================================================

/* eslint-disable @typescript-eslint/no-explicit-any */
let t: GarageTestDb;
let svc: typeof import("@/lib/garage-service");
let outletId = "";
const KASIR = "user-cash-kasir";
const KASIR_LAIN = "user-cash-kasir-2";
const MANAJER = "user-cash-manajer";
const OWNER = "user-cash-owner";
const MANAGER_PIN = "482916";

function sessionFor(userId: string, role: Role): GarageSession {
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

async function openSessionFor(userId: string, expectedCash = 100_000) {
  const [row] = await t
    .getDb()
    .insert(t.schema.cashSessions)
    .values({
      code: `CS-${userId}-${Math.random().toString(36).slice(2, 8)}`,
      openingCash: 100_000,
      expectedCash,
      outletId,
      openedBy: userId,
      status: "open",
    })
    .returning();
  return row;
}

async function sessionRow(id: string) {
  const { eq } = await import("drizzle-orm");
  const [row] = await t
    .getDb()
    .select()
    .from(t.schema.cashSessions)
    .where(eq(t.schema.cashSessions.id, id));
  return row;
}

beforeAll(async () => {
  t = await setupGarageTestDb();
  const seeded = await seedGarageBasics(t, { userId: KASIR });
  outletId = seeded.outletId;
  svc = await import("@/lib/garage-service");
  const { hashPin } = await import("@/lib/attendance");

  const d = t.getDb();
  await d.insert(t.schema.user).values([
    { id: KASIR_LAIN, name: "Kasir Lain", email: `${KASIR_LAIN}@garage.id` },
    { id: MANAJER, name: "Manajer Test", email: `${MANAJER}@garage.id` },
    { id: OWNER, name: "Owner Test", email: `${OWNER}@garage.id` },
  ]);
  await d.insert(t.schema.staffProfiles).values([
    { userId: KASIR, outletId, role: "Kasir", status: "active" },
    { userId: KASIR_LAIN, outletId, role: "Kasir", status: "active" },
    { userId: MANAJER, outletId, role: "Manajer", status: "active", pinHash: hashPin(MANAGER_PIN) },
    { userId: OWNER, outletId, role: "Owner", status: "active" },
  ]);
}, 60_000);

afterAll(async () => {
  await teardownGarageTestDb(t);
});

async function seededKasirSession() {
  const { and, eq } = await import("drizzle-orm");
  const [row] = await t
    .getDb()
    .select()
    .from(t.schema.cashSessions)
    .where(
      and(eq(t.schema.cashSessions.openedBy, KASIR), eq(t.schema.cashSessions.status, "open")),
    );
  return row;
}

describe("Tutup shift — hak akses & sign-off", () => {
  it("kasir lain tidak boleh menutup shift yang bukan miliknya", async () => {
    const own = await seededKasirSession();
    await expect(
      svc.closeCashSession(own.id, { actualCash: 100_000, denominations: cashCount(100_000), recountDenominations: cashCount(100_000) }, sessionFor(KASIR_LAIN, "Kasir")),
    ).rejects.toBeInstanceOf(svc.CashSessionForbiddenError);
    expect((await sessionRow(own.id)).status).toBe("open");
  });

  it("checkbox sign-off dari kasir tanpa PIN ditolak", async () => {
    const own = await seededKasirSession();
    await expect(
      svc.closeCashSession(
        own.id,
        { actualCash: 100_000, denominations: cashCount(100_000), recountDenominations: cashCount(100_000), managerSignOff: true },
        sessionFor(KASIR, "Kasir"),
      ),
    ).rejects.toBeInstanceOf(svc.CashSessionSignOffRequiredError);
  });

  it("selisih critical tanpa sign-off ditolak, shift tetap open", async () => {
    const own = await seededKasirSession();
    await expect(
      svc.closeCashSession(own.id, { actualCash: 0, denominations: cashCount(0), recountDenominations: cashCount(0) }, sessionFor(KASIR, "Kasir")),
    ).rejects.toBeInstanceOf(svc.CashSessionSignOffRequiredError);
    expect((await sessionRow(own.id)).status).toBe("open");
  });

  it("PIN salah tidak menutup shift", async () => {
    const own = await seededKasirSession();
    await expect(
      svc.closeCashSession(
        own.id,
        { actualCash: 0, denominations: cashCount(0), recountDenominations: cashCount(0), managerPin: "000000" },
        sessionFor(KASIR, "Kasir"),
      ),
    ).rejects.toThrow(/PIN salah/);
    expect((await sessionRow(own.id)).status).toBe("open");
  });

  it("PIN Manajer benar → shift ditutup, sign-off atas nama Manajer, selisih masuk approval", async () => {
    const own = await seededKasirSession();
    const closed: any = await svc.closeCashSession(
      own.id,
      { actualCash: 0, denominations: cashCount(0), recountDenominations: cashCount(0), managerPin: MANAGER_PIN },
      sessionFor(KASIR, "Kasir"),
    );
    expect(closed).toMatchObject({
      status: "closed",
      discrepancy: -100_000,
      discrepancyStatus: "critical",
      closedBy: KASIR,
      managerSignOffBy: MANAJER,
    });

    const { eq } = await import("drizzle-orm");
    const [approval] = await t
      .getDb()
      .select()
      .from(t.schema.approvals)
      .where(eq(t.schema.approvals.id, `APP-CASH-${own.id}`));
    expect(approval?.status).toBe("pending");

    // Smart Notification V2 (F-09): manajemen diberi tahu langsung; kasir/stasiun tidak.
    const notif = await import("@/lib/staff-notifications");
    const forRole = (userId: string, role: Role, workstation: string | null = null) =>
      notif.listStaffNotifications({ userId, outletId, profile: { role, workstation } });
    const managerFeed = await forRole(MANAJER, "Manajer");
    const variance = managerFeed.items.find((n) => n.dedupKey === `cash_variance:${own.id}`);
    expect(variance).toMatchObject({ kind: "cash_variance", severity: "urgent", url: "/os?module=approvals" });
    expect(variance?.body).toMatch(/kurang Rp\s?100\.000/);
    expect((await forRole(KASIR, "Kasir")).items.some((n) => n.kind === "cash_variance")).toBe(false);
    expect((await forRole(KASIR_LAIN, "Kasir", "bar")).items.some((n) => n.kind === "cash_variance")).toBe(false);
  });

  it("menutup shift yang sudah closed ditolak (anti tutup ganda)", async () => {
    const { desc } = await import("drizzle-orm");
    const [last] = await t
      .getDb()
      .select()
      .from(t.schema.cashSessions)
      .orderBy(desc(t.schema.cashSessions.closedAt))
      .limit(1);
    await expect(
      svc.closeCashSession(last.id, { actualCash: 0, denominations: cashCount(0), recountDenominations: cashCount(0) }, sessionFor(KASIR, "Kasir")),
    ).rejects.toBeInstanceOf(svc.CashSessionAlreadyClosedError);
  });

  it("pecahan uang yang dihitung menjadi kas aktual", async () => {
    const other = await openSessionFor(KASIR_LAIN);
    await expect(svc.closeCashSession(other.id, {
      actualCash: 100000, denominations: cashCount(100000), recountDenominations: cashCount(100000),
      qrisCounted: 12000, closingNote: "  ",
    }, sessionFor(KASIR_LAIN, "Kasir"))).rejects.toThrow(/Selisih QRIS/);
    const closed: any = await svc.closeCashSession(
      other.id,
      { actualCash: 999, denominations: { "50000": 1, "20000": 2, "5000": 2 }, recountDenominations: { "50000": 1, "20000": 2, "5000": 2 } },
      sessionFor(KASIR_LAIN, "Kasir"),
    );
    expect(closed).toMatchObject({ status: "closed", actualCash: 100_000, discrepancy: 0 });
  });

  it("Manajer outlet yang sama boleh menutup shift kasir lain", async () => {
    const other = await openSessionFor(KASIR_LAIN);
    const closed: any = await svc.closeCashSession(
      other.id,
      { actualCash: 100_000, denominations: cashCount(100_000), recountDenominations: cashCount(100_000) },
      sessionFor(MANAJER, "Manajer"),
    );
    expect(closed).toMatchObject({ status: "closed", discrepancy: 0, closedBy: MANAJER });
  });
});

describe("Buka shift — guard sesi terbuka", () => {
  // Kuota 2 shift Kasir/hari sudah terpakai test di atas; Manajer tidak kena
  // kuota outlet tapi tetap kena guard 1 sesi terbuka per pengguna.
  it("buka shift memakai modal awal sebagai kas seharusnya; buka kedua ditolak", async () => {
    const opened = await svc.createCashSession({ openingCash: 150_000 }, sessionFor(MANAJER, "Manajer"));
    expect(opened).toMatchObject({ status: "open", openingCash: 150_000, expectedCash: 150_000 });

    await expect(
      svc.createCashSession({ openingCash: 50_000 }, sessionFor(MANAJER, "Manajer")),
    ).rejects.toBeInstanceOf(svc.CashSessionAlreadyOpenError);
  });

  it("database menolak sesi open kedua untuk pengguna yang sama", async () => {
    // MANAJER sudah punya sesi open dari test sebelumnya.
    await expect(openSessionFor(MANAJER)).rejects.toThrow();
  });
});

describe("Kas keluar — atomik dan tidak di-clamp", () => {
  it("pengeluaran tunai melebihi kas membuat expectedCash minus (selisih tetap terlihat)", async () => {
    const { and, eq } = await import("drizzle-orm");
    const d = t.getDb();
    const [own] = await d
      .select()
      .from(t.schema.cashSessions)
      .where(
        and(eq(t.schema.cashSessions.openedBy, MANAJER), eq(t.schema.cashSessions.status, "open")),
      );
    await d
      .update(t.schema.cashSessions)
      .set({ expectedCash: 10_000 })
      .where(eq(t.schema.cashSessions.id, own.id));

    await svc.createExpense(
      { category: "Operasional", description: "Beli es batu", amount: 30_000, paymentMethod: "cash" },
      sessionFor(MANAJER, "Manajer"),
    );
    expect((await sessionRow(own.id)).expectedCash).toBe(-20_000);
  });
});

describe("Kas keluar — laci yang benar & wajib shift untuk refund tunai", () => {
  it("biaya tunai tanpa shift sendiri TIDAK memotong laci Kasir: wajib pilih sumber dana (buku kas)", async () => {
    const { and, eq } = await import("drizzle-orm");
    const d = t.getDb();
    const kasirSession = await openSessionFor(KASIR_LAIN, 200_000);
    const [managerSession] = await d
      .select()
      .from(t.schema.cashSessions)
      .where(
        and(eq(t.schema.cashSessions.openedBy, MANAJER), eq(t.schema.cashSessions.status, "open")),
      );

    await expect(
      svc.createExpense(
        { category: "Operasional", description: "Beli gas", amount: 25_000, paymentMethod: "cash" },
        sessionFor(OWNER, "Owner"),
      ),
    ).rejects.toBeInstanceOf(svc.ExpenseCashSourceError);
    await svc.createExpense(
      { category: "Operasional", description: "Beli gas", amount: 25_000, paymentMethod: "cash", cashSource: "bank_jago" },
      sessionFor(OWNER, "Owner"),
    );
    expect((await sessionRow(kasirSession.id)).expectedCash).toBe(200_000);
    expect((await sessionRow(managerSession.id)).expectedCash).toBe(managerSession.expectedCash);
  });

  it("void order tunai ditolak bila tidak ada shift terbuka", async () => {
    const { eq } = await import("drizzle-orm");
    const d = t.getDb();
    const order: any = await svc.createOrder(
      {
        orderType: "takeaway",
        paymentMethod: "Cash",
        cashReceived: 50_000,
        items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
      },
      sessionFor(KASIR_LAIN, "Kasir"),
    );
    await d
      .update(t.schema.cashSessions)
      .set({ status: "closed", closedAt: new Date() })
      .where(eq(t.schema.cashSessions.status, "open"));

    await expect(
      svc.voidOrder(order.orderNo, "Salah input pesanan", sessionFor(MANAJER, "Manajer")),
    ).rejects.toBeInstanceOf(svc.CashSessionRequiredForCashOutError);

    const [row] = await d.select().from(t.schema.orders).where(eq(t.schema.orders.orderNo, order.orderNo));
    expect(row.status).not.toBe("voided");
  });
});
