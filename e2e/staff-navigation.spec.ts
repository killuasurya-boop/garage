import { expect, test } from "@playwright/test";
import { failOnPageErrors, login } from "./helpers";

test("Owner: cari fitur dari sidebar ringkas, cek tablet dan HP", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.goto("/os");
  await expect(page.getByRole("button", { name: "Perluas navigasi" })).toBeVisible({ timeout: 60000 });
  await page.keyboard.press("Control+k");
  const input = page.locator(".garage-os-sidebar").getByTestId("module-nav-search");
  await expect(input).toBeFocused();
  await input.fill("tutup buku");
  await expect(page.locator('[data-module-nav-item="finance"]')).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveValue("");
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole("button", { name: "Buka navigasi Garage OS" }).click();
    const sheet = page.getByRole("dialog", { name: "Menu Garage OS" });
    await sheet.getByTestId("module-nav-search").fill("setoran mitra");
    await expect(sheet.locator('[data-module-nav-item="partners"]')).toBeVisible();
    await page.keyboard.press("Escape");
    if (await sheet.isVisible()) await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  }
  check();
});

test("Manajer: akses menu dan tab mitra dengan keyboard", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "manajer@garage.id");
  await page.goto("/os");
  await expect(page.locator('[data-module-nav-item="partners"]')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('[data-module-nav-item="company-control"]')).toHaveCount(0);
  await page.locator('[data-module-nav-item="partners"]').click();
  await expect(page.getByRole("tab", { name: "Kelola Mitra" })).toHaveAttribute("aria-selected", "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Kelola Mitra" }).press("Home");
  const orders = page.getByRole("tab", { name: "Pesanan Mitra" });
  await expect(orders).toBeFocused();
  await orders.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Ambil dari Mitra" })).toBeFocused();
  await expect(page).toHaveURL(/partners\?tab=pickup/);
  await page.reload();
  await expect(page.getByRole("tab", { name: "Ambil dari Mitra" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  check();
});

test("Waiter: tautan finance tidak menampilkan tab keuangan", async ({ page: loginTab, context }) => {
  await login(loginTab, "waiter@garage.id");
  const page = await context.newPage();
  const check = failOnPageErrors(page);
  await page.goto("/partners?tab=finance");
  await expect(page.getByRole("tab", { name: "Ambil dari Mitra" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: /Keuangan|Kelola|Pendaftar/ })).toHaveCount(0);
  check();
});

test("Mitra: nama sama dan respons detail terlambat", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  const partners = ["a", "b"].map(partnerId => ({
    partnerId, partnerName: "Mitra Uji", partnerCode: partnerId.toUpperCase(),
    orderCount: 0, grossSales: 0, netSales: 0, totalCost: 0, garageProfit: 0,
    liabilityTotal: 0, paidAmount: 0, outstanding: 0, unsettledLines: 0, lines: [],
  }));
  const rows = partners.map(({ partnerId, partnerName, partnerCode }) => ({
    partnerName, partnerCode, settlement: {
      id: partnerId, partnerId, settlementNo: "ST-" + partnerCode, status: "paid", lineCount: 1,
      grossSales: 5000, paidAmount: 4000, liabilityTotal: 4000, garageProfit: 1000,
      periodFrom: "2026-01-01T00:00:00Z", periodTo: "2026-01-02T00:00:00Z",
    },
  }));
  await page.route("**/api/pos/partner-finance?*", route => route.fulfill({ json: { data: { partners } } }));
  await page.route("**/api/finance/partner-settlements", route => route.fulfill({ json: { data: rows } }));
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/finance/partner-settlements/*", async route => {
    const first = route.request().url().endsWith("/a");
    if (first) await held;
    const settlement = rows[first ? 0 : 1].settlement;
    await route.fulfill({ json: { data: { settlement, payouts: [], reports: [] } } });
  });
  await page.goto("/partners?tab=finance");
  const filter = page.getByLabel("Filter mitra");
  const a = page.getByRole("button", { name: /ST-A/ });
  const b = page.getByRole("button", { name: /ST-B/ });
  await filter.selectOption("a");
  await expect(a).toBeVisible();
  await expect(b).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Ringkasan settlement" })).toContainText("4.000");
  await filter.selectOption("all");
  const started = page.waitForRequest("**/api/finance/partner-settlements/a");
  await a.click();
  await started;
  await b.click();
  const link = page.locator('a[href="/api/finance/partner-settlements/b/pdf"]');
  await expect(link).toBeVisible();
  const finished = page.waitForResponse("**/api/finance/partner-settlements/a");
  release();
  await finished;
  await expect(link).toBeVisible();
  await expect(page.locator('a[href="/api/finance/partner-settlements/a/pdf"]')).toHaveCount(0);
  check();
});

