import { expect, test, type Browser } from "@playwright/test";

import { failOnPageErrors, login } from "./helpers";

// Owner 1 Des 2026: tanpa kode meja (setting `tableAccessRequired` bawaan mati). Dine-in → langsung ke menu; meja dipilih
// di checkout (Nama → Meja → Catatan → Pembayaran). Pembayaran QRIS / Transfer bank / DANA, lalu "Kirim bukti ke
// WhatsApp" dengan detail order terisi otomatis. Alur kode meja (setting dinyalakan) ada di e2e/table-access.spec.ts.

/** Pesanan pelanggan butuh shift kasir terbuka. */
async function ensureShiftOpen(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  try {
    await login(page, "kasir2@garage.id");
    const surface = page.locator("section.cashier-pos-surface[data-pos-v6]");
    const start = page.getByRole("button", { name: "Mulai Shift Kasir" });
    await expect(start.or(surface)).toBeVisible({ timeout: 90_000 });
    if (await start.isVisible().catch(() => false)) {
      await start.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Rp 100.000" }).click();
      await dialog.getByRole("button", { name: "Mulai Shift & Buka POS" }).click();
    }
    await expect(surface).toBeVisible({ timeout: 90_000 });
  } finally {
    await context.close();
  }
}

test("Tanpa kode meja: menu → checkout (nama, meja, catatan, DANA) → WhatsApp terisi detail pesanan @mobile", async ({ page, browser }) => {
  test.setTimeout(300_000);
  await ensureShiftOpen(browser);
  const assertNoErrors = failOnPageErrors(page);
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem("garage:menu-welcome:v1", "1");
    } catch {
      /* abaikan */
    }
  });
  await page.goto("/order");
  await page.getByTestId("order-type-dine-in").click({ timeout: 90_000 });
  // Tidak ada layar kode meja maupun pemilih meja sebelum menu.
  await expect(page.getByTestId("table-access-entry")).toHaveCount(0);
  await expect(page.getByTestId("table-picker")).toHaveCount(0);

  const add = page.getByRole("button", { name: /^Tambah / }).first();
  await expect(add).toBeVisible({ timeout: 60_000 });
  const viewport = page.viewportSize();
  if (viewport && viewport.width < 1024) {
    // Arah A "Menu Dulu" (Owner 2 Des 2026): di HP minimal 3 baris menu terlihat di layar pertama, tanpa scroll.
    const visibleRows = await page.locator("article.gm5-row").evaluateAll(
      (rows) => rows.filter((row) => { const box = row.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight; }).length,
    );
    expect(visibleRows).toBeGreaterThanOrEqual(3);
  }
  await add.click();
  // HP: bilah "Lihat pesanan" langsung ke checkout. Desktop: tombol Checkout di panel Daftar Pilihan.
  const cartBar = page.getByTestId("cart-bar");
  if (await cartBar.isVisible().catch(() => false)) {
    await expect(cartBar).toContainText("Lihat pesanan");
    await cartBar.getByRole("button").click();
  } else {
    await page.getByRole("button", { name: /Checkout/ }).filter({ visible: true }).last().click();
  }

  const tableField = page.getByTestId("checkout-table");
  await expect(tableField).toBeVisible({ timeout: 30_000 });
  await expect(tableField).toContainText("Belum pilih meja");
  await page.getByPlaceholder("Nama untuk dipanggil").fill("Rina E2E");

  // Pilih meja dari checkout → pemilih meja (checkout ditutup sementara) → konfirmasi → kembali ke checkout.
  await page.getByTestId("checkout-pick-table").click();
  const picker = page.getByTestId("table-picker");
  await expect(picker).toBeVisible({ timeout: 30_000 });
  // Meja kosong (meja yang sudah dipakai tes lain membuka lembar "gabung", bukan konfirmasi).
  await picker.locator('[data-testid^="table-card-"][aria-label*="Kosong"]:not([disabled])').first().click();
  await page.getByTestId("table-confirm-sheet").getByRole("button").first().click();
  await expect(picker).toHaveCount(0, { timeout: 30_000 });
  await expect(tableField).toBeVisible({ timeout: 30_000 });
  await expect(tableField).toContainText(/Meja \d+/);

  await page.getByPlaceholder("Contoh: tidak pedas, gula sedikit").fill("Es sedikit");
  // Metode bayar menu digital: QRIS, Transfer bank, DANA (dari Pengaturan → Rekening), tanpa Tunai.
  const methods = page.getByRole("radiogroup", { name: "Metode pembayaran" });
  await expect(methods.getByRole("radio", { name: /QRIS/ })).toBeVisible();
  await expect(methods.getByRole("radio", { name: /Transfer bank/ })).toBeVisible();
  await expect(methods.getByRole("radio", { name: /Tunai/ })).toHaveCount(0);
  // Pembayaran wajib dipilih tamu sendiri: belum ada yang terpilih → tombol kirim belum tampil dengan alasan jelas.
  await expect(methods.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Kirim pesanan" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pilih cara bayar", exact: true })).toBeVisible();
  await methods.getByRole("radio", { name: /DANA/ }).click();
  await expect(page.getByTestId("ewallet-account-card")).toContainText("DANA");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  if (process.env.V3_SHOTS) await page.screenshot({ path: `${process.env.V3_SHOTS}/checkout-dana.png` });

  await page.getByRole("button", { name: "Kirim pesanan" }).click();
  // Layar hasil: tujuan bayar DANA + tombol WhatsApp dengan pesan berisi nama, meja, item, catatan, total.
  await expect(page.getByTestId("pay-to-card")).toContainText("DANA", { timeout: 60_000 });
  // Hanya kunci produk + varian dan jumlah. Riwayat tidak muncul saat pesanan masih aktif.
  const repeatKey = "garage:reorder:v1:main:guest";
  const saved = await page.evaluate((key) => localStorage.getItem(key), repeatKey);
  expect(saved).toBeTruthy();
  expect(Object.values(JSON.parse(saved!))).toEqual([1]);
  await expect(page.getByTestId("reorder")).toHaveCount(0);
  const wa = page.getByTestId("garage-wa-notice");
  await expect(wa).toContainText("Kirim bukti ke WhatsApp");
  const text = decodeURIComponent(((await wa.getAttribute("href")) ?? "").split("text=")[1] ?? "");
  expect(text).toContain("Nama: Rina E2E");
  expect(text).toMatch(/Meja: Meja \d+/);
  expect(text).toContain("Pesanan:");
  expect(text).toContain("Catatan: Es sedikit");
  expect(text).toMatch(/Metode: DANA \(DANA \d+\)/);
  // Tombol WA juga mencatat "bukti dikirim" (supaya tidak ditolak otomatis); halaman wa.me sendiri tidak diuji.
  await page.context().route(/wa\.me|whatsapp\.com/, (route) => route.fulfill({ status: 200, body: "ok" }));
  const proofSaved = page.waitForResponse((res) => res.url().includes("/api/customer/orders/proof-whatsapp") && res.ok());
  const popup = page.waitForEvent("popup");
  await wa.click();
  await proofSaved;
  await (await popup).close();
  await expect(page.getByTestId("wa-proof-sent")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  if (process.env.V3_SHOTS) {
    await page.getByTestId("pay-to-card").locator("xpath=ancestor::section[1]").screenshot({ path: `${process.env.V3_SHOTS}/result-dana.png` });
  }
  // Simulasi kunjungan baru setelah pelacakan selesai di perangkat uji.
  await page.evaluate(() => localStorage.removeItem("garage:trackedOrder"));
  await page.goto("/order");
  await page.getByTestId("order-type-takeaway").click();
  const repeat = page.getByTestId("reorder");
  await repeat.locator("summary").click();
  await repeat.getByRole("button", { name: "Hapus riwayat" }).click();
  await expect(repeat).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), repeatKey)).toBeNull();
  assertNoErrors();
});
