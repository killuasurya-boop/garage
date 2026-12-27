import { describe, expect, it } from "vitest";

import { blindQrisCheck, parseQrisInput, qrisBlindAuditLabel, qrisReconcile, qrisSuspectIds, suspectMethodFor, systemQrisTotal } from "./qris-reconcile";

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
    expect(parseQrisInput("0")).toBe(0);
    expect(parseQrisInput("1000000000")).toBe(1_000_000_000);
    for (const input of ["-0.1", "5.000", "5,5", "1e5", "1000000001"]) {
      expect(parseQrisInput(input)).toBeNull();
    }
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

describe("cek QRIS buta (Fase 1.4)", () => {
  it("angka sistem tidak disebut sebelum BNI diketik & Cocokkan ditekan", () => {
    expect(qrisReconcile(468_000, null).title).not.toMatch(/468/);
    expect(blindQrisCheck(468_000, 468_000, false)).toBeNull();
    expect(blindQrisCheck(468_000, null, true)).toBeNull();
    expect(blindQrisCheck(468_000, 499_000, true)).toMatchObject({ status: "bni_more", diff: 31_000 });
  });
  it("catatan audit mencatat angka pertama & ketik ulang", () => {
    expect(qrisBlindAuditLabel(468_000, 468_000)).toMatch(/diketik dulu/);
    expect(qrisBlindAuditLabel(460_000, 468_000)).toMatch(/diketik ulang/);
  });
});
