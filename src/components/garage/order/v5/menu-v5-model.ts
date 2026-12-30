// Aturan tampilan Menu V5 yang murni (tanpa React) — dipakai kartu, hero, ubin & filter, dan diuji di
// menu-v5-model.test.ts. Semua teks dan angka berasal dari data menu, tidak pernah dari gambar referensi.
import { menuGroupForCategory, type MenuItem } from "@/lib/garage-api-types";

import { itemHasPromo, itemMinBasePrice, itemMinPrice, variantPrice } from "../order-ui";

// Nama, kategori dan varian dapat diketik dalam urutan apa pun.
function searchWords(text: string) {
  return text.toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\bnon ?(kopi|coffee)\b/g, "noncoffee")
    .replace(/\bkopi\b/g, "coffee")
    .replace(/\b(es|ice|iced|dingin)\b/g, "cold")
    .replace(/\bpanas\b/g, "hot")
    .trim()
    .split(" ")
    .filter(Boolean);
}

export function menuSearchIndex(items: MenuItem[]) {
  return items.map((item) => ({
    item,
    name: searchWords(item.name).join(" "),
    words: searchWords([
      item.name, item.category, item.section, item.description,
      ...item.tags, ...item.variants.map((variant) => variant.label),
    ].join(" ")),
  }));
}

// Kata ini harus utuh. Misalnya "coffee" bukan "noncoffee", dan "hot" bukan "shot".
const exactWords = new Set(["hot", "cold", "coffee", "noncoffee"]);

export function availableFirst(a: MenuItem, b: MenuItem) {
  return Number(Boolean(a.partner)) - Number(Boolean(b.partner)) || Number(a.stock === "sold_out") - Number(b.stock === "sold_out");
}

export function searchMenu(index: ReturnType<typeof menuSearchIndex>, query: string) {
  const terms = searchWords(query);
  if (!terms.length) return [];
  const nameTerms = terms.filter((term) => term !== "hot" && term !== "cold");
  const productName = nameTerms.join(" ");
  // Outlet bisa menamai produk "Latte" dan hanya mencantumkan "Coffee" di kategori.
  const shortName = nameTerms.filter((term) => term !== "coffee" && term !== "noncoffee").join(" ");
  const rank = (name: string) => {
    if (name === productName) return 2;
    return shortName && name === shortName ? 1 : 0;
  };
  const matches = index.filter(({ words }) => terms.every((term) => exactWords.has(term)
    ? words.includes(term)
    : words.some((word) => word.includes(term))
  ));
  // Pertahankan urutan katalog untuk hasil lain.
  return matches
    .sort((a, b) => availableFirst(a.item, b.item) || rank(b.name) - rank(a.name))
    .map(({ item }) => item);
}

export function matchingTemperatureVariant(item: MenuItem, query: string) {
  if (!query || item.stock === "sold_out" || item.variants.length < 2) return;
  const words = searchWords(query);
  if (words.includes("hot") === words.includes("cold")) return;
  const temperature = words.includes("hot") ? "hot" : "cold";
  const matches = item.variants.filter((variant) =>
    !("eventUnavailable" in variant && variant.eventUnavailable) &&
    searchWords(variant.label).includes(temperature)
  );
  return matches.length === 1 ? matches[0].id : undefined;
}

/** Contoh catatan yang cocok dengan jenis menu (minuman ≠ makanan). */
export function notePlaceholder(item: Pick<MenuItem, "category" | "menuGroup">) {
  const group = menuGroupForCategory(item.category, item.menuGroup);
  if (group === "Bar") return "Contoh: less sugar, tanpa es, extra shot…";
  if (group === "Dapur") return "Contoh: tidak pedas, tanpa sayur, sambal pisah…";
  return "Contoh: yang dingin, tanpa sedotan…";
}

/** Label tombol utama hero sesuai mode outlet: pesan sendiri & buka → "Pesan Sekarang". */
export function heroCtaLabel({ waiterList, orderingOpen, staff = false }: { waiterList: boolean; orderingOpen: boolean; staff?: boolean }) {
  if (waiterList) return "Pilih Menu";
  if (staff) return "Pesankan Menu";
  return orderingOpen ? "Pesan Sekarang" : "Lihat Menu";
}

export type MenuChip = "all" | "signature" | "unggulan" | "best" | "promo" | "favorite";

export const CHIP_LABEL: Record<MenuChip, string> = {
  all: "Semua",
  signature: "Signature",
  unggulan: "Unggulan",
  best: "Best Seller",
  promo: "Promo",
  favorite: "Favorit Saya",
};

