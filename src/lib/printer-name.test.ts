import { describe, expect, it } from "vitest";

import { FALLBACK_PRINTER_NAME, resolvePrinterName } from "@/lib/printer-name";

describe("resolvePrinterName (F1 — anti command injection)", () => {
  it("memakai nama yang ada di printer terdeteksi apa adanya (tepercaya dari sistem)", () => {
    expect(resolvePrinterName("HP LaserJet (Pojok)", ["HP LaserJet (Pojok)", "RPP02N"])).toBe("HP LaserJet (Pojok)");
  });

  it("memilih printer thermal bila nama diminta tak cocok", () => {
    expect(resolvePrinterName("tidak-ada", ["Brother", "RPP02N_Thermal"])).toBe("RPP02N_Thermal");
  });

  it("memakai nama diminta bila lolos charset aman dan tak ada thermal", () => {
    expect(resolvePrinterName("Epson TM-T82", ["Brother DCP"])).toBe("Epson TM-T82");
  });

  it("MENOLAK payload injeksi PowerShell → fallback aman", () => {
    const payloads = [
      'x$(Start-Process calc.exe)',
      "`nStart-Process calc`n",
      'a";calc;"',
      "a$env:USERNAME",
      "a | Out-Null; rm -rf",
      "a(b)",
      "a\nb",
    ];
    for (const p of payloads) {
      // Tidak ada printer terdeteksi (enumerasi gagal) → jalur paling rawan.
      expect(resolvePrinterName(p, []), p).toBe(FALLBACK_PRINTER_NAME);
      // Walau ada printer lain non-thermal, nama jahat tak pernah dipakai.
      expect(resolvePrinterName(p, ["Brother DCP"]), p).toBe(FALLBACK_PRINTER_NAME);
    }
  });

  it("nama kosong/undefined → fallback", () => {
    expect(resolvePrinterName(undefined, [])).toBe(FALLBACK_PRINTER_NAME);
    expect(resolvePrinterName("   ", [])).toBe(FALLBACK_PRINTER_NAME);
  });
});
