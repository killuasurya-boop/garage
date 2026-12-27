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
  // Meja 01–25 = Lantai Bawah (1), 26–50 = Lantai Atas (2).
  const opened = await svc.openTableAccessSession(table, { floor: Number(table) > 25 ? 2 : 1 }, as("Kasir"));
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
      { action: "paid", paymentMethod: "QRIS", paymentReference: "BNI-V3-0001", bniChecked: true },
      as("Kasir"),
    );
    expect((await orderRow(created.order.id)).status).toBe("paid");
    const tickets = await ticketsFor(created.order.id);
    expect(tickets.length).toBeGreaterThan(0);
    const queue = await svc.getDisplayCustomerQueue();
    for (const ticket of tickets) expect(queue).toContainEqual(expect.objectContaining({ ticketNo: ticket.ticketNo }));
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

describe("Menu digital V3 F3 — verifikasi pembayaran BNI", () => {
  it("Final Bayar tanpa referensi kasir / tanpa centang BNI ditolak (referensi pelanggan tidak dihitung), tanpa tiket", async () => {
    const created = await digitalOrder({ paymentReference: "REF-DARI-PELANGGAN-1" });
    await expect(
      svc.updateCustomerOrderStatus(created.order.id, { action: "paid", paymentMethod: "QRIS" }, as("Kasir")),
    ).rejects.toMatchObject({ code: "DIGITAL_MENU_REFERENCE_REQUIRED" });
    await expect(
      svc.updateCustomerOrderStatus(created.order.id, { action: "paid", paymentMethod: "QRIS", paymentReference: "BN-12" }, as("Kasir")),
    ).rejects.toMatchObject({ code: "DIGITAL_MENU_REFERENCE_REQUIRED" });
    await expect(
      svc.updateCustomerOrderStatus(created.order.id, { action: "paid", paymentMethod: "QRIS", paymentReference: "BNI-V3-1001" }, as("Kasir")),
    ).rejects.toMatchObject({ code: "DIGITAL_MENU_BNI_CHECK_REQUIRED" });
    // Fase 1.3: tunai ditolak server untuk order menu digital (bukan hanya disembunyikan UI).
    await expect(
      svc.updateCustomerOrderStatus(created.order.id, { action: "paid", paymentMethod: "Cash", cashReceived: 999_999 }, as("Kasir")),
    ).rejects.toMatchObject({ code: "DIGITAL_MENU_PAYMENT_METHOD" });
    expect(await ticketsFor(created.order.id)).toHaveLength(0);
    expect((await orderRow(created.order.id)).status).toBe("awaiting_payment");
  });

  it("verifikasi lengkap → lunas + data verifikasi tersimpan + kunci referensi; referensi sama ditolak di order lain", async () => {
    const { eq } = await import("drizzle-orm");
    const first = await digitalOrder({ paymentMethod: "Bank Transfer" });
    await svc.updateCustomerOrderStatus(
      first.order.id,
      { action: "paid", paymentMethod: "Bank Transfer", paymentReference: "bni trf 778899", bniChecked: true, verificationNote: "cocok 10:02" },
      as("Kasir"),
    );
    const [payment] = await t.getDb().select().from(t.schema.payments).where(eq(t.schema.payments.orderId, first.order.id));
    expect(payment.status).toBe("captured");
    expect(payment.referenceKey).toBe("BNITRF778899");
    expect(payment.metadata).toMatchObject({ bniChecked: true, verifiedByName: "Kasir Test", verificationNote: "cocok 10:02" });
    expect((await ticketsFor(first.order.id)).length).toBeGreaterThan(0);

    const second = await digitalOrder({ paymentMethod: "Bank Transfer" });
    await expect(
      svc.updateCustomerOrderStatus(
        second.order.id,
        { action: "paid", paymentMethod: "Bank Transfer", paymentReference: "BNI-TRF-778899", bniChecked: true },
        as("Kasir"),
      ),
    ).rejects.toMatchObject({ code: "REFERENCE_DUPLICATE_IN_ORDER" });
    expect(await ticketsFor(second.order.id)).toHaveLength(0);
  });

  it("index unik DB menolak referensi yang sama walau guard aplikasi terlewati", async () => {
    const { eq } = await import("drizzle-orm");
    const a = await digitalOrder();
    await svc.updateCustomerOrderStatus(
      a.order.id,
      { action: "paid", paymentMethod: "QRIS", paymentReference: "QRIS-DB-5566", bniChecked: true },
      as("Kasir"),
    );
    const b = await digitalOrder();
    const [paymentB] = await t.getDb().select().from(t.schema.payments).where(eq(t.schema.payments.orderId, b.order.id));
    await expect(
      t.getDb().update(t.schema.payments).set({ status: "captured", referenceKey: "QRISDB5566" }).where(eq(t.schema.payments.id, paymentB.id)),
    ).rejects.toBeTruthy();
  });

  it("Konfirmasi lunas Owner/Manajer (admin) memakai aturan yang sama: tanpa referensi ditolak, lengkap → lunas", async () => {
    const created = await digitalOrder();
    await expect(
      svc.confirmOrderPayment(created.order.id, { paymentMethod: "QRIS", reason: "cek mutasi" }, as("Owner")),
    ).rejects.toMatchObject({ code: "DIGITAL_MENU_REFERENCE_REQUIRED" });
    await svc.confirmOrderPayment(
      created.order.id,
      { paymentMethod: "QRIS", reason: "cek mutasi", paymentReference: "OWNER-QRIS-4411", bniChecked: true },
      as("Owner"),
    );
    expect((await orderRow(created.order.id)).status).toBe("paid");
    expect((await ticketsFor(created.order.id)).length).toBeGreaterThan(0);
  });

  it("DANA (E-Wallet, Owner 1 Des 2026): menunggu bayar tanpa tiket; lunas setelah referensi + centang", async () => {
    const { eq } = await import("drizzle-orm");
    const created = await digitalOrder({ paymentMethod: "E-Wallet", paymentProvider: "DANA 081396186251" });
    expect(created.order.status).toBe("awaiting_payment");
    expect(created.order.paymentMethod).toBe("E-Wallet");
    expect(await ticketsFor(created.order.id)).toHaveLength(0);
    await expect(
      svc.updateCustomerOrderStatus(created.order.id, { action: "paid", paymentMethod: "E-Wallet" }, as("Kasir")),
    ).rejects.toMatchObject({ code: "DIGITAL_MENU_REFERENCE_REQUIRED" });
    await svc.updateCustomerOrderStatus(
      created.order.id,
      { action: "paid", paymentMethod: "E-Wallet", paymentReference: "DANA-778811", bniChecked: true },
      as("Kasir"),
    );
    const [payment] = await t.getDb().select().from(t.schema.payments).where(eq(t.schema.payments.orderId, created.order.id));
    expect(payment).toMatchObject({ status: "captured", method: "E-Wallet" });
    expect((await ticketsFor(created.order.id)).length).toBeGreaterThan(0);
  });

  it("tanpa kode meja (bawaan): dine-in menu digital diterima dengan meja yang dipilih tamu", async () => {
    const created = await svc.createCustomerOrder({
      orderType: "dine-in",
      tableLabel: "Meja 44",
      outletId,
      customerMode: "guest",
      guestName: "Tamu Tanpa Kode",
      source: "qr_table",
      paymentMethod: "Bank Transfer",
      digitalMenu: true,
      items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
    });
    expect(created.order).toMatchObject({ status: "awaiting_payment", tableLabel: "Meja 44" });
  });

  it("order non-menu-digital tidak butuh centang BNI (alur lama tetap)", async () => {
    tableNo += 1;
    const created = await svc.createCustomerOrder({
      orderType: "takeaway",
      outletId,
      customerMode: "guest",
      guestName: "Bayar nanti",
      source: "qr_takeaway",
      staffOrder: true,
      paymentMethod: "Cash",
      items: [{ itemId: "itm-coffee", variantId: "reg", qty: 1 }],
    });
    await expect(
      svc.updateCustomerOrderStatus(created.order.id, { action: "paid", paymentMethod: "QRIS", paymentReference: "LAMA-QRIS-9001" }, as("Kasir")),
    ).resolves.toBeTruthy();
  });

  it("Pesankan waiter: kirim ulang dengan kunci sama → order yang sama (tanpa tiket kedua); isi beda → 409", async () => {
    const base = {
      orderType: "dine-in" as const,
      tableLabel: "Meja 09",
      outletId,
      customerMode: "guest" as const,
      guestName: "Meja 09 · Andi",
      source: "qr_table" as const,
      staffOrder: true,
      paymentMethod: "Cash" as const,
      clientRequestKey: "waiter:user-w:waiter-retry-0001",
      items: [{ itemId: "itm-coffee", variantId: "reg", qty: 2 }],
    };
    const first = await svc.createCustomerOrder(base);
    const retry = await svc.createCustomerOrder(base);
    expect(retry.order.id).toBe(first.order.id);
    await expect(svc.createCustomerOrder({ ...base, items: [{ itemId: "itm-coffee", variantId: "reg", qty: 3 }] })).rejects.toMatchObject({
      code: "IDEMPOTENCY_MISMATCH",
    });
    const { eq } = await import("drizzle-orm");
    const rows = await t.getDb().select().from(t.schema.orders).where(eq(t.schema.orders.clientRequestKey, "open-bill:waiter:user-w:waiter-retry-0001"));
    expect(rows).toHaveLength(1);
  });

  it("kedaluwarsa: menu digital dine-in tanpa bukti lewat batas → ditolak; yang sudah kirim bukti tetap", async () => {
    const { eq } = await import("drizzle-orm");
    const { sweepUnpaidOrders } = await import("@/lib/garage-courier");
    const noProof = await digitalOrder();
    const withProof = await digitalOrder();
    await t.getDb()
      .update(t.schema.orders)
      .set({ paymentProofUrl: "/api/orders/x/payment-proof/a.jpg", paymentProofAt: new Date() })
      .where(eq(t.schema.orders.id, withProof.order.id));
    const later = new Date(Date.now() + 2 * 60 * 60_000);
    const rejected = await sweepUnpaidOrders(later);
    expect(rejected).toContain(noProof.order.orderNo);
    expect(rejected).not.toContain(withProof.order.orderNo);
    expect((await orderRow(noProof.order.id)).status).toBe("rejected");
    expect((await orderRow(withProof.order.id)).status).toBe("awaiting_payment");
  });

  it("tombol Kirim bukti ke WhatsApp: tercatat tanpa file, tidak ditolak otomatis, tetap belum lunas & tanpa tiket", async () => {
    const { eq } = await import("drizzle-orm");
    const { sweepUnpaidOrders } = await import("@/lib/garage-courier");
    const { markPaymentProofViaWhatsapp } = await import("@/lib/payment-proof");
    const created = await digitalOrder();
    const [row] = await t.getDb().select({ token: t.schema.orders.invoiceTrackingToken }).from(t.schema.orders).where(eq(t.schema.orders.id, created.order.id));
    const first = await markPaymentProofViaWhatsapp(row.token!);
    expect(first.sentAt).toBeTruthy();
    // Ditekan lagi: waktu bukti pertama tidak berubah.
    expect((await markPaymentProofViaWhatsapp(row.token!)).sentAt).toBe(first.sentAt);
    // Keputusan Owner (1 Des 2026): pesanan dengan bukti WA tidak pernah hilang otomatis — hanya kasir yang menolak.
    expect(await sweepUnpaidOrders(new Date(Date.now() + 3 * 60 * 60_000))).not.toContain(created.order.orderNo);
    const after = await orderRow(created.order.id);
    expect(after).toMatchObject({ status: "awaiting_payment", paymentProofUrl: null });
    expect(after.paymentProofAt).toBeTruthy();
    expect(await ticketsFor(created.order.id)).toHaveLength(0);
    await expect(markPaymentProofViaWhatsapp("token-tidak-ada-123")).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    // Lewat batas bayar: tetap ada + kasir/Owner diingatkan sekali (bukan ditolak).
    await sweepUnpaidOrders(new Date(Date.now() + 5 * 60 * 60_000));
    expect((await orderRow(created.order.id)).status).toBe("awaiting_payment");
    const notes = await t.getDb()
      .select()
      .from(t.schema.staffNotifications)
      .where(eq(t.schema.staffNotifications.dedupKey, `digital_proof_waiting:${created.order.id}`));
    expect(notes).toEqual([expect.objectContaining({ audience: "cashier", kind: "digital_proof_waiting" })]);
  });
});

