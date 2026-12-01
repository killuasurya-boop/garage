import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Role } from "@/lib/garage-data";
import type { GarageSession } from "@/lib/server-auth";
import {
  seedGarageBasics,
  setupGarageTestDb,
  teardownGarageTestDb,
  type GarageTestDb,
} from "@/lib/test-helpers/garage-test-db";

// =============================================================================
// Menu digital V3 F2 — sesi meja (Owner 1 Des 2026, docs/digital-menu-v3/AUDIT-2026-11-30.md):
// kasir membuka meja (lantai → meja → kode 6 digit), tamu masuk dengan nomor meja + kode, satu sesi aktif per meja,
// reset/kosongkan/pindah meja mematikan token lama, order dine-in menu digital wajib token sah.
// =============================================================================

/* eslint-disable @typescript-eslint/no-explicit-any */
let t: GarageTestDb;
let svc: any;
let outletId = "";
const USER = "user-itest-table-access";

const as = (role: Role) =>
  ({
    user: { id: USER, name: `${role} Test`, email: `${USER}@garage.id` },
    profile: {
      id: `sp-${USER}`,
      role,
      shiftLabel: "Pagi",
      deviceLabel: "Kasir-1",
      passwordResetRequired: false,
      workstation: null,
      outlet: { id: outletId, code: "TST", name: "Outlet Test", timezone: "Asia/Jakarta" },
    },
  }) as unknown as GarageSession;

function order(table: string, token: string | null, extra: Record<string, unknown> = {}) {
  return svc.createCustomerOrder({
    orderType: "dine-in",
    tableLabel: `Meja ${table}`,
    outletId,
    customerMode: "guest",
    guestName: "Tamu Meja",
    source: "qr_table",
    paymentMethod: "QRIS",
    digitalMenu: true,
    tableAccessToken: token,
    items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
    ...extra,
  });
}

async function setSetting(key: string, value: unknown) {
  const { and, eq } = await import("drizzle-orm");
  const d = t.getDb();
  await d.delete(t.schema.appSettings).where(and(eq(t.schema.appSettings.outletId, outletId), eq(t.schema.appSettings.key, key)));
  await d.insert(t.schema.appSettings).values({ outletId, key, valueJson: value });
}

beforeAll(async () => {
  t = await setupGarageTestDb();
  outletId = (await seedGarageBasics(t, { userId: USER })).outletId;
  svc = await import("@/lib/garage-service");
  // Default mati sejak Owner 1 Des 2026 (tanpa kode meja); fitur tetap diuji dengan setting dinyalakan.
  await setSetting("tableAccessRequired", true);
}, 60_000);

afterAll(async () => {
  await teardownGarageTestDb(t);
});

describe("Sesi meja — buka & masuk", () => {
  it("kasir membuka meja di lantai yang benar → kode 6 digit; tamu masuk dengan kode benar, salah ditolak", async () => {
    const opened = await svc.openTableAccessSession("05", { floor: 1 }, as("Kasir"));
    expect(opened.code).toMatch(/^\d{6}$/);
    expect(opened.tableLabel).toBe("Meja 05");

    const joined = await svc.joinTableAccess({ tableNumber: "05", code: opened.code, outletId });
    expect(joined.token).toBeTruthy();
    expect(joined).not.toHaveProperty("code");
    expect(await svc.readTableAccess(joined.token)).toMatchObject({ tableNumber: "05", floor: 1 });

    const wrong = opened.code === "000000" ? "111111" : "000000";
    await expect(svc.joinTableAccess({ tableNumber: "05", code: wrong, outletId })).rejects.toMatchObject({
      code: "TABLE_ACCESS_INVALID",
    });
  });

  it("lantai salah ditolak; meja belum dibuka ditolak saat tamu masuk", async () => {
    await expect(svc.openTableAccessSession("06", { floor: 2 }, as("Kasir"))).rejects.toMatchObject({
      code: "TABLE_FLOOR_MISMATCH",
    });
    await expect(svc.joinTableAccess({ tableNumber: "07", code: "123456", outletId })).rejects.toMatchObject({
      code: "TABLE_NOT_OPENED",
    });
  });

  it("satu sesi aktif per meja: meja yang sudah dibuka tidak bisa dibuka lagi", async () => {
    await svc.openTableAccessSession("30", { floor: 2 }, as("Kasir"));
    await expect(svc.openTableAccessSession("30", { floor: 2 }, as("Kasir"))).rejects.toMatchObject({ code: "TABLE_IN_USE" });
  });
});