test("Owner: Back menjaga Penjualan Langsung sampai keranjang dikosongkan", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.goto("/os");
  await page.locator('[data-module-nav-item="finance"]').click({ timeout: 60000 });
  await expect(page).toHaveURL(/module=finance/);
  await page.locator('[data-module-nav-item="pos"]').click();
  await page.getByRole("button", { name: /POS tanpa shift/ }).click({ timeout: 60000 });
  const open = page.getByTestId("quick-retail-open");
  await open.click();
  const sale = page.getByRole("dialog");
  await sale.getByRole("button", { name: "Tambah Mineral" }).first().click();
  await page.keyboard.press("Escape");
  await expect(sale).toBeHidden();
  await page.evaluate(() => new Promise<void>(resolve => {
    window.addEventListener("popstate", () => resolve(), { once: true });
    history.back();
  }));
  await expect(page).toHaveURL(/module=pos/);
  await open.click();
  await expect(sale.getByText("Pesanan (1)")).toBeVisible();
  await sale.getByTestId("quick-retail-clear").click();
  await sale.getByTestId("quick-retail-clear-yes").click();
  await page.keyboard.press("Escape");
  await expect(sale).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/module=finance/);
  await expect(page.locator('[data-module-nav-item="finance"]')).toBeVisible();
  check();
});

test("Owner: sinyal tab kedua, koneksi putus, 503, pemulihan dan akun berubah", async ({ page, context }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.goto("/os");
  await expect(page.locator('[data-module-nav-item="finance"]')).toBeVisible({ timeout: 60000 });
  const peer = await context.newPage();
  await peer.goto("/os");
  await expect(peer.locator('[data-module-nav-item="finance"]')).toBeVisible({ timeout: 60000 });
  // Compile the real /api/me route in next dev before timing recovery.
  expect((await page.request.get("/api/me")).status()).toBe(200);
  const notify = () => peer.evaluate(() => {
    const channel = new BroadcastChannel("garage-staff-context");
    channel.postMessage("check");
    channel.close();
  });
  const gate = page.getByRole("dialog", { name: "Akses Garage OS" });
  const retry = gate.getByRole("button", { name: "Periksa lagi" });
  await page.route("**/api/me", route => route.abort("internetdisconnected"));
  await notify();
  await expect(gate).toContainText("Koneksi terputus");
  await page.unroute("**/api/me");
  await page.route("**/api/me", route => route.fulfill({ status: 503, json: {} }));
  await retry.click();
  await expect(gate).toContainText("Layanan belum");
  await page.unroute("**/api/me");
  const recovered = page.waitForResponse("**/api/me");
  await retry.click();
  expect((await recovered).status()).toBe(200);
  await expect(gate).toBeHidden({ timeout: 30000 });
  await expect(page).toHaveURL(/\/os$/);
  await page.route("**/api/me", async route => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.user.id = "different-test-user";
    await route.fulfill({ json: body });
  });
  await notify();
  await expect(gate).toContainText("Akun, peran atau outlet berubah");
  await page.keyboard.press("Escape");
  await expect(gate).toBeVisible();
  check();
});
