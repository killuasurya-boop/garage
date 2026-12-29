import { expect, test } from "@playwright/test";

import { failOnPageErrors } from "./helpers";

// Menu digital V3 F5 (uji penerimaan #28): tablet 768×1024 — QR umum → pilih tipe → menu (tanpa kode meja sejak
// Owner 1 Des 2026; meja dipilih di checkout), tanpa overflow.
test("Menu digital di tablet 768: QR umum, Makan di Tempat, langsung ke menu tanpa overflow", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1366", "viewport tablet diatur manual");
  const assertNoErrors = failOnPageErrors(page);
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/order?source=qr");
  await page.getByTestId("welcome-start").click({ timeout: 90_000 });
  await expect(page.getByTestId("order-landing")).toBeVisible({ timeout: 30_000 });
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await noOverflow()).toBeLessThanOrEqual(1);
  await page.getByTestId("order-type-dine-in").click();
  await expect(page.getByRole("button", { name: /^Tambah / }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("table-access-entry")).toHaveCount(0);
  await expect(page.getByTestId("table-picker")).toHaveCount(0);
  expect(await noOverflow()).toBeLessThanOrEqual(1);
  if (process.env.V3_SHOTS) await page.screenshot({ path: `${process.env.V3_SHOTS}/tablet-menu.png` });
  assertNoErrors();
});