describe("Menu digital V3 F4 — status publik untuk tahapan pelanggan", () => {
  it("digitalMenu, proofUploaded, closedReason expired vs rejected", async () => {
    const { eq } = await import("drizzle-orm");
    const { sweepUnpaidOrders } = await import("@/lib/garage-courier");
    const created = await digitalOrder();
    let status = await svc.getPublicCustomerOrderStatus(created.order.id);
    expect(status).toMatchObject({ digitalMenu: true, proofUploaded: false, closedReason: null });

    await t.getDb().update(t.schema.orders).set({ paymentProofAt: new Date() }).where(eq(t.schema.orders.id, created.order.id));
    status = await svc.getPublicCustomerOrderStatus(created.order.id);
    expect(status.proofUploaded).toBe(true);

    const expiring = await digitalOrder();
    await sweepUnpaidOrders(new Date(Date.now() + 2 * 60 * 60_000));
    expect((await svc.getPublicCustomerOrderStatus(expiring.order.id)).closedReason).toBe("expired");

    const rejected = await digitalOrder();
    await svc.updateCustomerOrderStatus(rejected.order.id, { action: "reject", reason: "Pembayaran tidak ditemukan di BNI" }, as("Kasir"));
    expect((await svc.getPublicCustomerOrderStatus(rejected.order.id)).closedReason).toBe("rejected");
  });
});

describe("Menu digital V3 F5 — uji penerimaan #13", () => {
  it("order menu digital yang belum lunas tidak masuk metrik pendapatan; setelah verifikasi BNI masuk", async () => {
    const paidCount = async () => {
      const dash = await svc.getDashboardData();
      const revenue = dash.headlineMetrics.find((metric: any) => metric.id === "revenue");
      return Number(String(revenue.delta).match(/\d+/)?.[0] ?? 0);
    };
    const before = await paidCount();
    const created = await digitalOrder();
    expect(await paidCount()).toBe(before);
    await svc.updateCustomerOrderStatus(
      created.order.id,
      { action: "paid", paymentMethod: "QRIS", paymentReference: "F5-REVENUE-0013", bniChecked: true },
      as("Kasir"),
    );
    expect(await paidCount()).toBe(before + 1);
  });
});
