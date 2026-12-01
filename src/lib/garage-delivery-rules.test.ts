import { describe, expect, it } from "vitest";

import { WA_PROOF_GRACE_MINUTES, unpaidLimitMinutes } from "@/lib/garage-delivery-rules";

describe("batas bayar setelah tombol WhatsApp (Codex #289)", () => {
  it("tanpa bukti WA = batas biasa; dengan WA = minimal 120 menit; nonaktif tetap nonaktif", () => {
    expect(unpaidLimitMinutes(30)).toBe(30);
    expect(unpaidLimitMinutes(30, { whatsappProof: true })).toBe(WA_PROOF_GRACE_MINUTES);
    expect(unpaidLimitMinutes(180, { whatsappProof: true })).toBe(180);
    expect(unpaidLimitMinutes(0, { whatsappProof: true })).toBe(0);
  });
});
