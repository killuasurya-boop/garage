import { describe, expect, it } from "vitest";

import {
  DIGITAL_MENU_UNPAID_PRODUCTION_MESSAGE,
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
