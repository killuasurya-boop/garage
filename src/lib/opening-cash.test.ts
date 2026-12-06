import { describe, expect, it } from "vitest";

import { openingHandoverDiff } from "./opening-cash";

describe("openingHandoverDiff", () => {
  it("0 bila sama, tidak ada shift sebelumnya, atau laci ditinggal kosong", () => {
    expect(openingHandoverDiff(342_000, 342_000)).toBe(0);
    expect(openingHandoverDiff(100_000, null)).toBe(0);
    expect(openingHandoverDiff(100_000, 0)).toBe(0);
  });

  it("negatif bila modal dicatat kurang dari yang ditinggal", () => {
    expect(openingHandoverDiff(172_000, 342_000)).toBe(-170_000);
    expect(openingHandoverDiff(400_000, 342_000)).toBe(58_000);
  });
});
