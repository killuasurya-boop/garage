import { describe, expect, it } from "vitest";

import type { MenuItem } from "@/lib/garage-api-types";

import { checkoutPairings, variantPhoto, matchingTemperatureVariant, menuSearchIndex, searchMenu, availableChips, cardBadge, cardBadges, cardPrice, categoryPhoto, filterByChip, heroCtaLabel, isSignature, isUnggulan, notePlaceholder, variantSummary } from "./menu-v5-model";
import { decodeDaftar, encodeDaftar, restoreCart } from "./saved-cart";
import { toggleFavoriteIds } from "./use-menu-favorites";

function menu(partial: Partial<MenuItem> & Pick<MenuItem, "id" | "name">): MenuItem {
  return {
    category: "Coffee",
    section: partial.category ?? "Kopi Susu",
    variants: [{ id: "regular", label: "Regular", price: 15000 }],
    stock: "ready",
    prep: "4m",
    tags: [],
    ...partial,
  } as MenuItem;
}

const americano = menu({ id: "a", name: "Americano", variants: [{ id: "hot", label: "Hot", price: 15000 }, { id: "cold", label: "Cold", price: 15000 }] });
const latte = menu({ id: "l", name: "Coffee Latte", variants: [{ id: "hot", label: "Hot", price: 18000 }, { id: "cold", label: "Cold", price: 20000 }], featured: true });
const choco = menu({ id: "c", name: "Choco Cloud", category: "Non-Coffee", variants: [{ id: "cold", label: "Cold", price: 26000 }], imageUrl: "/x.webp" });
const nasi = menu({ id: "n", name: "Nasi Goreng", category: "Makanan", stock: "limited" });
const habis = menu({ id: "h", name: "Habis", stock: "sold_out", featured: true });