test("Navigasi menu setelah mencari dan menambah pesanan @mobile", async ({ page }, info) => {
  const assertNoErrors = failOnPageErrors(page);
  await page.goto("/order?source=qr");
  await page.getByTestId("welcome-start").click({ timeout: 90_000 });
  await page.getByTestId("order-type-takeaway").click();
  const search = page.getByRole("searchbox", { name: "Cari menu", exact: true });
  await page.getByRole("button", { name: "Semua kategori", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Coffee/ }).click();
  await expect(page.locator("#menu-coffee")).toBeInViewport();
  await expect(search).toBeInViewport();

  await search.fill("indomie");
  await expect(page.getByRole("button", { name: "Tambah Indomie Kuah" }).first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Filter menu" })).toHaveCount(0);
  const desktop = info.project.name === "desktop-1366";
  await page.getByRole("button", { name: desktop ? "Favorit Saya" : "Favorit", exact: true }).first().click();
  await expect(search).toHaveValue("");
  await expect(page.getByText("Belum ada favorit", { exact: true })).toBeVisible();

  await search.fill("zzzzqq");
  await expect(page.getByText("Menu tidak ditemukan", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Hapus pencarian" }).first().click();
  await expect(search).toBeFocused();
  await page.getByRole("navigation", { name: "Kategori menu" }).getByText("Makanan", { exact: true }).click();
  await page.getByRole("button", { name: "Tambah Indomie Kuah" }).first().click();
  await expect(page.getByRole("button", { name: "Kurangi Indomie Kuah" }).first()).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  assertNoErrors();
});

test("Pelanggan bisa memilih varian dan meninjau pesanan tanpa mengirim @mobile", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-390", "Menguji bilah pesanan di HP");
  const assertNoErrors = failOnPageErrors(page);
  // Simulasi jam buka saja. Jangan kirim transaksi atau ubah status kasir.
  await page.route("**/api/customer/ordering-status*", (route) => route.fulfill({ json: { data: { open: true } } }));
  await page.goto("/order?source=qr");
  await page.getByTestId("welcome-start").click({ timeout: 90_000 });
  await page.getByTestId("order-type-takeaway").click();
  const search = page.getByRole("searchbox", { name: "Cari menu", exact: true });
  await search.fill("kuah indomie");
  await page.getByRole("button", { name: "Simpan Indomie Kuah ke Favorit" }).click();
  await expect(page.getByRole("button", { name: "Hapus Indomie Kuah dari Favorit" })).toBeVisible();
  await page.getByRole("button", { name: "Tambah Indomie Kuah" }).click();
  const bar = page.getByTestId("cart-bar");
  await expect(bar.getByRole("button")).toHaveAccessibleName(/1 item/);
  await search.fill("burger garage");
  await page.getByRole("button", { name: "Pilih varian Burger Garage" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^Telur Keju Rp/ }).click();
  await dialog.getByRole("button", { name: "Tambah jumlah" }).click();
  await dialog.getByRole("button", { name: /^Tambah .*Rp/ }).click();
  await expect(bar.getByRole("button")).toHaveAccessibleName(/3 item/);
  await bar.getByRole("button").click();
  await expect(dialog.getByText(/Telur Keju/).first()).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Kirim pesanan" })).toHaveCount(0);
  await expect(dialog.getByText("Estimasi · 3 item")).toBeVisible();
  const total = dialog.locator('p[aria-live="polite"]');
  const initialTotal = await total.innerText();
  await expect.poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  if (process.env.V3_SHOTS) await page.screenshot({
    path: `${process.env.V3_SHOTS}/checkout-mobile.png`,
    style: "nextjs-portal { display: none }",
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: /^Kurangi Burger Garage/ }).click();
  await expect(dialog.getByText("Estimasi · 2 item")).toBeVisible();
  await expect(total).not.toHaveText(initialTotal);
  await dialog.getByRole("button", { name: /^Tambah Burger Garage/ }).click();
  await expect(total).toHaveText(initialTotal);
  await dialog.getByRole("button", { name: /^Tambah catatan untuk Indomie Kuah/ }).click();
  const note = dialog.getByRole("textbox", { name: /^Catatan Indomie Kuah/ });
  await note.fill("Tanpa bawang");
  await dialog.getByRole("button", { name: "Tambah menu", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await bar.getByRole("button").click();
  await expect(note).toHaveValue("Tanpa bawang");
  await expect(total).toHaveText(initialTotal);
  await dialog.getByRole("button", { name: "Isi nama" }).click();
  await expect(page.locator("#checkout-name")).toBeFocused();
  await page.locator("#checkout-name").fill("Tamu");
  await dialog.getByRole("button", { name: "Pilih cara bayar" }).click();
  await expect(page.locator("#checkout-payment")).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Kirim pesanan" })).toHaveCount(0);
  await page.locator("#checkout-payment").click();
  await expect(dialog.getByRole("button", { name: "Kirim pesanan" })).toBeEnabled();
  assertNoErrors();
});

test("Kata panas memilih varian awal tanpa langsung menambah pesanan @mobile", async ({ page }) => {
  const assertNoErrors = failOnPageErrors(page);
  await page.goto("/order?source=qr");
  await page.getByTestId("welcome-start").click({ timeout: 90_000 });
  await page.getByTestId("order-type-takeaway").click();
  await page.getByRole("searchbox", { name: "Cari menu", exact: true }).fill("gula aren panas");
  const product = page.locator("article").filter({ has: page.getByRole("heading", { name: "Gula Aren", exact: true }) });
  await expect(product.getByRole("img", { name: "Gula Aren · Panas" })).toBeVisible();
  await product.getByRole("button", { name: /^(Pilih varian|Tambah) Gula Aren$/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: /^Panas / })).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => dialog.getByRole("img", { name: "Gula Aren · Panas" }).evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await dialog.getByRole("radio", { name: /^Dingin / }).click();
  await expect(dialog.getByRole("img", { name: "Gula Aren · Dingin" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: /^Dingin / })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cart-bar")).toHaveCount(0);
  const search = page.getByRole("searchbox", { name: "Cari menu", exact: true });
  const latte = page.locator("article").filter({ has: page.getByRole("heading", { name: "Coffee Latte", exact: true }) });
  await search.fill("es coffee latte");
  await expect(page.locator("article.gm5-card h3").first()).toHaveText("Coffee Latte");
  await expect(latte).toContainText(/Rp\s*20\.000/);
  await search.fill("coffee latte panas");
  await expect(latte).toContainText(/Rp\s*18\.000/);
  assertNoErrors();
});

test("Saran pendamping opsional memakai harga katalog dan bisa dibatalkan @mobile", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-390", "Bilah pesanan di HP");
  const assertNoErrors = failOnPageErrors(page);
  await page.route("**/api/customer/ordering-status*", (route) => route.fulfill({ json: { data: { open: true } } }));
  await page.goto("/order?source=qr");
  await page.getByTestId("welcome-start").click({ timeout: 90_000 });
  await page.getByTestId("order-type-takeaway").click();
  await page.getByRole("searchbox", { name: "Cari menu", exact: true }).fill("es coffee latte");
  await page.getByRole("button", { name: "Pilih varian Coffee Latte", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Tambah .*Rp/ }).click();
  await page.getByTestId("cart-bar").getByRole("button").click();
  const suggestions = dialog.getByTestId("checkout-pairings");
  const buttons = suggestions.getByRole("button");
  await expect(buttons).toHaveCount(2);
  await expect(dialog.getByText("Estimasi · 1 item")).toBeVisible();
  await expect.poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  if (process.env.V3_SHOTS) await page.screenshot({
    path: `${process.env.V3_SHOTS}/checkout-pairings.png`,
    style: "nextjs-portal { display: none }",
    animations: "disabled",
  });
  const summary = suggestions.locator("summary");
  await summary.click();
  await expect(buttons.first()).toBeHidden();
  await summary.click();
  const first = suggestions.getByRole("listitem").first();
  const name = await first.locator("p").first().innerText();
  const amount = (value: string) => Number(value.replace(/\D/g, ""));
  const price = amount(await first.locator("p").last().innerText());
  const subtotal = dialog.getByText("Subtotal", { exact: true }).locator("..").locator("strong");
  const before = amount(await subtotal.innerText());
  await buttons.first().click();
  await expect(suggestions).toHaveCount(0);
  await expect(dialog.getByText("Estimasi · 2 item")).toBeVisible();
  await expect.poll(async () => amount(await subtotal.innerText())).toBe(before + price);
  await dialog.getByRole("button", { name: `Kurangi ${name}` }).click();
  await expect.poll(async () => amount(await subtotal.innerText())).toBe(before);
  await expect(buttons).toHaveCount(2);
  assertNoErrors();
});

test("Pesan lagi meninjau varian, menyaring stok, dan tidak langsung mengirim @mobile", async ({ page }) => {
  const assertNoErrors = failOnPageErrors(page);
  const key = "garage:reorder:v1:main:guest";
  await page.addInitScript((storageKey) => {
    localStorage.setItem(storageKey, JSON.stringify({
      "bar-coffee-latte::hot": 2, "makanan-indomie-kuah::regular": 1, "removed::old": 1,
    }));
  }, key);
  await page.goto("/order?source=qr");
  await page.getByTestId("welcome-start").click({ timeout: 90_000 });
  await page.getByTestId("order-type-takeaway").click();
  const repeat = page.getByTestId("reorder");
  await repeat.locator("summary").click();
  await expect(repeat).toContainText(/3 item · Rp\s*48\.000/);
  await expect(repeat).toContainText("Panas");
  await expect(repeat).toContainText("1 pilihan tidak tersedia");
  const restore = repeat.getByRole("button", { name: "Tambah 3 item" });
  await expect.poll(() => restore.evaluate((button) => button.getBoundingClientRect().bottom <= window.innerHeight - 80)).toBe(true);
  await repeat.locator("img").evaluateAll((images) => Promise.allSettled(images.map((image) => (image as HTMLImageElement).decode())));
  await expect(page.getByTestId("cart-bar")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  if (process.env.V3_SHOTS) await page.screenshot({
    path: `${process.env.V3_SHOTS}/reorder-${page.viewportSize()?.width}.png`,
    style: "nextjs-portal { display: none }", animations: "disabled",
  });
  await restore.click();
  await expect(repeat).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if ((page.viewportSize()?.width ?? 0) < 1024) {
    const bar = page.getByTestId("cart-bar").getByRole("button");
    await expect(bar).toHaveAccessibleName(/3 item/);
    await bar.click();
    await expect(page.getByRole("dialog")).toContainText("Panas");
  }
  assertNoErrors();
});

test("AYA hanya muncul atas permintaan dan tidak menutupi Pesan lagi @mobile", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-390", "Bantuan dalam alur menu HP dan tablet");
  const assertNoErrors = failOnPageErrors(page);
  await page.addInitScript(() => {
    localStorage.setItem("garage:reorder:v1:main:guest", JSON.stringify({ "bar-coffee-latte::cold": 1 }));
  });
  await page.goto("/order?source=qr");
  await page.getByTestId("welcome-start").click({ timeout: 90_000 });
  await page.getByTestId("order-type-takeaway").click();
  const repeat = page.getByTestId("reorder");
  await repeat.locator("summary").click();
  // Sapaan lama memiliki timer 900 ms yang menimpa pratinjau yang sudah dibuka.
  await page.waitForTimeout(1200);
  await expect(page.locator(".aya-pet")).toHaveCount(0);
  const restore = repeat.getByRole("button", { name: "Tambah 1 item" });
  await restore.click({ trial: true });
  if (process.env.V3_SHOTS) await page.screenshot({
    path: `${process.env.V3_SHOTS}/aya-menu-${page.viewportSize()?.width}.png`,
    style: "nextjs-portal { display: none }", animations: "disabled",
  });
  const toggle = page.getByRole("button", { name: "Bantuan AYA", exact: true });
  await toggle.click();
  const help = page.getByRole("region", { name: "Bantuan AYA" });
  await expect(help).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await help.getByRole("button", { name: "Tanya Aya", exact: true }).click();
  const chat = page.getByRole("dialog", { name: "Tanya AYA" });
  await expect(chat).toBeVisible();
  await chat.getByRole("button", { name: "Minimalkan AYA" }).click();
  await expect(page.locator(".gm5-aya-mini")).toHaveCount(0);
  await page.getByRole("button", { name: "Buka lagi percakapan AYA" }).click();
  await chat.getByRole("button", { name: "Tutup AYA" }).click();
  await toggle.click();
  await help.getByRole("button", { name: "Cara pesan" }).click();
  await page.getByRole("button", { name: "Tutup panduan Aya" }).click();
  await expect(page.locator(".aya-pet")).toHaveCount(0);
  await restore.click();
  await expect(page.getByTestId("cart-bar")).toBeVisible();
  assertNoErrors();
});
