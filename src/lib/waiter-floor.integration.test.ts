import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { GarageSession } from "@/lib/server-auth";
import type { Role } from "@/lib/garage-data";
import { seedGarageBasics, setupGarageTestDb, teardownGarageTestDb, type GarageTestDb } from "@/lib/test-helpers/garage-test-db";

// Lantai di titik antar: konfigurasi dining_tables.floor menang atas bawaan (Meja 05 dipindah ke Lt 2).
/* eslint-disable @typescript-eslint/no-explicit-any */
let t: GarageTestDb;
let svc: any;
let prod: any;
let outletId = "";
const KASIR = "user-itest-floor-kasir";
const BAR = "user-itest-floor-bar";

function makeSession(userId: string, name: string, role: Role, workstation: string | null = null): GarageSession {
  return {
    user: { id: userId, name },
    profile: {
      id: `sp-${userId}`,
      role,
      shiftLabel: "Pagi",
      deviceLabel: "FL-1",
      passwordResetRequired: false,
      workstation,
      outlet: { id: outletId, code: "TST", name: "Outlet Test", timezone: "Asia/Jakarta" },
    },
  } as unknown as GarageSession;
}

beforeAll(async () => {
  t = await setupGarageTestDb();
  outletId = (await seedGarageBasics(t, { userId: KASIR })).outletId;
  const db = t.getDb();
  await db.insert(t.schema.user).values([{ id: BAR, name: "Barista", email: `${BAR}@garage.id` }]);
  await db.insert(t.schema.staffProfiles).values([{ userId: BAR, outletId, role: "Kasir", workstation: "bar" }]);
  await db.insert(t.schema.diningTables).values([
    { outletId, tableNumber: "05", floor: 2, active: true },
    { outletId, tableNumber: "07", floor: null, active: true },
    { outletId, tableNumber: "27", floor: null, active: true },
  ]);
  svc = await import("@/lib/garage-service");
  prod = await import("@/lib/garage-production");
}, 60_000);

afterAll(async () => {
  await teardownGarageTestDb(t);
});

describe("lantai di titik antar", () => {
  it("outletFloorMap memakai konfigurasi, lalu bawaan", async () => {
    const map = await svc.outletFloorMap(outletId);
    expect(map.get("05")).toBe(2);
    expect(map.get("07")).toBe(1);
    expect(map.get("27")).toBe(2);
  });

  it("papan produksi & notifikasi siap diantar memakai lantai konfigurasi", async () => {
    const created = await svc.createCustomerOrder({
      orderType: "dine-in",
      tableLabel: "Meja 05",
      customerMode: "guest",
      guestName: "Budi",
      paymentMethod: "Cash",
      items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
    });
    const kasir = makeSession(KASIR, "Kasir Test", "Kasir");
    const bar = makeSession(BAR, "Barista", "Kasir", "bar");
    await svc.updateCustomerOrderStatus(created.order.id, { action: "accept" }, kasir);

    const board = await prod.getProductionBoard(bar);
    const ticket = board.tickets.find((row: any) => row.orderId === created.order.id && row.station === "Bar");
    expect(ticket.floor).toBe(2);

    await prod.productionTicketAction(ticket.ticketNo, "start", bar);
    await prod.productionReadyAndCall(ticket.ticketNo, bar, { qcConfirmed: true });
    const { eq } = await import("drizzle-orm");
    const notes = await t
      .getDb()
      .select()
      .from(t.schema.staffNotifications)
      .where(eq(t.schema.staffNotifications.kind, "ready_to_deliver"));
    expect(notes.at(-1)?.title).toBe("LT 2 · Meja 05 · Bar siap diantar");
    expect(notes.at(-1)?.body).toContain("Budi");
  });
});
