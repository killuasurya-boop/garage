import { describe, expect, it } from "vitest";

import {
  DIGITAL_MENU_UNPAID_PRODUCTION_MESSAGE,
  digitalMenuVerificationError,
  isExpiryRejection,
  paymentJourney,
  digitalMenuActionBlock,
  isDigitalMenuOrderPayment,
  isDigitalMenuPaymentMethod,
} from "./digital-menu-v3";

describe("menu digital V3 — aturan murni", () => {
  it("hanya QRIS, Transfer bank & DANA (E-Wallet)", () => {
    expect(isDigitalMenuPaymentMethod("QRIS")).toBe(true);
    expect(isDigitalMenuPaymentMethod("Bank Transfer")).toBe(true);
    expect(isDigitalMenuPaymentMethod("E-Wallet")).toBe(true);
    expect(isDigitalMenuPaymentMethod("Cash")).toBe(false);
    expect(isDigitalMenuPaymentMethod(undefined)).toBe(false);
  });

  it("penanda hanya dari metadata pembayaran digitalMenu === true", () => {
    expect(isDigitalMenuOrderPayment({ digitalMenu: true })).toBe(true);
    expect(isDigitalMenuOrderPayment({ digitalMenu: "true" })).toBe(false);
    expect(isDigitalMenuOrderPayment({ staffOrder: true })).toBe(false);
    expect(isDigitalMenuOrderPayment(null)).toBe(false);
  });

  it("aksi yang memproduksi tanpa lunas ditolak; paid/reject/order lama boleh", () => {
    const marked = { digitalMenu: true };
    for (const action of ["accept", "waiter_cash_received", "waiter_cash_deposited"]) {
      expect(digitalMenuActionBlock(action, marked)).toBe(DIGITAL_MENU_UNPAID_PRODUCTION_MESSAGE);
    }
    expect(digitalMenuActionBlock("paid", marked)).toBeNull();
    expect(digitalMenuActionBlock("reject", marked)).toBeNull();
    expect(digitalMenuActionBlock("request_bill", marked)).toBeNull();
    expect(digitalMenuActionBlock("accept", {})).toBeNull();
  });
});

describe("menu digital V3 F3 — verifikasi BNI", () => {
  it("referensi kasir ≥ 6 huruf/angka dan centang cek BNI wajib", () => {
    expect(digitalMenuVerificationError({ cashierReference: "", bniChecked: true })?.code).toBe("DIGITAL_MENU_REFERENCE_REQUIRED");
    expect(digitalMenuVerificationError({ cashierReference: "BN-12", bniChecked: true })?.code).toBe("DIGITAL_MENU_REFERENCE_REQUIRED");
    expect(digitalMenuVerificationError({ cashierReference: "BNI 778899", bniChecked: false })?.code).toBe("DIGITAL_MENU_BNI_CHECK_REQUIRED");
    expect(digitalMenuVerificationError({ cashierReference: "BNI 778899", bniChecked: undefined })?.code).toBe("DIGITAL_MENU_BNI_CHECK_REQUIRED");
    expect(digitalMenuVerificationError({ cashierReference: "BNI 778899", bniChecked: true })).toBeNull();
  });
});

describe("menu digital V3 F4 — tahapan pesanan pelanggan", () => {
  const states = (input: Parameters<typeof paymentJourney>[0]) =>
    paymentJourney(input).steps.map((step) => `${step.key}:${step.state}`).join(" ");

  it("belum kirim bukti: aktif = Bukti terkirim; bukti terkirim: aktif = Dicek kasir (belum lunas)", () => {
    expect(states({ orderStatus: "awaiting_payment", kitchenStatus: "waiting_cashier", proofUploaded: false })).toBe(
      "created:done proof:current checking:todo paid:todo making:todo ready:todo done:todo",
    );
    const sent = paymentJourney({ orderStatus: "awaiting_payment", kitchenStatus: "waiting_cashier", proofUploaded: true });
    expect(sent.headline).toMatch(/Bukti terkirim/);
    expect(sent.detail).toMatch(/bukan tanda lunas/);
    expect(sent.steps.find((step) => step.state === "current")?.key).toBe("checking");
  });

  it("lunas → dibuat → siap → selesai", () => {
    expect(paymentJourney({ orderStatus: "paid", kitchenStatus: "queue", proofUploaded: true }).steps.find((s) => s.state === "current")?.key).toBe("making");
    expect(paymentJourney({ orderStatus: "paid", kitchenStatus: "cooking", proofUploaded: false }).steps.find((s) => s.state === "current")?.key).toBe("making");
    expect(paymentJourney({ orderStatus: "paid", kitchenStatus: "ready", proofUploaded: true }).steps.find((s) => s.state === "current")?.key).toBe("ready");
    // Lunas tanpa bukti (kasir menemukan transaksinya langsung): langkah bukti tetap terlewati, bukan "todo".
    expect(states({ orderStatus: "paid", kitchenStatus: "queue", proofUploaded: false })).toBe(
      "created:done proof:done checking:done paid:done making:current ready:todo done:todo",
    );
    const done = paymentJourney({ orderStatus: "paid", kitchenStatus: "delivered", proofUploaded: true });
    expect(done.steps.every((step) => step.state === "done")).toBe(true);
  });

  it("ditolak vs kedaluwarsa", () => {
    expect(isExpiryRejection("Tidak dibayar dalam 30 menit")).toBe(true);
    expect(isExpiryRejection("Pembayaran tidak ditemukan di BNI")).toBe(false);
    expect(paymentJourney({ orderStatus: "rejected", kitchenStatus: "rejected", proofUploaded: false, rejectionReason: "Tidak dibayar dalam 30 menit" }).headline).toBe("Pesanan kedaluwarsa");
    const rejected = paymentJourney({ orderStatus: "rejected", kitchenStatus: "rejected", proofUploaded: true, rejectionReason: "Pembayaran tidak ditemukan di BNI" });
    expect(rejected.headline).toBe("Pesanan ditolak");
    expect(rejected.outcome).toBe("closed");
  });
});
