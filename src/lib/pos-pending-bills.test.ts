import { describe, expect, it } from "vitest";

import type { CustomerOrder } from "@/lib/garage-api-types";
import { ageOf, classifyPendingBill, formatAge, initialFinalizeMethod, methodLabelOf, needsBniCheck, newlyOverdueIds, pendingBillsView, proofStatusLabel } from "@/lib/pos-pending-bills";

const NOW = Date.parse("2026-11-05T12:00:00Z"); // 19:00 WIB

function order(over: Partial<CustomerOrder> = {}): CustomerOrder {
  return {
    id: over.id ?? "o1",
    orderNo: "QR-0001",
    tableLabel: "Meja 07",
    channel: "QR",
    status: "accepted",
    orderSource: "qr_table",
    customerMode: "guest",
    customerName: "Budi",
    customerPhone: "0812",
    customerNote: null,
    campaign: null,
    whatsappInvoiceStatus: "not_sent",
    whatsappInvoiceUrl: null,
    invoicePdfUrl: null,
    invoiceWebUrl: null,
    invoicePdfGeneratedAt: null,
    subtotal: 50_000,
    service: 0,
    tax: 0,
    discount: 0,
    total: 50_000,
    createdAt: new Date(NOW - 10 * 60_000).toISOString(),
    acceptedAt: null,
    rejectedAt: null,
    rejectionReason: null,
    paymentMethod: "Cash",
    paymentProvider: null,
    paymentReference: null,
    paymentStatus: "pending",
    invoiceNo: null,
    invoiceStatus: null,
    invoiceIssuedAt: null,
    cashFlowStatus: null,
    cashReceived: null,
    cashDeposited: null,
    cashHeldBy: null,
    cashReceivedAt: null,
    cashDepositedAt: null,
    cashierConfirmedAt: null,
    items: [
      { id: "i1", itemName: "Kopi Susu", variantLabel: "Cold", qty: 2, unitPrice: 20_000, lineTotal: 40_000 },
      { id: "i2", itemName: "Roti", variantLabel: "Regular", qty: 1, unitPrice: 10_000, lineTotal: 10_000 },
    ],
    ...over,
  };
}

describe("Tagihan Belum Bayar — jalur Cash vs QRIS", () => {
  it("Bayar nanti kasir = metode belum dipilih (bukan Tunai), masuk jalur cash", () => {
    expect(methodLabelOf({ paymentMethod: "Cash", staffOrder: true })).toBe("Belum dipilih");
    expect(methodLabelOf({ paymentMethod: "Cash", staffOrder: false })).toBe("Tunai");
    expect(classifyPendingBill(order({ staffOrder: true }), NOW).lane).toBe("cash");
  });

  it("QRIS/Transfer/E-Wallet = jalur digital dengan aksi cek mutasi", () => {
    for (const method of ["QRIS", "Bank Transfer", "E-Wallet"]) {
      const bill = classifyPendingBill(order({ paymentMethod: method }), NOW);
      expect(bill.lane).toBe("digital");
      expect(bill.next.kind).toBe("verify_digital");
    }
    expect(classifyPendingBill(order({ paymentMethod: "QRIS", status: "awaiting_payment", paymentProofUrl: "/x" }), NOW).next.kind).toBe("verify_proof");
  });

  it("uang di waiter ditandai & aksinya terima dari waiter", () => {
    const bill = classifyPendingBill(order({ cashReceived: 50_000 }), NOW);
    expect(bill.cashWithWaiter).toBe(true);
    expect(bill.next.kind).toBe("waiter_holds_cash");
  });

  it("umur: 30 mnt peringatan, 60 mnt terlambat, kemarin = stale", () => {
    expect(ageOf(new Date(NOW - 29 * 60_000).toISOString(), NOW).age).toBe("fresh");
    expect(ageOf(new Date(NOW - 30 * 60_000).toISOString(), NOW).age).toBe("warn");
    expect(ageOf(new Date(NOW - 61 * 60_000).toISOString(), NOW).age).toBe("late");
    expect(ageOf("2026-11-04T16:00:00Z", NOW).age).toBe("stale"); // 23:00 WIB kemarin
    expect(formatAge(75)).toBe("1 j 15 mnt");
  });

  it("view: hanya pending, hitungan per jalur, prioritas terlama dulu, cari isi pesanan", () => {
    const orders = [
      order({ id: "a", createdAt: new Date(NOW - 5 * 60_000).toISOString() }),
      order({ id: "b", paymentMethod: "QRIS", createdAt: new Date(NOW - 70 * 60_000).toISOString(), total: 30_000 }),
      order({ id: "c", status: "paid" }),
      order({ id: "d", status: "rejected" }),
    ];
    const view = pendingBillsView(orders, NOW);
    expect(view.bills.map((bill) => bill.order.id)).toEqual(["b", "a"]);
    expect(view.counts).toEqual({ all: 2, cash: 1, digital: 1, overdue: 1, bni: 0 });
    expect(view.totals).toEqual({ cash: 50_000, digital: 30_000 });
    expect(pendingBillsView(orders, NOW, "cash").bills.map((bill) => bill.order.id)).toEqual(["a"]);
    expect(pendingBillsView(orders, NOW, "overdue").bills.map((bill) => bill.order.id)).toEqual(["b"]);
    expect(pendingBillsView(orders, NOW, "all", "kopi susu").bills).toHaveLength(2);
    expect(pendingBillsView(orders, NOW, "all", "tidak ada").bills).toHaveLength(0);
  });

  it("ringkasan isi pesanan & pengingat sekali per tagihan", () => {
    const bill = classifyPendingBill(order({ createdAt: new Date(NOW - 45 * 60_000).toISOString() }), NOW);
    expect(bill.itemCount).toBe(3);
    expect(bill.itemsSummary).toBe("2× Kopi Susu Cold, 1× Roti");
    expect(newlyOverdueIds([bill], new Set())).toEqual(["o1"]);
    expect(newlyOverdueIds([bill], new Set(["o1"]))).toEqual([]);
  });
});

