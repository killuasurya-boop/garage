import { describe, expect, it } from "vitest";

import { buildTableAccessSlip } from "./table-access-slip";

describe("slip kode meja (menu digital V3 F4)", () => {
  for (const width of [32, 48]) {
    it(`kertas ${width} kolom: kode utuh, meja & lantai tampil, tidak ada baris melebihi lebar`, () => {
      const text = buildTableAccessSlip(
        { tableLabel: "Meja 07", floorLabel: "Lantai Bawah", code: "042917", expiresAt: "2026-12-01T13:00:00Z" },
        { width },
      );
      const lines = text.split("\r\n");
      expect(lines.every((line) => line.length <= width)).toBe(true);
      expect(text).toContain("0 4 2 9 1 7");
      expect(text).toContain("Meja 07 - Lantai Bawah");
      expect(text).toContain("nomor meja 07");
      expect(text).toContain("KODE MEJA");
    });
  }
});
