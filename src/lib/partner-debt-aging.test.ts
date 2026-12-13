import { describe, expect, it } from "vitest";

import { ageDays, partnerDebtAging } from "@/lib/partner-debt-aging";

const now = new Date("2026-12-10T05:00:00.000Z");

describe("Fase 5 — saldo utang mitra & umur", () => {
  it("menjumlah baris belum disetor + setoran disetujui belum lunas, umur dari yang tertua, >7 hari = terlambat", () => {
    const result = partnerDebtAging(
      [
        {
          partnerId: "p1",
          partnerName: "Dimsum",
          partnerCode: "DSM",
          unsettled: [
            { createdAt: "2026-11-16T12:00:00.000Z", liability: 30_000 },
            { createdAt: "2026-12-09T12:00:00.000Z", liability: 20_000 },
            { createdAt: "2026-12-09T13:00:00.000Z", liability: 0 },
          ],
          openSettlements: [{ settlementNo: "PST-1", status: "approved", periodFrom: "2026-12-05T17:00:00.000Z", outstanding: 15_000 }],
        },
        {
          partnerId: "p2",
          partnerName: "Shaka",
          partnerCode: "SHA",
          unsettled: [{ createdAt: "2026-12-08T12:00:00.000Z", liability: 23_000 }],
          openSettlements: [{ settlementNo: "PST-2", status: "paid", periodFrom: "2026-11-01T00:00:00.000Z", outstanding: 0 }],
        },
        { partnerId: "p3", partnerName: "Lunas", partnerCode: "LNS", unsettled: [], openSettlements: [] },
      ],
      now,
    );
    expect(result.rows.map((r) => [r.partnerCode, r.unsettledAmount, r.unsettledCount, r.openSettlementAmount, r.total, r.oldestDays, r.overdue])).toEqual([
      ["DSM", 50_000, 2, 15_000, 65_000, 23, true],
      ["SHA", 23_000, 1, 0, 23_000, 1, false],
    ]);
    expect(result).toMatchObject({ total: 88_000, overdueTotal: 65_000, overdueCount: 1, warnDays: 7 });
  });

  it("umur dihitung per hari penuh dan tidak negatif", () => {
    expect(ageDays("2026-12-03T05:00:00.000Z", now)).toBe(7);
    expect(ageDays("2026-12-03T05:00:01.000Z", now)).toBe(6);
    expect(ageDays("2026-12-11T00:00:00.000Z", now)).toBe(0);
  });

  it("review #303: penyesuaian negatif mengurangi saldo, tidak ikut jumlah baris/umur, saldo tidak negatif", () => {
    const base = { partnerId: "p", partnerName: "P", partnerCode: "P", openSettlements: [] };
    const [row] = partnerDebtAging(
      [{ ...base, unsettled: [{ createdAt: "2026-12-09T05:00:00.000Z", liability: 20_000 }, { createdAt: "2026-12-01T05:00:00.000Z", liability: -1_500 }] }],
      now,
    ).rows;
    expect(row).toMatchObject({ unsettledAmount: 18_500, unsettledCount: 1, oldestAt: "2026-12-09T05:00:00.000Z" });
    const [credit] = partnerDebtAging([{ ...base, unsettled: [{ createdAt: "2026-12-09T05:00:00.000Z", liability: -3_000 }] }], now).rows ?? [];
    expect(credit?.unsettledAmount ?? 0).toBe(0);
  });
});
