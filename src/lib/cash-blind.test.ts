import { describe, expect, it } from "vitest";

import { hidesOpenShiftCash, redactOpenShiftCash, redactOpenShiftSummary } from "@/lib/cash-blind";

type RedactedCash = {
  status?: string | null;
  expectedCash?: number;
  discrepancy?: number;
  openingCash?: number;
  cashFiguresHidden?: boolean;
};
type RedactedSummary = {
  session: RedactedCash;
  reconciliation: {
    openingCash?: number;
    cashSales?: number;
    cashIn?: number;
    cashOut?: number;
    otherAdjustments?: number;
    expectedCash?: number;
    adjustmentsBreakdown?: unknown[];
    adjustmentLines?: unknown[];
    hidden?: boolean;
  };
  cashMovements: { cashIn?: number; cashOut?: number; byGroup?: unknown[] };
  byMethod: Array<{ method: string; count?: number; total?: number; cashHidden?: boolean }>;
  movements: Array<{ balanceBefore: number | null; balanceAfter: number | null }>;
};

describe("blind count (F3/F4)", () => {
  describe("hidesOpenShiftCash — berbasis kapabilitas", () => {
    it("menyembunyikan untuk Kasir (pegang laci, tanpa finance:write)", () => {
      expect(hidesOpenShiftCash("Kasir")).toBe(true);
    });
    it("tidak menyembunyikan untuk Owner/Manajer (punya finance:write)", () => {
      expect(hidesOpenShiftCash("Owner")).toBe(false);
      expect(hidesOpenShiftCash("Manajer")).toBe(false);
    });
    it("tidak menyembunyikan untuk peran tanpa shift:cash atau peran tak dikenal/null", () => {
      expect(hidesOpenShiftCash("Waiter")).toBe(false);
      expect(hidesOpenShiftCash("peran-baru-ngaco")).toBe(false);
      expect(hidesOpenShiftCash(null)).toBe(false);
      expect(hidesOpenShiftCash(undefined)).toBe(false);
    });
  });

  describe("redactOpenShiftCash — modal awal ikut disembunyikan", () => {
    it("Kasir shift buka: expected/selisih/modal awal jadi 0 + flag", () => {
      const out = redactOpenShiftCash(
        { status: "open", expectedCash: 200_000, discrepancy: 5_000, openingCash: 150_000 },
        "Kasir",
      ) as RedactedCash;
      expect(out.expectedCash).toBe(0);
      expect(out.discrepancy).toBe(0);
      expect(out.openingCash).toBe(0);
      expect(out.cashFiguresHidden).toBe(true);
    });
    it("Manajer: apa adanya", () => {
      const out = redactOpenShiftCash(
        { status: "open", expectedCash: 200_000, discrepancy: 5_000, openingCash: 150_000 },
        "Manajer",
      ) as RedactedCash;
      expect(out.expectedCash).toBe(200_000);
      expect(out.openingCash).toBe(150_000);
      expect(out.cashFiguresHidden).toBeUndefined();
    });
    it("shift tutup: tidak diredaksi walau Kasir", () => {
      const out = redactOpenShiftCash(
        { status: "closed", expectedCash: 200_000, discrepancy: 5_000, openingCash: 150_000 },
        "Kasir",
      ) as RedactedCash;
      expect(out.expectedCash).toBe(200_000);
    });
  });

  describe("redactOpenShiftSummary — kas seharusnya tak bisa direkonstruksi", () => {
    const summary = {
      session: { status: "open" as const, expectedCash: 265_000, discrepancy: 0, openingCash: 150_000 },
      reconciliation: {
        openingCash: 150_000,
        cashSales: 95_000,
        cashIn: 30_000,
        cashOut: 10_000,
        otherAdjustments: 0,
        adjustmentsBreakdown: [{ sourceType: "refund", label: "Refund", net: -0 }],
        adjustmentLines: [{ at: "x", label: "Refund", sourceRef: "r", note: null, signed: 0 }],
        ledgerMode: true,
        expectedCash: 265_000,
      },
      cashMovements: {
        cashIn: 30_000,
        cashOut: 10_000,
        pendingCount: 0,
        pendingAmount: 0,
        byGroup: [{ group: "petty", label: "Petty", cashIn: 30_000, cashOut: 0, count: 1 }],
      },
      byMethod: [
        { method: "Cash", count: 3, total: 95_000 },
        { method: "QRIS", count: 2, total: 60_000 },
      ],
      movements: [{ balanceBefore: 150_000, balanceAfter: 180_000, amount: 30_000 }],
    };

    it("Kasir: semua komponen kas seharusnya = 0, saldo per transaksi null", () => {
      const out = redactOpenShiftSummary(summary, "Kasir") as unknown as RedactedSummary;
      const r = out.reconciliation;
      // Tak ada satupun summand tersisa untuk menghitung ulang expected cash.
      expect([r.openingCash, r.cashSales, r.cashIn, r.cashOut, r.otherAdjustments, r.expectedCash]).toEqual([
        0, 0, 0, 0, 0, 0,
      ]);
      expect(r.adjustmentsBreakdown).toEqual([]);
      expect(r.adjustmentLines).toEqual([]);
      expect(r.hidden).toBe(true);
      expect(out.cashMovements.cashIn).toBe(0);
      expect(out.cashMovements.cashOut).toBe(0);
      expect(out.cashMovements.byGroup).toEqual([]);
      expect(out.session.expectedCash).toBe(0);
      expect(out.session.openingCash).toBe(0);
      // byMethod: total metode tunai dinolkan; non-tunai tetap utuh.
      const cashRow = out.byMethod.find((m) => m.method === "Cash");
      const qrisRow = out.byMethod.find((m) => m.method === "QRIS");
      expect(cashRow?.total).toBe(0);
      expect(cashRow?.cashHidden).toBe(true);
      expect(qrisRow?.total).toBe(60_000);
      expect(out.movements.every((m) => m.balanceBefore === null && m.balanceAfter === null)).toBe(true);
    });

    it("Manajer: ringkasan utuh (bisa mengawasi)", () => {
      const out = redactOpenShiftSummary(summary, "Manajer") as unknown as RedactedSummary;
      expect(out.reconciliation.expectedCash).toBe(265_000);
      expect(out.reconciliation.cashSales).toBe(95_000);
      expect(out.cashMovements.cashIn).toBe(30_000);
      expect(out.movements[0].balanceAfter).toBe(180_000);
    });
  });
});
