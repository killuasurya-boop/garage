import { describe, expect, it } from "vitest";

import {
  DIGITAL_MENU_UNPAID_PRODUCTION_MESSAGE,
  digitalMenuVerificationError,
  digitalMenuActionBlock,
  isDigitalMenuOrderPayment,
  isDigitalMenuPaymentMethod,
} from "./digital-menu-v3";

describe("menu digital V3 — aturan murni", () => {
  it("hanya QRIS & Transfer", () => {
    expect(isDigitalMenuPaymentMethod("QRIS")).toBe(true);
    expect(isDigitalMenuPaymentMethod("Bank Transfer")).toBe(true);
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
