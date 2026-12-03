import { describe, it, expect } from "vitest";

import {
  GOLD_MIN_POINTS,
  PLATINUM_MIN_POINTS,
  REDEEM_PERK_LABEL,
  calculateEarnedPoints,
  maxRedeemablePoints,
  calculateRedeemDiscount,
  isRedeemEnabled,
  memberLevelForPoints,
  memberLevelRank,
  memberProgress,
  memberLevelRules,
  normalizeMemberLevel,
  tierDisplayPerks,
} from "@/lib/member-types";

// Logika ini dekat-uang (poin loyalitas → diskon). Test memastikan aturan
// tidak berubah tanpa sengaja. Aturan: 1 poin / Rp1.000; redeem 100 poin = Rp10.000;
// multiplier Silver 1x, Gold 1.2x, Platinum 1.5x. Gold ≥2000 poin, Platinum ≥5000.

describe("member-types: konstanta threshold", () => {
  it("Gold mulai 2000 poin (Rp2jt), Platinum 5000 poin (Rp5jt)", () => {
    expect(GOLD_MIN_POINTS).toBe(2000);
    expect(PLATINUM_MIN_POINTS).toBe(5000);
  });
});

describe("calculateEarnedPoints", () => {
  it("Silver: 1 poin per Rp1.000 (floor)", () => {
    expect(calculateEarnedPoints(50_000, "Silver").pointsEarned).toBe(50);
    expect(calculateEarnedPoints(999, "Silver").pointsEarned).toBe(0); // < Rp1.000
    expect(calculateEarnedPoints(1_500, "Silver").pointsEarned).toBe(1); // floor
  });

  it("Gold multiplier 1.2x (floor)", () => {
    // base 50 * 1.2 = 60
    expect(calculateEarnedPoints(50_000, "Gold").pointsEarned).toBe(60);
    // base 33 * 1.2 = 39.6 -> floor 39
    expect(calculateEarnedPoints(33_000, "Gold").pointsEarned).toBe(39);
  });

  it("Platinum multiplier 1.6x, Ultra 2x (owner, Okt 2026)", () => {
    expect(calculateEarnedPoints(50_000, "Platinum").pointsEarned).toBe(80);
    expect(calculateEarnedPoints(50_000, "Ultra").pointsEarned).toBe(100);
  });

  it("maks poin per tagihan: saldo, % harga menu, nilai poin", () => {
    expect(maxRedeemablePoints({ balance: 1_000, base: 60_000, pointValue: 100, maxPct: 50 })).toBe(300);
    expect(maxRedeemablePoints({ balance: 120, base: 60_000, pointValue: 100, maxPct: 50 })).toBe(120);
    expect(maxRedeemablePoints({ balance: 500, base: 0, pointValue: 100, maxPct: 50 })).toBe(0);
    expect(maxRedeemablePoints({ balance: 500, base: 60_000, pointValue: 100, maxPct: 0 })).toBe(0);
  });

  it("level tidak dikenal jatuh ke Silver (multiplier 1)", () => {
    expect(calculateEarnedPoints(50_000, "Bukan Level").pointsEarned).toBe(50);
  });

  it("amount 0 / negatif tidak menghasilkan poin negatif untuk 0", () => {
    expect(calculateEarnedPoints(0, "Silver").pointsEarned).toBe(0);
  });
});

describe("calculateRedeemDiscount", () => {
  it("100 poin = Rp10.000 (kelipatan)", () => {
    expect(calculateRedeemDiscount(100)).toBe(10_000);
    expect(calculateRedeemDiscount(250)).toBe(20_000); // floor 2 unit
    expect(calculateRedeemDiscount(99)).toBe(0); // < 1 unit
  });
});

describe("memberLevelForPoints", () => {
  it("Silver < 2000, Gold 2000–4999, Platinum ≥ 5000", () => {
    expect(memberLevelForPoints(0)).toBe("Silver");
    expect(memberLevelForPoints(1_999)).toBe("Silver");
    expect(memberLevelForPoints(2_000)).toBe("Gold");
    expect(memberLevelForPoints(4_999)).toBe("Gold");
    expect(memberLevelForPoints(5_000)).toBe("Platinum");
    expect(memberLevelForPoints(999_999)).toBe("Platinum");
  });
});