describe("Menu V5 — aturan tampilan dari data", () => {
  it('harga "mulai" hanya bila harga varian berbeda', () => {
    expect(cardPrice(americano)).toEqual({ from: false, price: 15000, strike: null });
    expect(cardPrice(latte)).toEqual({ from: true, price: 18000, strike: null });
    const promo = menu({ id: "p", name: "Promo", promoActive: true, promoPrice: 12000 } as Partial<MenuItem> & { id: string; name: string });
    expect(cardPrice(promo)).toEqual({ from: false, price: 12000, strike: 15000 });
  });

  it("baris varian: Hot / Cold, Cold, atau kosong untuk Regular", () => {
    expect(variantSummary(americano)).toBe("Panas / Dingin");
    expect(variantSummary(choco)).toBe("Dingin");
    expect(variantSummary(nasi)).toBe("");
    const indomie = menu({ id: "i", name: "Indomie", variants: ["Telur", "Telur Keju", "Telur Ayam", "Telur Sosis", "Spesial"].map((label, i) => ({ id: `v${i}`, label, price: 12000 })) });
    expect(variantSummary(indomie)).toBe("5 pilihan");
  });

  it("Signature (tag) dan Unggulan (featured) berbeda; maks. dua badge", () => {
    const sig = menu({ id: "s", name: "Kopi Garage", tags: ["Signature"] });
    expect(isSignature(sig)).toBe(true);
    expect(isUnggulan(sig)).toBe(false);
    expect(isSignature(latte)).toBe(false);
    expect(isUnggulan(latte)).toBe(true);
    expect(cardBadges(menu({ id: "x", name: "X", tags: ["signature"], featured: true }), true)).toEqual(["signature", "unggulan"]);
    expect(filterByChip([sig, latte], "signature", new Set(), [])).toEqual([sig]);
    expect(filterByChip([sig, latte], "unggulan", new Set(), [])).toEqual([latte]);
  });

  it("badge utama per kartu; habis tanpa badge (pakai overlay)", () => {
    expect(cardBadge(latte, true)).toBe("unggulan");
    expect(cardBadge(americano, true)).toBe("best");
    expect(cardBadge(nasi, false)).toBe("limited");
    expect(cardBadge(habis, true)).toBeNull();
  });

  it("chip filter hanya muncul bila datanya ada (tanpa fitur palsu)", () => {
    const items = [americano, latte, choco, nasi];
    expect(availableChips(items, new Set(), [])).toEqual(["all", "unggulan"]);
    expect(availableChips(items, new Set(["a"]), ["c"])).toEqual(["all", "unggulan", "best", "favorite"]);
    expect(filterByChip(items, "best", new Set(["a"]), [])).toEqual([americano]);
    expect(filterByChip(items, "favorite", new Set(), ["c", "n"])).toEqual([choco, nasi]);
    expect(filterByChip(items, "all", new Set(), [])).toBe(items);
  });

  it("foto ubin kategori = menu pertama yang punya foto asli", () => {
    expect(categoryPhoto([americano, choco], "Non-Coffee")).toBe(choco);
    expect(categoryPhoto([americano, choco], "Coffee")).toBeNull();
  });

  it("favorit: ketuk lagi = hapus, terbaru di depan", () => {
    expect(toggleFavoriteIds([], "a")).toEqual(["a"]);
    expect(toggleFavoriteIds(["a"], "b")).toEqual(["b", "a"]);
    expect(toggleFavoriteIds(["b", "a"], "b")).toEqual(["a"]);
  });

  it("Daftar Pilihan tersimpan dipulihkan hanya untuk menu & varian yang masih ada", () => {
    const menuNow = [americano, nasi, habis];
    const saved = {
      cart: { "a::cold": 2, "a::gone": 1, "n::regular": 1.5, "h::regular": 1, "event:x::b": 1, "zzz::regular": 3, "n::regular ": 1 },
      notes: { "a::cold": "less ice", "h::regular": "x" },
    };
    expect(restoreCart(saved, menuNow)).toEqual({ cart: { "a::cold": 2 }, notes: { "a::cold": "less ice" } });
    expect(restoreCart({ cart: { "a::hot": 500 } }, menuNow)?.cart).toEqual({ "a::hot": 99 });
    expect(restoreCart("rusak", menuNow)).toBeNull();
    expect(restoreCart({ cart: {} }, menuNow)).toBeNull();
  });

  it("QR Tunjukkan ke Waiter: daftar bolak-balik utuh, tanpa harga, menu hilang dibuang", () => {
    const payload = encodeDaftar({ "a::cold": 2, "n::regular": 1, "event:x::b": 1 }, { "a::cold": "es sedikit — tanpa gula" });
    expect(payload).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(payload.includes("15000")).toBe(false);
    expect(decodeDaftar(payload, [americano, nasi])).toEqual({
      cart: { "a::cold": 2, "n::regular": 1 },
      notes: { "a::cold": "es sedikit — tanpa gula" },
    });
    expect(decodeDaftar(payload, [nasi])).toEqual({ cart: { "n::regular": 1 }, notes: {} });
    expect(decodeDaftar("%%%rusak", [nasi])).toBeNull();
  });
});

describe("contoh catatan Quick View", () => {
  it("minuman dan makanan mendapat contoh yang berbeda", () => {
    expect(notePlaceholder({ category: "Coffee" })).toMatch(/es|shot|sugar/);
    expect(notePlaceholder({ category: "Makanan" })).toMatch(/pedas/);
    expect(notePlaceholder({ category: "Makanan" })).not.toMatch(/es,|shot/);
    expect(notePlaceholder({ category: "Minuman Botol" })).not.toMatch(/pedas|shot/);
  });
});

describe("tombol utama hero", () => {
  it("mengikuti mode outlet dan status buka", () => {
    expect(heroCtaLabel({ waiterList: false, orderingOpen: true })).toBe("Pesan Sekarang");
    expect(heroCtaLabel({ waiterList: false, orderingOpen: false })).toBe("Lihat Menu");
    expect(heroCtaLabel({ waiterList: true, orderingOpen: true })).toBe("Pilih Menu");
    expect(heroCtaLabel({ waiterList: false, orderingOpen: true, staff: true })).toBe("Pesankan Menu");
  });
});


