import { describe, expect, it } from "vitest";

import { parseQrisInput, qrisReconcile, qrisSuspectIds, suspectMethodFor, systemQrisTotal } from "./qris-reconcile";

describe("qris-reconcile", () => {
  it("menjumlah hanya metode QRIS dari ringkasan non-tunai", () => {
    expect(
      systemQrisTotal([
        { method: "QRIS", total: 595_000 },
        { method: "E-Wallet", total: 20_000 },
        { method: "Bank Transfer", total: 50_000 },
      ]),
    ).toBe(595_000);
  });

  it("membaca input BNI: kosong / negatif / bukan angka = belum diisi", () => {
    expect(parseQrisInput("")).toBeNull();
    expect(parseQrisInput("  ")).toBeNull();
    expect(parseQrisInput("-5")).toBeNull();
    expect(parseQrisInput("abc")).toBeNull();
    expect(parseQrisInput("660000")).toBe(660_000);
  });

  it("status per perbandingan", () => {
    expect(qrisReconcile(595_000, null).status).toBe("unknown");
    expect(qrisReconcile(595_000, 595_000).status).toBe("match");
    const more = qrisReconcile(595_000, 660_000);
    expect(more).toMatchObject({ status: "bni_more", diff: 65_000 });
    expect(more.detail).toMatch(/TUNAI/);
    expect(qrisReconcile(663_000, 648_997)).toMatchObject({ status: "system_more", diff: -14_003 });
  });

  it("tersangka = metode lawan dengan nominal persis selisih", () => {
    const rows = [
      { id: "a", method: "Cash", amount: 65_000 },
      { id: "b", method: "Cash", amount: 30_000 },
      { id: "c", method: "QRIS", amount: 65_000 },
      { id: "d", method: "Tunai", amount: 65_000 },
    ];
    expect([...qrisSuspectIds(rows, { status: "bni_more", diff: 65_000 })].sort()).toEqual(["a", "d"]);
    expect([...qrisSuspectIds(rows, { status: "system_more", diff: -65_000 })]).toEqual(["c"]);
    expect(qrisSuspectIds(rows, { status: "match", diff: 0 }).size).toBe(0);
    expect(suspectMethodFor("unknown")).toBeNull();
  });
});
