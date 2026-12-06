import { describe, expect, it } from "vitest";

import { requiredFloatLeft } from "./opening-cash";

describe("requiredFloatLeft", () => {
  it("modal yang ditinggal = modal awal shift", () => {
    expect(requiredFloatLeft(200_000, 1_500_000)).toBe(200_000);
    expect(requiredFloatLeft(55_200, 900_000)).toBe(55_200);
  });

  it("uang dihitung kurang dari modal → semua ditinggal, tidak ada setoran", () => {
    expect(requiredFloatLeft(200_000, 150_000)).toBe(150_000);
    expect(requiredFloatLeft(200_000, 0)).toBe(0);
  });
});
