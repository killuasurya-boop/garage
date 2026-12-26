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
  // The tab markup is server-rendered. Wait for DeskManage's mount effect before keyboard input.
  const mounted = page.waitForRequest("**/api/partners/product-submissions", { timeout: 60000 });
  await page.locator('[data-module-nav-item="partners"]').click();
  await mounted;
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
  await page.bringToFront();
  let phase = "offline";
  await page.route("**/api/me", async route => {
    if (phase === "offline") return route.abort("internetdisconnected");
    if (phase === "unavailable") return route.fulfill({ status: 503, json: {} });
    const response = await route.fetch();
    if (phase === "recovered") return route.fulfill({ response });
    const body = await response.json();
    body.data.user.id = "different-test-user";
    await route.fulfill({ json: body });
  });
  await notify();
  await expect(gate).toContainText("Koneksi terputus");
  phase = "unavailable";
  await retry.click();
  await expect(gate).toContainText("Layanan belum");
  phase = "recovered";
  const [recovered] = await Promise.all([page.waitForResponse("**/api/me"), retry.click()]);
  expect(recovered.status()).toBe(200);
  await expect(gate).toBeHidden({ timeout: 30000 });
  await expect(page).toHaveURL(/\/os$/);
  phase = "changed";
  await notify();
  await expect(gate).toContainText("Akun, peran atau outlet berubah");
  await page.keyboard.press("Escape");
  await expect(gate).toBeVisible();
  check();
});

test("Bar dan Dapur: kembali ke Keuangan dan pulihkan pencarian di sesi yang sama", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.goto("/os");
  const kitchen = page.locator('[data-module-nav-item="kitchen"]');
  await page.locator('[data-module-nav-item="finance"]').click({ timeout: 60000 });
  await expect(page).toHaveURL(/module=finance/);
  await kitchen.click();
  const search = page.getByRole("searchbox", { name: "Cari order, meja, atau nomor antrean" });
  const area = page.getByRole("combobox", { name: /^Area/ });
  await area.selectOption("Bar", { timeout: 60000 });
  await search.fill("uji-antrean");
  await page.getByRole("button", { name: "Menu lainnya", exact: true }).click();
  await page.getByRole("menuitem", { name: "Kembali ke halaman sebelumnya" }).click();
  await expect(page).toHaveURL(/module=finance$/);
  await kitchen.click();
  await expect(search).toHaveValue("uji-antrean");
  await expect(area).toHaveValue("Bar");
  await expect(page).toHaveURL(/module=kitchen$/);
  await area.selectOption("Food");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await page.goBack();
  await expect(page).toHaveURL(/module=finance$/);
  check();
});

test("Waiter: gangguan tiket tidak berarti antrean kosong, tab dan filter tetap aktif", async ({ page, context }) => {
  await login(page, "waiter@garage.id");
  const waiter = await context.newPage();
  await page.close();
  const check = failOnPageErrors(waiter);
  // Establish the real test account can read both lists before injecting the outage.
  for (const path of ["/api/waiter/service-requests", "/api/waiter/tickets?status=ready"]) {
    const response = await waiter.request.get(path, { timeout: 60000 });
    expect(response.status(), path).toBe(200);
    expect(Array.isArray((await response.json()).data), path).toBe(true);
  }
  await waiter.setViewportSize({ width: 390, height: 844 });
  await waiter.route("**/api/waiter/tickets?status=ready", route => route.fulfill({ status: 503, json: {} }));
  await waiter.goto("/os?module=waiter");
  const tables = waiter.getByRole("tab", { name: "Peta meja" });
  const ready = waiter.getByRole("tab", { name: /Siap Antar/ });
  const retry = waiter.getByRole("button", { name: "Perbarui data" });
  await expect(retry).toBeVisible({ timeout: 60000 });
  const filter = waiter.getByRole("button", { name: /^Perlu bersih/ }).first();
  await filter.click();
  await tables.press("ArrowRight");
  await expect(ready).toBeFocused();
  await expect(waiter.getByText("Daftar pesanan siap antar belum tersedia.")).toBeVisible();
  await expect(waiter.getByText("Belum ada pesanan siap antar")).toHaveCount(0);
  await waiter.unroute("**/api/waiter/tickets?status=ready");
  const tickets = waiter.waitForResponse("**/api/waiter/tickets?status=ready");
  const calls = waiter.waitForResponse("**/api/waiter/service-requests");
  await retry.click();
  expect((await tickets).status(), "tickets").toBe(200);
  expect((await calls).status(), "calls").toBe(200);
  await expect(retry).toBeHidden({ timeout: 30000 });
  await expect(ready).toHaveAttribute("aria-selected", "true");
  await ready.press("Home");
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  check();
});