/** Harga kartu: "mulai" hanya bila harga varian berbeda (keputusan Owner 4 Nov 2026). */
export function cardPrice(item: MenuItem, variantId?: string): { from: boolean; price: number; strike: number | null } {
  const selected = item.variants.find((variant) => variant.id === variantId);
  if (selected) {
    const price = variantPrice(item, selected);
    return { from: false, price, strike: price < selected.price ? selected.price : null };
  }
  const prices = new Set(item.variants.map((variant) => variantPrice(item, variant)));
  const price = itemMinPrice(item);
  return {
    from: prices.size > 1,
    price,
    strike: itemHasPromo(item) ? itemMinBasePrice(item) : null,
  };
}

const PLAIN_VARIANT = /^(regular|reguler|biasa|default|all)$/i;

/** Hanya terjemahkan label suhu tunggal, pertahankan nama produk seperti "Cold Brew". */
export function displayVariantLabel(label: string) {
  if (/^hot$/i.test(label.trim())) return "Panas";
  if (/^(cold|ice|iced)$/i.test(label.trim())) return "Dingin";
  return label;
}

// Aset Garage berpasangan menampilkan cangkir panas di kiri dan gelas es di kanan.
const pairedPhotos = new Map([
  ["bar-gula-aren", "coffee-gula-aren-1781195931523.webp"],
  ["bar-coffee-latte", "coffee-latte-1781195681971.webp"],
  ["bar-sanger", "coffee-sanger-1781195438003.webp"],
  ["bar-hazelnut-latte", "coffee-hazelnut-latte-1781197842288.webp"],
  ["bar-vanilla-latte", "coffee-vanilla-latte-1781196592677.webp"],
  ["bar-americano", "coffee-americano-1781194357282.webp"],
]);

type PhotoChoice = { src: string; side: "left" | "right"; label: string } | { placeholder: string };

export function variantPhoto(item: MenuItem, variantId?: string): PhotoChoice | null {
  if (!variantId || (item.imageUrl && item.imageUrl !== `/menu-photos/${item.id}.webp`)) return null;
  const variant = item.variants.find((entry) => entry.id === variantId);
  if (!variant) return null;
  const label = displayVariantLabel(variant.label);
  if (label !== "Panas" && label !== "Dingin") return null;
  const paired = pairedPhotos.get(item.id);
  if (paired) return { src: `/garage-uploads/menu/${paired}`, side: label === "Panas" ? "left" : "right", label };
  // Foto bawaan minuman dua suhu lainnya menampilkan es.
  if (label === "Panas" && item.variants.some((entry) => displayVariantLabel(entry.label) === "Dingin")) {
    return { placeholder: label };
  }
  return null;
}

/** Baris kecil di bawah nama: "Panas / Dingin", "Dingin", "8 pilihan", atau kosong untuk varian tunggal "Regular". */
export function variantSummary(item: MenuItem): string {
  const labels = item.variants.map((variant) => displayVariantLabel(variant.label.trim())).filter(Boolean);
  // Banyak varian (mis. Indomie 8 pilihan) → ringkas supaya kartu tidak memanjang; detail di pilihan varian.
  if (labels.length > 3) return `${labels.length} pilihan`;
  if (labels.length > 1) return labels.join(" / ");
  if (labels.length === 1 && !PLAIN_VARIANT.test(labels[0])) return labels[0];
  return "";
}

// Signature ≠ Unggulan (master prompt V5 §5):
// - Signature = menu khas Garage: tag produk "Signature" (Kelola Produk → tag) atau kategori/seksi bernama Signature.
// - Unggulan  = rekomendasi yang diatur admin: `featured` (tombol "Unggulan" di Kelola Menu Digital).
// - Best Seller = data penjualan nyata (bestSellerIds), bukan klaim.
const SIGNATURE = /\bsignature\b/i;

export function isSignature(item: Pick<MenuItem, "tags" | "category" | "section">) {
  return item.tags.some((tag) => SIGNATURE.test(tag)) || SIGNATURE.test(item.category) || SIGNATURE.test(item.section ?? "");
}

export function isUnggulan(item: Pick<MenuItem, "featured">) {
  return Boolean(item.featured);
}

export type CardBadge = "promo" | "signature" | "unggulan" | "best" | "limited" | "event" | null;
export type CardBadgeKind = Exclude<CardBadge, null>;

