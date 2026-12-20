import { describe, expect, it } from "vitest";

import { maskEmail, normalizeRecoveryEmail, validateRecoveryPassword } from "@/lib/owner-recovery";

describe("validateRecoveryPassword", () => {
  it("menolak password pendek", () => {
    expect(validateRecoveryPassword("pendek123", "pendek123")).toEqual({
      error: "Password minimal 12 karakter.",
    });
  });

  it("menolak isian yang tidak sama", () => {
    expect(validateRecoveryPassword("garage-baru-2026", "garage-baru-2027")).toEqual({
      error: "Kedua isian password tidak sama.",
    });
  });

  it("menolak spasi di awal/akhir (salah ketik tak terlihat)", () => {
    expect("error" in validateRecoveryPassword(" garage-baru-2026", " garage-baru-2026")).toBe(true);
  });

  it("menerima password kuat yang sama", () => {
    expect(validateRecoveryPassword("garage-baru-2026", "garage-baru-2026")).toEqual({ ok: true });
  });
});

describe("maskEmail & normalisasi", () => {
  it("menyamarkan email untuk output terminal", () => {
    expect(maskEmail("Owner@Garage.id")).toBe("o***@garage.id");
    expect(maskEmail("tanpa-at")).toBe("***");
  });

  it("normalisasi trim + lowercase", () => {
    expect(normalizeRecoveryEmail("  OWNER@garage.ID ")).toBe("owner@garage.id");
  });
});
