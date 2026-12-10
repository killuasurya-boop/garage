import { describe, expect, it } from "vitest";
import { summarizeShiftMovements, type ShiftMovementInput } from "@/lib/shift-movement-totals";

const row = (over: Partial<ShiftMovementInput>): ShiftMovementInput => ({
  type: "out",
  status: "recorded",
  amount: 0,
  group: "operational",
  ledgerEntryId: null,
  ...over,
});

describe("summarizeShiftMovements", () => {
  it("setoran tutup shift tidak dihitung kas keluar (shift 9 Des)", () => {
    const rows = [
      row({ amount: 2000 }),
      row({ amount: 6000 }),
      row({ amount: 1500 }),
      row({ amount: 50000, group: "other" }),
      row({ amount: 1682500, group: "transfer", ledgerEntryId: "close-1" }),
    ];
    const totals = summarizeShiftMovements(rows, new Set(["close-1"]));
    expect(totals.cashOut).toBe(59500);
    expect(totals.closingDeposit).toBe(1682500);
    expect(totals.byGroup.some((g) => g.group === "transfer")).toBe(false);
  });

  it("setoran tengah shift tetap kas keluar", () => {
    const totals = summarizeShiftMovements(
      [row({ amount: 500000, group: "transfer", ledgerEntryId: "mid-1" })],
      new Set(["close-1"]),
    );
    expect(totals.cashOut).toBe(500000);
    expect(totals.closingDeposit).toBe(0);
  });

  it("pengajuan pending & ditolak tidak menggerakkan uang", () => {
    const totals = summarizeShiftMovements(
      [
        row({ amount: 100, status: "pending_approval" }),
        row({ amount: 200, status: "rejected" }),
        row({ amount: 300, type: "in", group: "capital" }),
      ],
      new Set(),
    );
    expect(totals).toMatchObject({ cashIn: 300, cashOut: 0, pendingCount: 1, pendingAmount: 100 });
  });
});
