import { describe, expect, it } from "vitest";
import { floorForTable, floorLabel } from "./table-floor";

describe("floorForTable", () => {
  it("memakai lantai bawaan 01–25 = 1, 26–50 = 2", () => {
    expect(floorForTable("Meja 07")).toBe(1);
    expect(floorForTable("Meja 27")).toBe(2);
    expect(floorForTable("27")).toBe(2);
  });
  it("label tanpa nomor meja → null (tidak ada LT palsu)", () => {
    expect(floorForTable("Takeaway")).toBeNull();
    expect(floorForTable("Bungkus")).toBeNull();
    expect(floorForTable(null)).toBeNull();
    expect(floorForTable(undefined)).toBeNull();
  });
  it("konfigurasi lantai outlet menang atas bawaan", () => {
    const map = new Map([["05", 2]]);
    expect(floorForTable("Meja 05", map)).toBe(2);
    expect(floorForTable("Meja 27", map)).toBe(2);
    expect(floorForTable("Meja 07", map)).toBe(1);
  });
  it("floorLabel → LT n", () => {
    expect(floorLabel(2)).toBe("LT 2");
  });
});