describe("normalizeMemberLevel", () => {
  it("hanya nilai valid; sisanya Silver", () => {
    expect(normalizeMemberLevel("Ultra")).toBe("Ultra");
    expect(normalizeMemberLevel("Platinum")).toBe("Platinum");
    expect(normalizeMemberLevel("Gold")).toBe("Gold");
    expect(normalizeMemberLevel("Silver")).toBe("Silver");
    expect(normalizeMemberLevel(null)).toBe("Silver");
    expect(normalizeMemberLevel("ngawur")).toBe("Silver");
  });
});

describe("memberLevelRank", () => {
  it("urutan Silver<Gold<Platinum<Ultra", () => {
    expect(memberLevelRank("Silver")).toBeLessThan(memberLevelRank("Gold"));
    expect(memberLevelRank("Gold")).toBeLessThan(memberLevelRank("Platinum"));
    expect(memberLevelRank("Platinum")).toBeLessThan(memberLevelRank("Ultra"));
  });
});

describe("memberProgress", () => {
  it("Silver awal: 0% menuju Gold", () => {
    const p = memberProgress(0);
    expect(p.currentLevel).toBe("Silver");
    expect(p.nextLevel).toBe("Gold");
    expect(p.percent).toBe(0);
    expect(p.remaining).toBe(GOLD_MIN_POINTS);
  });

  it("Platinum: progress penuh, tanpa next", () => {
    const p = memberProgress(PLATINUM_MIN_POINTS);
    expect(p.currentLevel).toBe("Platinum");
    expect(p.nextLevel).toBeNull();
    expect(p.percent).toBe(100);
  });

  it("setengah jalan Silver→Gold ~50%", () => {
    const p = memberProgress(GOLD_MIN_POINTS / 2);
    expect(p.currentLevel).toBe("Silver");
    expect(p.percent).toBe(50);
  });
});

describe("memberLevelRules perks — hanya manfaat nyata", () => {
  // Owner "Hanya yang nyata": perk yang ditampilkan harus benar diberikan sistem.
  // Manfaat nyata = poin per tier + tukar poin jadi potongan (semua tier).
  const BROKEN_PROMISES = [
    "Birthday reward",
    "Priority promo",
    "Early access seasonal drink",
    "Free monthly drink",
    "Exclusive event",
    "Faster redeem",
    "Prototype access",
    "Owner-only privilege",
    "Lifetime card priority",
  ];

  it("perk statis tak pernah menjanjikan tukar poin (digerbang setting)", () => {
    for (const rule of memberLevelRules) {
      expect(rule.perks, rule.level).not.toContain(REDEEM_PERK_LABEL);
    }
  });

  it("tak ada janji yang belum punya mesinnya", () => {
    const all = memberLevelRules.flatMap((rule) => rule.perks).join(" | ");
    for (const promise of BROKEN_PROMISES) {
      expect(all, promise).not.toContain(promise);
    }
  });

  it("tiap tier memulai perks dengan baris poin multiplier-nya", () => {
    for (const rule of memberLevelRules) {
      const pointPerk = rule.perks.find((perk) => /^(point|earn)/i.test(perk));
      expect(pointPerk, rule.level).toBeDefined();
    }
  });
});

describe("gerbang tukar poin — hanya tampil bila redemption aktif", () => {
  it("isRedeemEnabled: butuh maxPct>0 DAN pointValue>0", () => {
    expect(isRedeemEnabled({ redeemMaxPct: 50, pointValue: 100 })).toBe(true);
    expect(isRedeemEnabled({ redeemMaxPct: 0, pointValue: 100 })).toBe(false);
    expect(isRedeemEnabled({ redeemMaxPct: 50, pointValue: 0 })).toBe(false);
    expect(isRedeemEnabled({ redeemMaxPct: 0, pointValue: 0 })).toBe(false);
  });

  it("tierDisplayPerks menambah label tukar poin hanya saat redeemEnabled", () => {
    for (const rule of memberLevelRules) {
      const withRedeem = tierDisplayPerks(rule.level, { redeemEnabled: true });
      const withoutRedeem = tierDisplayPerks(rule.level, { redeemEnabled: false });
      expect(withRedeem, rule.level).toContain(REDEEM_PERK_LABEL);
      expect(withoutRedeem, rule.level).not.toContain(REDEEM_PERK_LABEL);
      // Tanpa opsi = under-promise (default aman).
      expect(tierDisplayPerks(rule.level), rule.level).not.toContain(REDEEM_PERK_LABEL);
      // Perk statis tetap utuh di kedua mode.
      expect(withoutRedeem, rule.level).toEqual(rule.perks);
    }
  });
});