it("pencarian lintas nama dan varian tidak tergantung urutan atau tanda hubung", () => {
  const index = menuSearchIndex([latte, choco, nasi, habis]);
  expect(searchMenu(index, " COLD   latte ")).toEqual([latte]);
  expect(searchMenu(index, "non coffee")).toEqual([choco]);
  expect(searchMenu(index, "goreng nasi")).toEqual([nasi]);
  expect(searchMenu(index, "habis")).toEqual([habis]);
  expect(searchMenu(index, "latte nasi")).toEqual([]);
  expect(searchMenu(index, "---")).toEqual([]);
});

it("pencarian bahasa pelanggan mengenali suhu tanpa mencampur kopi dan non-kopi", () => {
  const index = menuSearchIndex([latte, choco, nasi]);
  expect(searchMenu(index, "es latte")).toEqual([latte]);
  expect(searchMenu(index, "latte panas")).toEqual([latte]);
  expect(searchMenu(index, "choco dingin")).toEqual([choco]);
  expect(searchMenu(index, "kopi")).toEqual([latte]);
  expect(searchMenu(index, "coffee")).toEqual([latte]);
  expect(searchMenu(index, "non kopi")).toEqual([choco]);
  expect(searchMenu(index, "espresso")).toEqual([]);
  expect(searchMenu(index, "nasi es")).toEqual([]);
});

it("memilih suhu hanya jika satu varian cocok dan tersedia", () => {
  expect(matchingTemperatureVariant(latte, "es latte")).toBe("cold");
  expect(matchingTemperatureVariant(latte, "panas latte")).toBe("hot");
  expect(matchingTemperatureVariant(latte, "latte")).toBeUndefined();
  expect(matchingTemperatureVariant(latte, "panas dingin")).toBeUndefined();
  expect(matchingTemperatureVariant({ ...latte, variants: [...latte.variants, { id: "large", label: "Cold Large", price: 20000 }] }, "dingin")).toBeUndefined();
  const unavailable = { ...latte.variants[1], eventUnavailable: "quota" };
  expect(matchingTemperatureVariant({ ...latte, variants: [latte.variants[0], unavailable] }, "es")).toBeUndefined();
});

it("harga hasil pencarian sesuai suhu, termasuk promo dan harga coret", () => {
  expect(cardPrice(latte, "cold")).toEqual({ from: false, price: 20000, strike: null });
  expect(cardPrice(latte, "hot")).toEqual({ from: false, price: 18000, strike: null });
  expect(cardPrice({ ...latte, promoActive: true, promoPrice: 17000 }, "cold")).toEqual({ from: false, price: 17000, strike: 20000 });
  expect(cardPrice(latte, "missing")).toEqual(cardPrice(latte));
});

it("foto menu mengikuti suhu tanpa mengganti foto yang diunggah outlet", () => {
  const item = { ...latte, id: "bar-gula-aren", imageUrl: "/menu-photos/bar-gula-aren.webp" };
  expect(variantPhoto(item, "hot")).toMatchObject({ side: "left" });
  expect(variantPhoto(item, "cold")).toMatchObject({ side: "right" });
  expect(variantPhoto(item)).toBeNull();
  expect(variantPhoto({ ...item, imageUrl: "/outlet/baru.webp" }, "hot")).toBeNull();
  const matcha = { ...latte, id: "bar-matcha", imageUrl: "/menu-photos/bar-matcha.webp" };
  expect(variantPhoto(matcha, "hot")).toEqual({ placeholder: "Panas" });
  expect(variantPhoto(matcha, "cold")).toBeNull();
});

