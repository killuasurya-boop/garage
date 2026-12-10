import { describe, expect, it } from "vitest";

import { waiterCashOverMessage, waiterDepositOutcome } from "@/lib/waiter-cash";

describe("waiterDepositOutcome (Fase 1.6)", () => {
  it("kurang → cash_discrepancy; pas → handed_to_cashier tanpa lebih; lebih → ditandai", () => {
    expect(waiterDepositOutcome(40_000, 45_000)).toEqual({ cashFlowStatus: "cash_discrepancy", cashOver: 0 });
    expect(waiterDepositOutcome(45_000, 45_000)).toEqual({ cashFlowStatus: "handed_to_cashier", cashOver: 0 });
    expect(waiterDepositOutcome(50_000, 45_000)).toEqual({ cashFlowStatus: "handed_to_cashier", cashOver: 5_000 });
  });
  it("pesan hanya bila lebih", () => {
    expect(waiterCashOverMessage(0)).toBeNull();
    expect(waiterCashOverMessage(null)).toBeNull();
    expect(waiterCashOverMessage(5_000)).toMatch(/lebih dari tagihan/);
  });
});
