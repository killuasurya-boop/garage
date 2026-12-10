import { describe, expect, it } from "vitest";

import { cashDrawerCategory, misfiledKasbonMessage } from "@/lib/cash-drawer";

describe("misfiledKasbonMessage (Fase 1.5, owner 10 Des 2026)", () => {
  const lain = cashDrawerCategory("lain_keluar")!;
  it("kasbon lewat Pengeluaran Lain-lain ditolak", () => {
    expect(misfiledKasbonMessage(lain, "Kasbon Rani")).toMatch(/Kasbon Karyawan/);
    expect(misfiledKasbonMessage(lain, "kas bon dapur")).not.toBeNull();
    expect(misfiledKasbonMessage(lain, "uang makan", "pinjaman Budi")).not.toBeNull();
    expect(misfiledKasbonMessage(lain, "Bon karyawan bar")).not.toBeNull();
  });
  it("pengeluaran biasa & kategori Kasbon tidak terganggu", () => {
    expect(misfiledKasbonMessage(lain, "Jasa angkut galon")).toBeNull();
    expect(misfiledKasbonMessage(lain, "Bon belanja pasar")).toBeNull();
    expect(misfiledKasbonMessage(cashDrawerCategory("kasbon")!, "Kasbon Rani")).toBeNull();
    expect(misfiledKasbonMessage(cashDrawerCategory("belanja_dapur")!, "pinjam tabung gas")).toBeNull();
    expect(misfiledKasbonMessage(cashDrawerCategory("lain_masuk")!, "kasbon")).toBeNull();
  });
});