it("nama produk yang sama dengan pencarian tampil sebelum kecocokan kategori", () => {
  const spanish = { ...latte, id: "spanish", name: "Spanish Latte" };
  const index = menuSearchIndex([spanish, latte]);
  expect(searchMenu(index, "es coffee latte")).toEqual([latte, spanish]);
  expect(searchMenu(index, "latte")).toEqual([spanish, latte]);
});

it("nama singkat di katalog outlet didahulukan setelah nama lengkap", () => {
  const plain = { ...latte, id: "plain", name: "Latte" };
  const flavored = { ...latte, id: "flavored", name: "Butterscotch Latte" };
  const index = menuSearchIndex([flavored, plain]);
  expect(searchMenu(index, "es coffee latte")).toEqual([plain, flavored]);
  expect(searchMenu(index, "latte kopi dingin")).toEqual([plain, flavored]);
  expect(searchMenu(menuSearchIndex([flavored, plain, latte]), "es coffee latte")).toEqual([latte, plain, flavored]);
});

it("produk habis tetap bisa dicari sesudah alternatif yang tersedia", () => {
  const empty = { ...latte, stock: "sold_out" as const };
  const other = { ...latte, id: "vanilla", name: "Vanilla Latte" };
  expect(searchMenu(menuSearchIndex([empty, other]), "coffee latte")).toEqual([other, empty]);
});

describe("pendamping checkout", () => {
  const fries = menu({ id: "f", category: "Cemilan", name: "Kentang" });
  const cake = menu({ id: "k", category: "Camilan", name: "Kue" });
  const toast = menu({ id: "t", category: "Cemilan", name: "Roti" });

  it("menawarkan maksimal dua camilan, mengutamakan promo aktif lalu terlaris", () => {
    const promo = { ...cake, promoActive: true, promoPrice: 9000 };
    const catalog = [fries, promo, toast, nasi];
    expect(checkoutPairings(catalog, [latte], new Set(["t"]))).toEqual([promo, toast]);
    expect(catalog[0]).toBe(fries);
  });

  it("menawarkan minuman untuk makanan, berhenti setelah pasangan lengkap", () => {
    expect(checkoutPairings([choco, fries], [nasi], new Set())).toEqual([choco]);
    for (const cart of [[], [latte, fries], [nasi, choco], [habis], [{ ...latte, category: "Rokok" }]]) {
      expect(checkoutPairings([fries, choco], cart, new Set())).toEqual([]);
    }
  });

  it("memasangkan kopi dengan satu cookies dan satu camilan, serta makanan dengan teh", () => {
    const cookie = menu({ id: "cookie", category: "Cookies", name: "Dark Charm" });
    const cookie2 = { ...cookie, id: "second", name: "Choco Kiss" };
    const tea = menu({ id: "tea", category: "Non-Coffee", name: "Peach Tea" });
    const ice = { ...tea, id: "ice", name: "Es kosong" };
    expect(checkoutPairings([fries, cookie, cookie2], [latte], new Set())).toEqual([cookie, fries]);
    const dimsum = menu({ id: "dim", category: "Dimsum", menuGroup: "Dapur", name: "Bola Udang" });
    expect(checkoutPairings([ice, choco, tea], [dimsum], new Set())).toEqual([tea, choco]);
  });

  it("hanya menawarkan item reguler yang bisa langsung ditambahkan", () => {
    const blocked: Partial<MenuItem>[] = [
      { stock: "sold_out" }, { stock: "limited" }, { status: "archived" }, { showInDigitalMenu: false },
      { partner: { name: "Mitra", label: null } }, { productType: "bundle" }, { id: "event:1" },
      { variants: [] }, { variants: latte.variants }, { variants: [{ ...fries.variants[0], price: 0 }] },
    ];
    const catalog = blocked.map((overrides, i) => ({ ...fries, id: String(i), ...overrides }));
    expect(checkoutPairings([...catalog, fries], [latte], new Set())).toEqual([fries]);
  });
});
