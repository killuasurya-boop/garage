import { describe, expect, it } from "vitest";
import {
  depositVariance,
  openingHandover,
  openingHandoverNoteError,
  parseTransferInput,
  resolveCloseSplit,
  suggestedTransfer,
} from "@/lib/shift-handover";

describe("resolveCloseSplit (Fase 2: transfer uang bulat, sisa = modal besok)", () => {
  it("contoh 8 Des: dihitung 1.162.000, transfer 1.080.000 → modal besok 82.000", () => {
    expect(resolveCloseSplit({ actualCash: 1_162_000, depositAmount: 1_080_000, requireDepositAmount: true })).toEqual({
      ok: true,
      floatLeft: 82_000,
      deposit: 1_080_000,
    });
  });

  it("transfer 0 = semua jadi modal; transfer > dihitung ditolak", () => {
    expect(resolveCloseSplit({ actualCash: 90_000, depositAmount: 0, requireDepositAmount: true })).toMatchObject({ floatLeft: 90_000, deposit: 0 });
    expect(resolveCloseSplit({ actualCash: 90_000, depositAmount: 100_000, requireDepositAmount: true }).ok).toBe(false);
    expect(resolveCloseSplit({ actualCash: 90_000, depositAmount: -1, requireDepositAmount: true }).ok).toBe(false);
  });

  it("Kasir wajib isi jumlah ditransfer; Manajer boleh format lama floatLeft / kosong", () => {
    expect(resolveCloseSplit({ actualCash: 90_000, requireDepositAmount: true }).ok).toBe(false);
    expect(resolveCloseSplit({ actualCash: 90_000, floatLeft: 50_000, requireDepositAmount: false })).toMatchObject({ floatLeft: 50_000, deposit: 40_000 });
    expect(resolveCloseSplit({ actualCash: 90_000, requireDepositAmount: false })).toMatchObject({ floatLeft: 90_000, deposit: 0 });
  });

  it("transfer + modal ditinggal yang tidak berjumlah = dihitung ditolak", () => {
    expect(resolveCloseSplit({ actualCash: 100_000, depositAmount: 60_000, floatLeft: 30_000, requireDepositAmount: true }).ok).toBe(false);
    expect(resolveCloseSplit({ actualCash: 100_000, depositAmount: 60_000, floatLeft: 40_000, requireDepositAmount: true }).ok).toBe(true);
  });
});

describe("serah-terima modal saat buka shift", () => {
  it("sama = match; tanpa data kemarin = unknown (format lama)", () => {
    expect(openingHandover(82_000, 82_000).status).toBe("match");
    expect(openingHandover(82_000, null).status).toBe("unknown");
  });

  it("beda wajib catatan ≥5 huruf; pesan menyebut arah & nominal", () => {
    const h = openingHandover(80_000, 82_000);
    expect(h).toMatchObject({ status: "mismatch", difference: -2_000 });
    expect(openingHandoverNoteError(h, "")).toMatch(/kurang Rp2\.000.*Rp82\.000/);
    expect(openingHandoverNoteError(h, "ok")).not.toBeNull();
    expect(openingHandoverNoteError(h, "dipakai beli es batu")).toBeNull();
    expect(openingHandoverNoteError(openingHandover(82_000, 82_000), "")).toBeNull();
  });
});

describe("depositVariance (konfirmasi setoran vs mutasi bank)", () => {
  it("contoh 8 Des: tercatat 1.021.000, bank 1.080.000 → +59.000", () => {
    expect(depositVariance(1_021_000, 1_080_000)).toEqual({ bankAmount: 1_080_000, recorded: 1_021_000, difference: 59_000 });
    expect(depositVariance(1_021_000, 1_021_000)).toBeNull();
    expect(depositVariance(1_021_000, null)).toBeNull();
  });
});

describe("saran transfer di form tutup shift", () => {
  it("lembar Rp100.000 & Rp50.000 disarankan ditransfer; pecahan kecil + koin jadi modal", () => {
    expect(suggestedTransfer({ "100000": 10, "50000": 1, "20000": 3, "1000k": 4, "500": 2 })).toBe(1_050_000);
    expect(suggestedTransfer({})).toBe(0);
  });
  it("parseTransferInput: kosong = null, titik ribuan diabaikan", () => {
    expect(parseTransferInput("")).toBeNull();
    expect(parseTransferInput("1.080.000")).toBe(1_080_000);
    expect(parseTransferInput("0")).toBe(0);
    expect(parseTransferInput("100.000.000")).toBe(100_000_000);
    for (const input of ["-5000", "5,000", "1e5", "5.00", "5..000", "0.500", "100000001"]) {
      expect(parseTransferInput(input)).toBeNull();
    }
  });
});
