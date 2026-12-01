import { describe, expect, it } from "vitest";

import {
  accessCodeMatches,
  accessSessionExpired,
  floorLabel,
  newAccessCode,
  normalizeAccessCode,
  signTableAccess,
  verifyTableAccess,
} from "./table-access";

const claims = { outletId: "o-1", tableNumber: "07", accessSessionId: "s-1", exp: Math.floor(Date.now() / 1000) + 600 };

describe("sesi akses meja — aturan murni", () => {
  it("kode 6 digit, selalu angka", () => {
    for (let i = 0; i < 50; i += 1) expect(newAccessCode()).toMatch(/^\d{6}$/);
    expect(normalizeAccessCode(" 012 345 ")).toBe("012345");
    expect(normalizeAccessCode("1234")).toBeNull();
    expect(normalizeAccessCode("12345a")).toBeNull();
    expect(accessCodeMatches("012345", "012345")).toBe(true);
    expect(accessCodeMatches("012345", "012346")).toBe(false);
    expect(accessCodeMatches(null, "012345")).toBe(false);
  });

  it("label lantai Bawah/Atas", () => {
    expect(floorLabel(1)).toBe("Lantai Bawah");
    expect(floorLabel(2)).toBe("Lantai Atas");
    expect(floorLabel(3)).toBe("Lantai 3");
  });

  it("kedaluwarsa setelah batas jam", () => {
    const opened = new Date("2026-12-01T10:00:00Z");
    expect(accessSessionExpired(opened, new Date("2026-12-01T15:59:00Z"), 6)).toBe(false);
    expect(accessSessionExpired(opened, new Date("2026-12-01T16:00:00Z"), 6)).toBe(true);
    expect(accessSessionExpired(null, new Date(), 6)).toBe(true);
  });

  it("token: sah dibaca, dipalsukan/kedaluwarsa ditolak", () => {
    const token = signTableAccess(claims);
    expect(verifyTableAccess(token)).toMatchObject({ tableNumber: "07", accessSessionId: "s-1" });

    const [body] = token.split(".");
    const forgedBody = Buffer.from(JSON.stringify({ ...claims, tableNumber: "08" })).toString("base64url");
    expect(verifyTableAccess(`${forgedBody}.${token.split(".")[1]}`)).toBeNull();
    expect(verifyTableAccess(`${body}.xxxx`)).toBeNull();
    expect(verifyTableAccess(signTableAccess({ ...claims, exp: Math.floor(Date.now() / 1000) - 1 }))).toBeNull();
    expect(verifyTableAccess("rusak")).toBeNull();
  });
});