/** Maks. dua badge per kartu (foto tetap bersih). Habis memakai overlay sendiri. */
export function cardBadges(item: MenuItem, popular: boolean): CardBadgeKind[] {
  if (item.stock === "sold_out") return [];
  const list: CardBadgeKind[] = [];
  if (item.tags.includes("Menu Event")) list.push("event");
  if (itemHasPromo(item)) list.push("promo");
  if (isSignature(item)) list.push("signature");
  if (isUnggulan(item)) list.push("unggulan");
  if (popular) list.push("best");
  if (item.stock === "limited") list.push("limited");
  return list.slice(0, 2);
}

/** Badge utama (yang paling penting) — dipakai kartu ringkas. */
export function cardBadge(item: MenuItem, popular: boolean): CardBadge {
  return cardBadges(item, popular)[0] ?? null;
}

/** Filter chip: hanya chip yang punya data yang ditampilkan (tanpa chip kosong / fitur palsu). */
export function availableChips(items: MenuItem[], bestSellerIds: ReadonlySet<string>, favoriteIds: readonly string[]): MenuChip[] {
  const chips: MenuChip[] = ["all"];
  if (items.some(isSignature)) chips.push("signature");
  if (items.some(isUnggulan)) chips.push("unggulan");
  if (items.some((item) => bestSellerIds.has(item.id))) chips.push("best");
  if (items.some(itemHasPromo)) chips.push("promo");
  if (favoriteIds.length) chips.push("favorite");
  return chips;
}

export function filterByChip(
  items: MenuItem[],
  chip: MenuChip,
  bestSellerIds: ReadonlySet<string>,
  favoriteIds: readonly string[],
): MenuItem[] {
  switch (chip) {
    case "signature":
      return items.filter(isSignature);
    case "unggulan":
      return items.filter(isUnggulan);
    case "best":
      return items.filter((item) => bestSellerIds.has(item.id));
    case "promo":
      return items.filter(itemHasPromo);
    case "favorite":
      return items.filter((item) => favoriteIds.includes(item.id));
    default:
      return items;
  }
}

/** Foto perwakilan kategori untuk ubin desktop: menu pertama yang punya foto asli. */
export function categoryPhoto(items: MenuItem[], category: string): MenuItem | null {
  return items.find((item) => item.category === category && Boolean(item.imageUrl)) ?? null;
}

function pairingGroup(item: MenuItem) {
  const category = item.category.trim().toLowerCase();
  if (["cemilan", "camilan", "snack"].includes(category)) return "snack";
  if (category === "cookies") return "cookies";
  if (category === "rokok") return null;
  const group = menuGroupForCategory(item.category, item.menuGroup);
  if (category === "makanan" || group === "Dapur") return "meal";
  if (group === "Bar" || ["coffee", "non-coffee", "minuman botol", "minuman"].includes(category)) return "drink";
  return null;
}

// Jangan memilih varian atas nama pelanggan atau menawarkan paket dengan alur khusus.
export function checkoutPairings(catalog: MenuItem[], cart: MenuItem[], bestSellers: ReadonlySet<string>) {
  if (!cart.length || cart.some((item) => item.stock === "sold_out")) return [];
  const groups = cart.map(pairingGroup);
  const onlyDrinks = groups.every((group) => group === "drink");
  const onlyFood = groups.every((group) => group === "meal" || group === "snack" || group === "cookies");
  if (!onlyDrinks && !onlyFood) return [];

  // Utamakan pasangan yang relevan, lalu terlaris dan promo dalam kelompok yang sama.
  const hasCoffee = cart.some((item) => item.category.toLowerCase() === "coffee");
  const rank = (item: MenuItem) => {
    const preferred = onlyDrinks
      ? hasCoffee && pairingGroup(item) === "cookies"
      : /\b(tea|teh)\b/i.test(item.name);
    return Number(preferred) * 4 + Number(bestSellers.has(item.id)) * 2 + Number(itemHasPromo(item));
  };
  const choices = catalog.filter((item) => {
    const group = pairingGroup(item);
    if (onlyDrinks ? group !== "snack" && group !== "cookies" : group !== "drink") return false;
    if (item.stock !== "ready" || item.status === "archived" || item.showInDigitalMenu === false ||
        item.partner || item.productType === "bundle" || item.id.startsWith("event:") ||
        item.variants.length !== 1 || /^es kosong$/i.test(item.name.trim())) return false;
    const price = variantPrice(item, item.variants[0]);
    return Number.isFinite(price) && price > 0;
  }).sort((a, b) => rank(b) - rank(a));

  if (onlyDrinks && choices.length > 1) {
    const other = choices.find((item) => pairingGroup(item) !== pairingGroup(choices[0]));
    if (other) return [choices[0], other];
  }
  return choices.slice(0, 2);
}
