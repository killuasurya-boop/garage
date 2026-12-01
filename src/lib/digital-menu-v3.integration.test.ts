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
// Menu digital V3 — F1 anti order palsu (Owner 30 Nov 2026, docs/digital-menu-v3/AUDIT-2026-11-30.md):
// tanpa tunai, tidak lunas terverifikasi = tidak ke Bar/Dapur, anti-dobel durable + sidik isi, harga dari server,
// order lama/staf tidak berubah.
// =============================================================================

/* eslint-disable @typescript-eslint/no-explicit-any */
let t: GarageTestDb;
let svc: any;
let outletId = "";
const USER = "user-itest-dm-v3";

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

async function ticketsFor(orderId: string) {
  const { eq } = await import("drizzle-orm");
  return t.getDb().select().from(t.schema.kitchenTickets).where(eq(t.schema.kitchenTickets.orderId, orderId));
}

async function orderRow(orderId: string) {
  const { eq } = await import("drizzle-orm");
  const [row] = await t.getDb().select().from(t.schema.orders).where(eq(t.schema.orders.id, orderId));
  return row;
}

let tableNo = 10;
/** Kasir membuka meja (F2) lalu tamu masuk dengan kodenya → token sesi meja. */
async function accessToken(table: string) {
  const opened = await svc.openTableAccessSession(table, { floor: 1 }, as("Kasir"));
  const joined = await svc.joinTableAccess({ tableNumber: table, code: opened.code, outletId });
  return joined.token as string;
}

async function digitalOrder(extra: Record<string, unknown> = {}) {
  tableNo += 1;
  const table = String(tableNo).padStart(2, "0");
  return svc.createCustomerOrder({
    orderType: "dine-in",
    tableLabel: `Meja ${table}`,
    tableAccessToken: await accessToken(table),
    outletId,
    customerMode: "guest",
    guestName: "Tamu V3",
    source: "qr_table",
    paymentMethod: "QRIS",
    digitalMenu: true,
    items: [{ itemId: "itm-coffee", variantId: "reg", qty: 2 }],
    ...extra,
  });
}

beforeAll(async () => {
  t = await setupGarageTestDb();
  outletId = (await seedGarageBasics(t, { userId: USER })).outletId;
  svc = await import("@/lib/garage-service");
}, 60_000);

afterAll(async () => {
  await teardownGarageTestDb(t);
});

describe("Menu digital V3 — tanpa tunai", () => {
  it("order menu digital dengan Cash ditolak", async () => {
    await expect(digitalOrder({ paymentMethod: "Cash" })).rejects.toMatchObject({ code: "DIGITAL_MENU_PAYMENT_METHOD" });
  });
});

describe("Menu digital V3 — tidak lunas = tidak diproduksi", () => {
  it("dine-in QRIS: menunggu bayar, tanpa tiket; terima/open bill ditolak; Final Bayar → tiket Bar/Dapur", async () => {
    const created = await digitalOrder();
    expect(created.order.status).toBe("awaiting_payment");
    expect(await ticketsFor(created.order.id)).toHaveLength(0);

    await expect(svc.updateCustomerOrderStatus(created.order.id, { action: "accept" }, as("Kasir"))).rejects.toMatchObject({
      code: "DIGITAL_MENU_PAYMENT_REQUIRED",
    });
    await expect(
      svc.updateCustomerOrderStatus(created.order.id, { action: "accept" }, as("Kasir"), { openBill: true }),
    ).rejects.toMatchObject({ code: "DIGITAL_MENU_PAYMENT_REQUIRED" });
    expect(await ticketsFor(created.order.id)).toHaveLength(0);
    expect((await orderRow(created.order.id)).status).toBe("awaiting_payment");

    await svc.updateCustomerOrderStatus(
      created.order.id,
      { action: "paid", paymentMethod: "QRIS", paymentReference: "BNI-V3-0001" },
      as("Kasir"),
    );
    expect((await orderRow(created.order.id)).status).toBe("paid");
    expect((await ticketsFor(created.order.id)).length).toBeGreaterThan(0);
  });

  it("pisah bill order belum lunas: bill pecahan tetap tidak bisa diterima ke Bar/Dapur", async () => {
    const { eq } = await import("drizzle-orm");
    const created = await digitalOrder({ items: [{ itemId: "itm-coffee", variantId: "reg", qty: 2 }] });
    const [line] = await t.getDb().select().from(t.schema.orderItems).where(eq(t.schema.orderItems.orderId, created.order.id));
    const split = await svc.splitCustomerOrder(created.order.id, { items: [{ orderItemId: line.id, qty: 1 }] }, as("Kasir"));
    await expect(svc.updateCustomerOrderStatus(split.child.id, { action: "accept" }, as("Kasir"))).rejects.toMatchObject({
      code: "DIGITAL_MENU_PAYMENT_REQUIRED",
    });
    expect(await ticketsFor(split.child.id)).toHaveLength(0);
  });

  it("tolak tetap boleh dan tidak membuat tiket", async () => {
    const created = await digitalOrder({ paymentMethod: "Bank Transfer" });
    await svc.updateCustomerOrderStatus(created.order.id, { action: "reject", reason: "Transfer tidak ditemukan di BNI" }, as("Kasir"));
    expect((await orderRow(created.order.id)).status).toBe("rejected");
    expect(await ticketsFor(created.order.id)).toHaveLength(0);
  });

  it("order lama/staf tanpa penanda tetap: terima dine-in tunai langsung ke Bar/Dapur", async () => {
    tableNo += 1;
    const created = await svc.createCustomerOrder({
      orderType: "dine-in",
      tableLabel: `Meja ${String(tableNo).padStart(2, "0")}`,
      outletId,
      customerMode: "guest",
      guestName: "Tamu lama",
      source: "qr_table",
      paymentMethod: "Cash",
      items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
    });
    await svc.updateCustomerOrderStatus(created.order.id, { action: "accept" }, as("Kasir"));
    expect((await ticketsFor(created.order.id)).length).toBeGreaterThan(0);
  });
});

describe("Menu digital V3 — anti-dobel & harga server", () => {
  it("kunci sama + isi sama = order yang sama; isi beda = IDEMPOTENCY_MISMATCH", async () => {
    tableNo += 1;
    const table = String(tableNo).padStart(2, "0");
    const base = {
      orderType: "dine-in",
      tableLabel: `Meja ${table}`,
      tableAccessToken: await accessToken(table),
      outletId,
      customerMode: "guest",
      guestName: "Tamu dobel",
      source: "qr_table",
      paymentMethod: "QRIS",
      digitalMenu: true,
      clientRequestKey: "g:-:checkout-key-0001",
      items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
    };
    const first = await svc.createCustomerOrder(base);
    const again = await svc.createCustomerOrder(base);
    expect(again.order.id).toBe(first.order.id);
    await expect(
      svc.createCustomerOrder({ ...base, items: [{ itemId: "itm-coffee", variantId: "reg", qty: 3 }] }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_MISMATCH" });
  });

  it("total dihitung dari harga database, bukan dari klien", async () => {
    const { and, eq } = await import("drizzle-orm");
    const [variant] = await t
      .getDb()
      .select()
      .from(t.schema.menuVariants)
      .where(and(eq(t.schema.menuVariants.itemId, "itm-coffee"), eq(t.schema.menuVariants.variantId, "reg")));
    const created = await digitalOrder({ price: 1, total: 1, items: [{ itemId: "itm-coffee", variantId: "reg", qty: 2, price: 1 }] });
    const row = await orderRow(created.order.id);
    expect(row.subtotal).toBe(variant.price * 2);
  });
});