describe("Sesi meja — order menu digital", () => {
  it("tanpa token / token meja lain ditolak; token benar diterima (tetap menunggu bayar)", async () => {
    const a = await svc.openTableAccessSession("08", { floor: 1 }, as("Kasir"));
    const b = await svc.openTableAccessSession("09", { floor: 1 }, as("Kasir"));
    const tokenA = (await svc.joinTableAccess({ tableNumber: "08", code: a.code, outletId })).token;
    const tokenB = (await svc.joinTableAccess({ tableNumber: "09", code: b.code, outletId })).token;

    await expect(order("08", null)).rejects.toMatchObject({ code: "TABLE_ACCESS_REQUIRED" });
    await expect(order("08", tokenB)).rejects.toMatchObject({ code: "TABLE_ACCESS_REQUIRED" });
    await expect(order("08", "palsu.token")).rejects.toMatchObject({ code: "TABLE_ACCESS_REQUIRED" });

    const created = await order("08", tokenA);
    expect(created.order.status).toBe("awaiting_payment");
    // Teman semeja: kode sama → token sendiri → boleh menambah pesanan ke meja yang sama.
    const friend = (await svc.joinTableAccess({ tableNumber: "08", code: a.code, outletId })).token;
    await expect(order("08", friend)).resolves.toBeTruthy();
  });

  it("reset kode mematikan token lama; kosongkan meja mematikan token & kode", async () => {
    const opened = await svc.openTableAccessSession("10", { floor: 1 }, as("Kasir"));
    const oldToken = (await svc.joinTableAccess({ tableNumber: "10", code: opened.code, outletId })).token;

    const reset = await svc.resetTableAccessCode("10", { reason: "kode bocor" }, as("Kasir"));
    await expect(order("10", oldToken)).rejects.toMatchObject({ code: "TABLE_ACCESS_REQUIRED" });
    const newToken = (await svc.joinTableAccess({ tableNumber: "10", code: reset.code, outletId })).token;
    await expect(order("10", newToken)).resolves.toBeTruthy();

    // Kosongkan (bill dibatalkan dulu supaya meja boleh dikosongkan oleh service).
    await svc.updateTableStatus("10", { status: "empty" }, as("Kasir"));
    expect(await svc.readTableAccess(newToken)).toBeNull();
    await expect(svc.joinTableAccess({ tableNumber: "10", code: reset.code, outletId })).rejects.toMatchObject({
      code: "TABLE_NOT_OPENED",
    });
  });

  it("peta meja staf memuat kode; peta publik tidak", async () => {
    const opened = await svc.openTableAccessSession("11", { floor: 1 }, as("Kasir"));
    const staff = (await svc.getTableLiveData({ outletId })).find((row: any) => row.tableNumber === "11");
    expect(staff.access).toMatchObject({ code: opened.code, floor: 1 });
    expect(staff.status).toBe("seated");
    const publicRow = (await svc.getPublicTableLiveData(outletId)).find((row: any) => row.tableNumber === "11");
    expect(JSON.stringify(publicRow)).not.toContain(opened.code);
    expect(publicRow.customerStatus).toBe("occupied");
  });

  it("setting dimatikan (cadangan darurat) → alur lama tanpa token tetap jalan; order staf tidak butuh token", async () => {
    await setSetting("tableAccessRequired", false);
    await expect(order("12", null)).resolves.toBeTruthy();
    await setSetting("tableAccessRequired", true);
    await expect(
      svc.createCustomerOrder({
        orderType: "dine-in",
        tableLabel: "Meja 13",
        outletId,
        customerMode: "guest",
        guestName: "Waiter",
        source: "qr_table",
        staffOrder: true,
        paymentMethod: "Cash",
        items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
      }),
    ).resolves.toBeTruthy();
  });

  it("meja yang masih punya tagihan berjalan tidak bisa dibuka (dicek di bawah kunci baris)", async () => {
    // Meja 13 terisi pesanan waiter dari tes sebelumnya (tagihan hidup, belum ada sesi akses).
    await expect(svc.openTableAccessSession("13", { floor: 1 }, as("Kasir"))).rejects.toMatchObject({
      code: "TABLE_IN_USE",
    });
  });
});
