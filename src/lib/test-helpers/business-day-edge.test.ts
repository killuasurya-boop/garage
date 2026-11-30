import { describe, expect, it } from "vitest";

import { CALENDAR_POLICY } from "@/lib/business-date";

import { msUntilBusinessDayEnd } from "./business-day-edge";

const wib = (iso: string) => new Date(`${iso}+07:00`);

describe("msUntilBusinessDayEnd", () => {
  it("kalender WIB: 23:59:30 → 30 detik lagi; 00:00:05 → hampir 24 jam", () => {
    expect(msUntilBusinessDayEnd(wib("2026-11-30T23:59:30"), CALENDAR_POLICY)).toBe(30_000);
    expect(msUntilBusinessDayEnd(wib("2026-12-01T00:00:05"), CALENDAR_POLICY)).toBe(86_400_000 - 5_000);
  });

  it("cut-off 04:00 setelah tanggal efektif: batas di 04:00, bukan tengah malam", () => {
    const policy = { cutoffHour: 4, effectiveFrom: "2026-11-01" };
    expect(msUntilBusinessDayEnd(wib("2026-11-30T23:59:30"), policy)).toBe(4 * 3_600_000 + 30_000);
    expect(msUntilBusinessDayEnd(wib("2026-12-01T03:59:00"), policy)).toBe(60_000);
  });
});