describe("Menu digital V3 F3 — filter Perlu dicek BNI", () => {
  it("hanya order menu digital yang sudah mengirim bukti", () => {
    const now = Date.now();
    const orders = [
      order({ id: "a", orderNo: "A", paymentMethod: "QRIS", digitalMenu: true, paymentProofUrl: "/bukti.jpg" }),
      order({ id: "b", orderNo: "B", paymentMethod: "QRIS", digitalMenu: true, paymentProofUrl: null }),
      order({ id: "c", orderNo: "C", paymentMethod: "QRIS", digitalMenu: false, paymentProofUrl: "/bukti.jpg" }),
    ];
    expect(needsBniCheck(orders[0])).toBe(true);
    expect(needsBniCheck(orders[1])).toBe(false);
    expect(needsBniCheck(orders[2])).toBe(false);
    const view = pendingBillsView(orders, now, "bni");
    expect(view.counts.bni).toBe(1);
    expect(view.bills.map((bill) => bill.order.orderNo)).toEqual(["A"]);
  });
});

describe("Bukti via WhatsApp & label DANA (Owner 1 Des 2026)", () => {
  it("tombol WhatsApp (paymentProofAt tanpa file) = bukti terkirim → Perlu dicek, aksi Cek bukti", () => {
    const viaWa = order({ id: "w", orderNo: "W", status: "awaiting_payment", paymentMethod: "E-Wallet", paymentProvider: "DANA 081396186251", digitalMenu: true, paymentProofUrl: null, paymentProofAt: new Date().toISOString() });
    expect(needsBniCheck(viaWa)).toBe(true);
    const bill = classifyPendingBill(viaWa, Date.now());
    expect(bill.method).toBe("DANA");
    expect(bill.next.kind).toBe("verify_proof");
    expect(bill.next.hint).toMatch(/WhatsApp/);
  });

  it("E-Wallet lain tetap berlabel E-Wallet", () => {
    expect(methodLabelOf({ paymentMethod: "E-Wallet", staffOrder: false, paymentProvider: "OVO 0812" })).toBe("E-Wallet");
  });
});


describe("menu digital V3: tidak ada Terima sebelum lunas", () => {
  it("order menu digital belum diterima → cek mutasi & lunasi, bukan accept_first", () => {
    const bill = classifyPendingBill(order({ status: "pending_cashier", paymentMethod: "QRIS", digitalMenu: true }), NOW);
    expect(bill.next.kind).toBe("verify_digital");
  });
  it("order QR kasir lama (tanpa penanda) tetap Terima dulu", () => {
    const bill = classifyPendingBill(order({ status: "pending_cashier", paymentMethod: "QRIS" }), NOW);
    expect(bill.next.kind).toBe("accept_first");
  });
});

describe("status bukti di daftar cek kasir", () => {
  it("unggahan tidak diklaim sebagai bukti WhatsApp", () => {
    expect(proofStatusLabel({ paymentProofUrl: "/x.jpg", paymentProofAt: "2026-12-03T01:00:00Z" }).label).toMatch(/diunggah/);
    expect(proofStatusLabel({ paymentProofUrl: null, paymentProofAt: "2026-12-03T01:00:00Z" }).label).toMatch(/WhatsApp/);
    expect(proofStatusLabel({ paymentProofUrl: null, paymentProofAt: null })).toEqual({ ok: false, label: "BELUM ada — jangan diterima dulu" });
  });
});

describe("initialFinalizeMethod (Fase 1.2, owner 10 Des 2026)", () => {
  const opts = { cashAllowed: true, qrisReady: true, allowed: ["Cash", "QRIS", "Bank Transfer", "E-Wallet"] };
  it("Bayar nanti kasir/waiter: placeholder Cash tidak dipilih otomatis", () => {
    expect(initialFinalizeMethod(order({ staffOrder: true, paymentMethod: "Cash" }), opts)).toBeNull();
    expect(initialFinalizeMethod(order({ staffOrder: true, paymentMethod: null }), opts)).toBeNull();
  });
  it("metode yang memang dipilih tetap dipakai", () => {
    expect(initialFinalizeMethod(order({ staffOrder: true, paymentMethod: "QRIS" }), opts)).toBe("QRIS");
    expect(initialFinalizeMethod(order({ paymentMethod: "Cash" }), opts)).toBe("Cash");
  });
  it("delivery → QRIS; tanpa shift / menu digital → non-tunai", () => {
    expect(initialFinalizeMethod(order({ fulfillment: "delivery", staffOrder: true }), opts)).toBe("QRIS");
    expect(initialFinalizeMethod(order({ paymentMethod: "Cash" }), { ...opts, cashAllowed: false })).toBe("QRIS");
    expect(initialFinalizeMethod(order({ paymentMethod: "Cash", digitalMenu: true }), { ...opts, qrisReady: false })).toBe("Bank Transfer");
  });
});
