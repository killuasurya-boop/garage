import { describe, expect, it } from "vitest";

import { parseBankAccounts } from "@/lib/bank-accounts";
import { buildGarageOrderNotice, buildInvoiceWhatsappMessage, buildPaymentProofMessage, normalizeWaNumber } from "@/lib/whatsapp-link";

const order = {
  orderNo: "QR-0012",
  tableLabel: "Meja 07",
  customerName: "Rina",
  total: 45_000,
  items: [
    { itemName: "Kopi Susu", variantLabel: "Cold", qty: 2, lineTotal: 30_000 },
    { itemName: "Kentang", variantLabel: "Regular", qty: 1, lineTotal: 15_000 },
  ],
  invoiceUrl: "https://garage.id/invoice/abc",
};

describe("pesan WhatsApp", () => {
  it("invoice pelanggan berisi item, total, dan link", () => {
    const text = buildInvoiceWhatsappMessage(order);
    expect(text).toContain("Order: QR-0012");
    expect(text).toContain("- 2x Kopi Susu Cold: Rp30.000");
    expect(text).toContain("- 1x Kentang: Rp15.000");
    expect(text).toContain("Total: Rp45.000");
    expect(text).toContain("Invoice & tracking: https://garage.id/invoice/abc");
  });

  it("notifikasi ke WA Garage menyebut status bukti transfer", () => {
    const withProof = buildGarageOrderNotice({ ...order, paymentMethod: "Bank Transfer", fulfillment: "dine-in" }, true);
    expect(withProof).toContain("Order: QR-0012 (Meja 07)");
    expect(withProof).toContain("sudah saya unggah");
    expect(buildGarageOrderNotice({ ...order, fulfillment: "delivery" }, false)).toContain("(Delivery)");
  });

  it("nomor WA aktif: format Indonesia saja", () => {
    expect(normalizeWaNumber("0812-3456-7890")).toBe("6281234567890");
    expect(normalizeWaNumber("+62 812 3456 7890")).toBe("6281234567890");
    expect(normalizeWaNumber("0614567890")).toBe("");
    expect(normalizeWaNumber("12345")).toBe("");
  });

  it("rekening transfer dari pengaturan", () => {
    const list = parseBankAccounts("BNI | 1234567890 | GARAGE Coffee\nbca|9876543210\nbaris tanpa nomor\n");
    expect(list).toEqual([
      { id: "BNI-0", bank: "BNI", number: "1234567890", holder: "GARAGE Coffee" },
      { id: "BCA-1", bank: "BCA", number: "9876543210", holder: "GARAGE Coffee" },
    ]);
  });
});

const proofTime = (iso: string) =>
  new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(new Date(iso));

describe("bukti bayar menu digital (format baku + detail order, Owner 1 Des 2026)", () => {
  it("tanpa detail: Order ID / Meja / Total / Metode / Waktu WIB + lampiran", () => {
    const text = buildPaymentProofMessage({
      orderNo: "QR-0101",
      tableLabel: "Meja 07",
      fulfillment: "dine-in",
      paymentMethod: "Bank Transfer",
      total: 52_000,
      createdAt: "2026-12-01T05:30:00Z",
    });
    expect(text).toBe(
      [
        "Halo Admin Garage Coffee.",
        "",
        "Saya sudah membayar pesanan menu digital dan mengirim bukti pembayarannya. Mohon dicek ya.",
        "",
        "*DETAIL PESANAN*",
        "Order ID: QR-0101",
        "Meja: Meja 07",
        "",
        "*PEMBAYARAN*",
        "Total dibayar: Rp52.000",
        "Metode: Transfer bank",
        `Waktu pesan: ${proofTime("2026-12-01T05:30:00Z")} WIB`,
        "",
        "Screenshot bukti pembayaran saya lampirkan di chat ini.",
        "Mohon pesanan saya diproses setelah pembayaran dicek.",
        "",
        "Terima kasih.",
      ].join("\n"),
    );
  });

  it("lengkap: nama, meja, item, catatan, total, DANA + nomor tujuan, invoice", () => {
    const text = buildPaymentProofMessage({
      orderNo: "QR-0202",
      tableLabel: "Meja 12",
      fulfillment: "dine-in",
      paymentMethod: "E-Wallet",
      paymentProvider: "DANA 081396186251",
      total: 45_000,
      subtotal: 45_000,
      createdAt: "2026-12-01T13:05:00Z",
      customerName: "Rina",
      customerPhone: "081234567890",
      items: order.items,
      customerNote: "Es sedikit",
      invoiceUrl: "https://garagecoffee.id/invoice/abc",
    });
    expect(text).toBe(
      [
        "Halo Admin Garage Coffee.",
        "",
        "Saya sudah membayar pesanan menu digital dan mengirim bukti pembayarannya. Mohon dicek ya.",
        "",
        "*DETAIL PESANAN*",
        "Order ID: QR-0202",
        "Nama: Rina",
        "WhatsApp: 081234567890",
        "Meja: Meja 12",
        "",
        "Pesanan:",
        "- 2x Kopi Susu Cold: Rp30.000",
        "- 1x Kentang: Rp15.000",
        "Catatan: Es sedikit",
        "",
        "*PEMBAYARAN*",
        "Total dibayar: Rp45.000",
        "Metode: DANA (DANA 081396186251)",
        `Waktu pesan: ${proofTime("2026-12-01T13:05:00Z")} WIB`,
        "Invoice: https://garagecoffee.id/invoice/abc",
        "",
        "Screenshot bukti pembayaran saya lampirkan di chat ini.",
        "Mohon pesanan saya diproses setelah pembayaran dicek.",
        "",
        "Terima kasih.",
      ].join("\n"),
    );
  });

  it("QRIS tidak menampilkan nama provider internal; transfer bank menyebut rekening tujuan", () => {
    const base = { orderNo: "QR-1", tableLabel: "Meja 01", total: 10_000, createdAt: "2026-12-01T05:00:00Z" };
    expect(buildPaymentProofMessage({ ...base, paymentMethod: "QRIS", paymentProvider: "QRIS GARAGE" })).toContain("Metode: QRIS\n");
    expect(buildPaymentProofMessage({ ...base, paymentMethod: "Bank Transfer", paymentProvider: "BNI 2114194027" })).toContain(
      "Metode: Transfer bank (BNI 2114194027)",
    );
  });
});