test("Event: alamat pemeriksaan kesehatan merespons HTML tanpa pengalihan", async ({ request }) => {
  const path = "/event/gigs-akhir-tahun-2026";
  const slash = await request.get(path + "/", { maxRedirects: 0 });
  expect(slash.status()).toBe(308);
  expect(new URL(slash.headers().location, slash.url()).href).toBe(new URL(path, slash.url()).href);
  const canonical = await request.get(path, { maxRedirects: 0 });
  expect(canonical.status()).toBe(200);
  expect(canonical.headers()["content-type"]).toContain("text/html");
});

test("Gudang: filter lintas tab, draft saat Back dan satu permintaan simpan", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.setViewportSize({ width: 390, height: 844 });
  const mounted = page.waitForResponse("**/api/wms/products?warehouse=all", { timeout: 60000 });
  await page.goto("/warehouse/master");
  expect((await mounted).status()).toBe(200);
  const search = page.getByRole("searchbox", { name: "Cari bahan" });
  const area = page.getByLabel("Filter area", { exact: true });
  await search.fill("uji-filter");
  await area.selectOption("bar");
  await page.getByRole("tab", { name: "Kategori", exact: true }).click();
  await expect(page).toHaveURL(/tab=kategori/);
  await page.getByRole("tab", { name: "Bahan Baku", exact: true }).click();
  await expect(search).toHaveValue("uji-filter");
  await expect(area).toHaveValue("bar");
  await page.getByRole("button", { name: "Tambah Bahan" }).click();
  const name = page.locator("#m-name");
  await page.evaluate(() => {
    window.addEventListener("popstate", event => {
      document.body.dataset.pop = String(!!event.state?.materialList);
    }, true);
  });
  await name.fill("Draft sintetis");
  await expect(name).toHaveValue("Draft sintetis");
  await expect(page).toHaveURL(/\/warehouse\/master$/);
  expect(await page.evaluate(() => Boolean(history.state?.materialDrawer))).toBe(true);
  await page.goBack();
  await expect(page).toHaveURL(/\/warehouse\/master$/);
  await expect(page.locator("#m-name")).toHaveValue("Draft sintetis");
  await expect.poll(() => page.evaluate(() => [
    !!history.state?.materialDrawer, !!history.state?.materialList, document.body.dataset.pop, document.body.dataset.guard,
    !!document.querySelector('[role="alertdialog"]'), !!document.querySelector("#m-name"),
  ].join("/"))).toMatch(/^true\//);
  const confirm = page.getByRole("alertdialog", { name: "Buang perubahan bahan?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Batal" }).click();
  await expect(name).toHaveValue("Draft sintetis");
  await expect(page).toHaveURL(/\/warehouse\/master$/);
  await page.setViewportSize({ width: 820, height: 900 });
  const category = page.locator("#m-cat");
  await expect(category.locator("option").last()).toBeAttached();
  if (!await category.inputValue()) await category.selectOption({ index: 1 });
  let attempts = 0;
  await page.route("**/api/wms/products", async route => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    await route.fulfill({ status: 503, json: { error: { message: "Gangguan uji bahan" } } });
  });
  await page.getByRole("button", { name: "Simpan bahan" }).evaluate(button => {
    const form = button.closest("form")!;
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Gangguan uji bahan");
  expect(attempts).toBe(1);
  await expect(name).toHaveValue("Draft sintetis");
  await page.keyboard.press("Escape");
  await confirm.getByRole("button", { name: "Buang perubahan" }).click();
  await expect(name).toHaveCount(0);
  await expect(search).toHaveValue("uji-filter");
  await expect(area).toHaveValue("bar");
  check();
});

test("Gudang: gangguan arsip tidak menampilkan daftar aktif atau status kosong", async ({ page }) => {
  await login(page, "owner@garage.id");
  await page.goto("/warehouse/master");
  const archive = page.getByRole("checkbox", { name: "Lihat arsip" });
  await page.route("**/api/wms/products?warehouse=all&archived=1", route =>
    route.fulfill({ status: 503, json: { error: { message: "Arsip gagal dimuat" } } }));
  await archive.check();
  const error = page.getByRole("alert").filter({ hasText: "Arsip gagal dimuat" });
  await expect(error).toBeVisible();
  await expect(page.getByText("Tidak ada bahan terarsip.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pulihkan" })).toHaveCount(0);
  await page.unroute("**/api/wms/products?warehouse=all&archived=1");
  await error.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByText(/dari .*bahan terarsip/)).toBeVisible();
  await expect(archive).toBeChecked();
});
