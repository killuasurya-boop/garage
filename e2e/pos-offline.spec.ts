import { expect, test } from "@playwright/test";

import { login } from "./helpers";

// POS Fase 4 — mode jual offline (owner 25 Nov 2026): koneksi putus → kasir tetap jual tunai dengan struk
// sementara OFF-…; koneksi kembali → penjualan terkirim otomatis sekali, banner hilang.
test.describe.configure({ mode: "serial" });

test("Offline: jual tunai saat koneksi putus, struk OFF, terkirim otomatis saat online", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop-1366", "alur kasir laptop/desktop");
  await login(page, "kasir2@garage.id");
  await expect(page).toHaveURL(/\/pos/);
  const start = page.getByRole("button", { name: "Mulai Shift Kasir" });
  await expect(start.or(page.locator("section.cashier-pos-surface[data-pos-v6]"))).toBeVisible({ timeout: 90_000 });
  if (await start.isVisible().catch(() => false)) {
    await start.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Rp 100.000" }).click();
    await dialog.getByRole("button", { name: "Mulai Shift & Buka POS" }).click();
  }
  await expect(page.locator("section.cashier-pos-surface[data-pos-v6]")).toBeVisible({ timeout: 90_000 });

  // Item satu varian (atau pilih varian pertama).
  await page.locator('.pos-v6-card[data-sold-out="false"]').first().click();
  const variant = page.getByRole("dialog").getByRole("button", { name: /Rp/ }).first();
  if (await variant.isVisible().catch(() => false)) await variant.click();
  await expect(page.locator(".pos-v6-bill-tab").first()).toContainText("Pesanan (1)");

  // Empat sinyal kembali ke tab dalam satu putaran event loop. Respons fetch
  // belum bisa diproses di antara sinyal. Tunggu bila pembacaan awal masih aktif.
  await expect.poll(async () => page.evaluate(() => {
    const paths = ["/api/customer/orders", "/api/customer/orders/insights", "/api/tables/live", "/api/kitchen/orders"];
    const counts = paths.map(() => 0);
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const index = paths.indexOf(url.pathname);
      if (index >= 0 && !url.search && (init?.method ?? "GET") === "GET") counts[index]++;
      return original.call(window, input, init);
    };
    try {
      for (let i = 0; i < 4; i++) document.dispatchEvent(new Event("visibilitychange"));
      return counts.join(",");
    } finally {
      window.fetch = original;
    }
  }), { timeout: 15_000, intervals: [500, 1000, 2000] }).toBe("1,1,1,1");

  // Aksi yang meninggalkan dokumen harus memakai penjaga yang sama dengan Back.
  const posUrl = page.url();
  await page.getByRole("button", { name: "Absen kehadiran", exact: true }).first().click();
  await expect(page.getByTestId("pos-toast")).toContainText("parkir keranjang");
  await expect(page).toHaveURL(posUrl);
  await expect(page.locator(".pos-v6-bill-tab").first()).toContainText("Pesanan (1)");

  // Kiosk Back tidak membuang keranjang. Dua reload sebelum kasir menekan Pulihkan
  // tidak boleh menghilangkan tawaran atau menambah produk dua kali.
  await page.evaluate(() => history.back());
  await expect(page.locator(".pos-v6-bill-tab").first()).toContainText("Pesanan (1)");
  const restore = page.getByRole("button", { name: "Pulihkan", exact: true });
  for (let i = 0; i < 2; i++) {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(restore).toBeVisible({ timeout: 60000 });
  }
  await restore.click();
  await expect(restore).toHaveCount(0);
  await expect(page.locator(".pos-v6-bill-tab").first()).toContainText("Pesanan (1)");

  // Koneksi putus.
  await context.setOffline(true);
  const banner = page.getByTestId("pos-offline-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute("data-state", "offline");

  // Bayar 1-tap uang pas (tunai) → disimpan di perangkat, struk sementara OFF-….
  await page.getByTestId("pos-quick-cash").click();
  const done = page.getByRole("dialog", { name: "Transaksi selesai" });
  await expect(done.getByText(/OFF-[A-Z0-9]+-\d{4}/).first()).toBeVisible({ timeout: 30_000 });
  await expect(banner).toContainText("1 penjualan tersimpan di perangkat", { timeout: 15_000 });
  await page.keyboard.press("Escape");

  // Server sudah mencatat pembayaran, tetapi respons pertama hilang.
  // Pengiriman berikutnya wajib membawa kunci sama dan menerima order yang sama.
  const replies: Array<{ key: string; id: string; status: number }> = [];
  await page.route("**/api/orders", async route => {
    const headers = route.request().headers();
    if (headers["x-garage-offline-sync"] !== "1") return route.continue();
    const response = await route.fetch({ timeout: 40_000, maxRedirects: 0 });
    const result = await response.json();
    replies.push({ key: headers["x-idempotency-key"], id: result.data?.orderId, status: response.status() });
    if (replies.length === 1) return route.abort("connectionreset");
    await route.fulfill({ response });
  });
  await context.setOffline(false);
  await expect.poll(() => replies.length, { timeout: 45_000 }).toBe(1);
  await expect(banner).toBeVisible();
  await expect(page.getByTestId("pos-toast")).not.toContainText("penjualan offline terkirim");
  await expect(page.getByTestId("pos-toast")).toContainText("penjualan offline terkirim", { timeout: 95_000 });
  expect(replies).toHaveLength(2);
  expect(replies.map(r => r.status)).toEqual([201, 200]);
  expect(Boolean(replies[0].key && replies[0].id)).toBe(true);
  expect(replies[1].key === replies[0].key && replies[1].id === replies[0].id).toBe(true);
  await expect(banner).toBeHidden({ timeout: 30_000 });
});
