import { expect, test } from "@playwright/test";
import { failOnPageErrors, login } from "./helpers";

test("Control Owner: menu HP, tablet, Escape dan pemulihan briefing tanpa permintaan ganda", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  let calls = 0;
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/owner/daily-brief", async route => {
    calls++;
    if (calls === 1) {
      await waiting;
      return route.fulfill({ status: 503, json: {} });
    }
    if (calls === 2) return route.fulfill({ status: 200, json: { data: {} } });
    return route.continue();
  });
  await page.goto("/control/briefing");
  const refresh = page.getByRole("button", { name: "Segarkan ringkasan" });
  await expect(refresh).toBeDisabled({ timeout: 60000 });
  await expect.poll(() => calls).toBe(1);
  await page.getByRole("button", { name: "Ringkas navigasi" }).click();
  await expect(page.getByRole("button", { name: "Perluas navigasi" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole("button", { name: "Buka menu", exact: true });
  await menu.click();
  const drawer = page.getByRole("dialog", { name: "Menu Control Center" });
  await expect(drawer.getByText("Briefing", { exact: true })).toBeVisible();
  await expect(drawer.locator('[aria-current="page"]')).toHaveText("Briefing");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(menu).toBeFocused();
  await menu.click();
  await page.setViewportSize({ width: 820, height: 900 });
  await expect(drawer).toBeHidden();
  expect(calls).toBe(1);
  release();
  await expect(page.getByRole("alert").filter({ hasText: "Layanan" })).toBeVisible();
  await expect(page.getByText("Memuat…", { exact: true })).toHaveCount(0);
  await refresh.click();
  await expect(page.getByText("Data ringkasan tidak lengkap. Coba lagi.")).toBeVisible();
  await refresh.click();
  await expect(page.getByText(/^Diperbarui /)).toBeVisible({ timeout: 35000 });
  expect(calls).toBe(3);
  for (const width of [390, 820, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  check();
});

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

test("Mitra: jaringan lebih lambat dari interval delapan detik tetap menampilkan pesanan", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "manajer@garage.id");
  let calls = 0;
  await page.route("**/api/pos/partner-orders", async route => {
    calls++;
    // Simulasikan jaringan lambat untuk setiap pembacaan, termasuk polling.
    await new Promise(resolve => setTimeout(resolve, 9_000));
    await route.fulfill({ json: { data: [] } });
  });
  await page.goto("/partners?tab=pickup");
  await expect(page.getByText("Memuat pesanan mitra…")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Belum ada pesanan mitra yang siap diambil.")).toBeVisible({ timeout: 14_000 });
  expect(calls).toBe(1);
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
  // Simulasikan transport yang sudah menerima respons A dan tak bisa
  // membatalkannya. Catat sinyal abort, lalu tetap kirim A sesudah B.
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (typeof input === "string" && input.endsWith("/api/finance/partner-settlements/a")) {
        init?.signal?.addEventListener("abort", () => {
          document.documentElement.dataset.abortedSettlement = "a";
        }, { once: true });
        return original(input, { ...init, signal: undefined });
      }
      return original(input, init);
    };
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
  await expect(page.locator("html")).toHaveAttribute("data-aborted-settlement", "a");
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
  await name.fill("Draft sintetis");
  await expect(name).toHaveValue("Draft sintetis");
  await expect(page).toHaveURL(/\/warehouse\/master$/);
  expect(await page.evaluate(() => Boolean(history.state?.materialDrawer))).toBe(true);
  await page.goBack();
  await expect(page).toHaveURL(/\/warehouse\/master$/);
  await expect(page.locator("#m-name")).toHaveValue("Draft sintetis");
  await expect.poll(() => page.evaluate(() => Boolean(history.state?.materialDrawer))).toBe(true);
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

test("Produk: Back, draft tab, harga dan varian di HP", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.goto("/os?module=produk");
  const add = page.getByRole("button", { name: "Tambah Produk", exact: true });
  await expect(add).toBeVisible({ timeout: 60000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await add.click();
  const dialog = page.getByRole("dialog", { name: "Tambah Produk" });
  const name = dialog.getByLabel("Nama produk", { exact: true });
  await name.fill("Draft uji internal");
  page.once("dialog", prompt => prompt.dismiss());
  await page.goBack();
  await expect(name).toHaveValue("Draft uji internal");
  await dialog.getByRole("button", { name: "Simpan produk" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Harga jual varian");
  await dialog.getByLabel("Harga jual varian 1").fill("12500");
  await dialog.getByRole("button", { name: "Tambah Varian" }).click();
  await dialog.getByLabel("Nama varian 2").fill("regular");
  await dialog.getByLabel("Harga jual varian 2").fill("16500");
  await dialog.getByRole("button", { name: "Simpan produk" }).click();
  await expect(dialog.getByRole("alert")).toContainText("varian sama");
  await dialog.getByLabel("Nama varian 2").fill("Besar");
  await dialog.getByRole("button", { name: "Simpan draft" }).click();
  await expect(dialog.getByRole("status")).toContainText("Draft tersimpan");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => Boolean(history.state?.productEditor))).toBe(false);
  await add.click();
  await expect(name).toHaveValue("Draft uji internal");
  await expect(dialog.getByLabel("Harga jual varian 2")).toHaveValue("16500");
  await expect(page).toHaveURL(/module=produk$/);
  await page.reload();
  await add.click();
  await expect(name).toHaveValue("");
  check();
});

test("Produk: foto gagal setelah tersimpan, satu produk dan stok tetap habis", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.goto("/os?module=produk");
  const search = page.getByRole("searchbox", { name: "Cari produk", exact: true });
  await expect(search).toBeVisible({ timeout: 60000 });
  await expect(page.getByRole("button", { name: "Sync", exact: true })).toBeEnabled({ timeout: 60000 });
  const title = "Kopi E2E Foto";
  let creates = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/menu" && request.method() === "POST") creates++;
  });
  await page.route("**/api/menu/*/image", route => route.fulfill({ status: 503, json: { error: { message: "Foto uji gagal" } } }));
  await page.getByRole("button", { name: "Tambah Produk", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nama produk", { exact: true }).fill(title);
  await dialog.getByLabel("Harga jual varian 1").fill("18000");
  await dialog.getByRole("combobox", { name: "Stok menu" }).click();
  await page.getByRole("option", { name: "Habis", exact: true }).click();
  await dialog.locator('input[type=file][accept*="image/jpeg"]').setInputFiles({
    name: "contoh.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  const created = page.waitForResponse(r => new URL(r.url()).pathname === "/api/menu" && r.request().method() === "POST", { timeout: 60000 });
  await dialog.getByRole("button", { name: "Simpan produk" }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const id = (await response.json()).data.product.id;
  await expect(dialog.getByRole("alert")).toContainText("Foto uji gagal", { timeout: 60000 });
  await dialog.getByRole("button", { name: "Hapus foto produk" }).click();
  await dialog.getByLabel("Harga jual varian 1").fill("19500");
  const updated = page.waitForResponse(r => r.url().endsWith("/api/menu/" + id) && r.request().method() === "PATCH");
  await dialog.getByRole("button", { name: "Simpan perubahan" }).click();
  const patch = await updated;
  expect(patch.status()).toBe(200);
  expect(patch.request().postDataJSON()).not.toHaveProperty("stock");
  expect(patch.request().postDataJSON()).not.toHaveProperty("status");
  await expect(dialog).toBeHidden();
  expect(creates).toBe(1);
  await search.fill(title);
  const row = page.getByRole("row").filter({ hasText: title });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Habis");
  const menu = await page.request.get("/api/menu");
  expect(menu.status()).toBe(200);
  const saved = (await menu.json()).data.find((item: { id: string }) => item.id === id);
  expect(saved.stock).toBe("sold_out");
  expect(saved.variants[0].price).toBe(19500);

  await row.getByRole("checkbox", { name: "Pilih " + title }).check();
  await page.getByRole("combobox", { name: "Aksi massal" }).click();
  await page.getByRole("option", { name: "Nonaktifkan (arsip)" }).click();
  page.once("dialog", prompt => prompt.accept());
  const archived = page.waitForResponse("**/api/products/bulk");
  await page.getByRole("button", { name: "Terapkan", exact: true }).click();
  expect((await archived).status()).toBe(200);
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Produk Arsip", exact: true }).click();
  const restored = page.waitForResponse(r => r.url().endsWith("/api/menu/" + id) && r.request().method() === "PATCH");
  await page.getByRole("button", { name: "Pulihkan " + title }).click();
  expect((await restored).status()).toBe(200);
  await page.getByRole("button", { name: "Produk Aktif", exact: true }).click();
  const remove = page.getByRole("button", { name: "Hapus " + title });
  await expect(remove).toBeEnabled();
  const confirmation = page.waitForEvent("dialog");
  const click = remove.click();
  const prompt = await confirmation;
  const warning = prompt.message();
  await prompt.dismiss();
  await click;
  expect(warning).toContain("Hapus permanen");
  await expect(remove).toBeVisible();
  check();
});

test("Produk: kategori Manajer dan katalog gagal bisa dicoba lagi", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "manajer@garage.id");
  await page.goto("/os?module=produk");
  await page.getByRole("button", { name: "Kelola Kategori" }).click({ timeout: 60000 });
  const dialog = page.getByRole("dialog", { name: "Manajemen Kategori" });
  const name = dialog.getByLabel(/Nama kategori/);
  await name.fill("X");
  await dialog.getByRole("button", { name: "Tambah kategori", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("minimal 2 huruf");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  const search = page.getByRole("searchbox", { name: "Cari produk", exact: true });
  await page.route("**/api/products/catalog?*", route => route.fulfill({ status: 503, json: {} }));
  await search.fill("mineral");
  const retry = page.getByRole("button", { name: "Coba lagi", exact: true });
  await expect(retry).toBeVisible();
  await expect(page.getByText("Tidak ada produk yang cocok dengan filter.")).toHaveCount(0);
  await page.unroute("**/api/products/catalog?*");
  await retry.click();
  await expect(page.getByRole("row").filter({ hasText: /mineral/i }).first()).toBeVisible();
  await expect(search).toHaveValue("mineral");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  check();
});

test("Gudang: stok nol dan minus di Bar dan Dapur, pulih setelah 503", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.setViewportSize({ width: 390, height: 844 });
  let fail = true;
  await page.route("**/api/wms/warehouses", route => route.fulfill({ json: { data: [
    { id: "test-bar", type: "bar", code: "BAR" }, { id: "test-kitchen", type: "kitchen", code: "DAPUR" },
  ] } }));
  await page.route("**/api/wms/reports?warehouse=test-*", route => route.fulfill({ json: { data: { movements: [] } } }));
  await page.route("**/api/wms/products?warehouse=test-*", route => {
    if (fail) return route.fulfill({ status: 503, json: {} });
    const item = { unit: "ml", hpp: 10, status: "out", category: "Uji", uoms: [], onHand: 0 };
    return route.fulfill({ json: { data: [
      { ...item, id: "a", name: "Sirup uji", area: "bar", sku: "A" },
      { ...item, id: "b", name: "Saus uji", area: "dapur", sku: "B" },
      { ...item, id: "c", name: "Susu uji", area: "umum", sku: "C", onHand: -3 },
    ] } });
  });
  for (const area of ["bar", "kitchen"]) {
    await page.goto("/warehouse/" + area);
    const panel = page.getByTestId("outlet-stock");
    if (area === "bar") {
      await expect(page.getByText(/Stok dan pergerakan Bar belum/)).toBeVisible({ timeout: 60000 });
      await expect(panel).toHaveCount(0);
      fail = false;
      await page.getByRole("button", { name: "Coba lagi", exact: true }).click();
    }
    await expect(panel.getByText(area === "bar" ? "Sirup uji" : "Saus uji")).toBeVisible({ timeout: 60000 });
    await expect(panel.getByText(area === "bar" ? "Saus uji" : "Sirup uji")).toHaveCount(0);
    await expect(panel.getByText("Susu uji")).toBeVisible();
    await expect(panel.getByRole("alert")).toContainText("1 bahan bersaldo minus");
    await expect(panel.getByText("Perlu restok").locator("..")).toContainText("2");
  }
  check();
});

test("Gudang: pemeriksaan batch gagal tidak ditampilkan sebagai sehat", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.route("**/api/wms/stock-issues", route => route.fulfill({ json: { data: [] } }));
  await page.route("**/api/wms/integrity", route => route.fulfill({ status: 503, json: {} }));
  await page.goto("/warehouse");
  const panel = page.getByTestId("wms-stock-health");
  await expect(panel.getByRole("alert")).toContainText("Saldo batch belum tersedia", { timeout: 60000 });
  await expect(panel.getByText(/Tidak ada masalah terbuka/)).toHaveCount(0);
  await page.route("**/api/wms/integrity", route => route.fulfill({ json: { data: [] } }));
  await panel.getByRole("button", { name: "Periksa ulang" }).click();
  await expect(panel.getByText(/Tidak ada masalah terbuka/)).toBeVisible();
  check();
});

test("QR: pemulihan setelah respons kosong dan refresh, tanpa ajakan bayar saat ditolak", async ({ page }) => {
  const check = failOnPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const payload = { customerMode: "guest", guestName: "Tamu Uji", orderType: "takeaway", paymentMethod: "QRIS",
    items: [{ itemId: "coffee", variantId: "iced", qty: 1 }] };
  const key = "test-qr-recover-123456";
  const id = "10000000-0000-4000-8000-000000000001";
  const sent: unknown[] = [];
  await page.route("**/api/customer/orders", async route => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push({ key: route.request().headers()["x-idempotency-key"], payload: route.request().postDataJSON() });
    if (sent.length === 1) return route.fulfill({ status: 201, json: { data: {} } });
    await route.fulfill({ status: 201, json: { data: { order: { id, orderNo: "QR-101", digitalMenu: true,
      total: 15000, status: "rejected", paymentMethod: "QRIS", fulfillment: "takeaway" } } } });
  });
  await page.route("**/api/customer/orders/*/public-status", route => route.fulfill({ json: { data: {
    id, orderNo: "QR-101", digitalMenu: true, orderStatus: "rejected", kitchenStatus: "rejected", closedReason: "rejected",
  } } }));
  await page.goto("/order?source=qr_takeaway");
  await page.evaluate(({ key, payload }) => {
    sessionStorage.setItem("garage:menu-welcome:v1", "1");
    sessionStorage.setItem("garage:eventCheckout:pending:default", JSON.stringify({
      key, payload, fingerprint: JSON.stringify(payload), cartSignature: "{}",
    }));
  }, { key, payload });
  await page.reload();
  const retry = page.getByRole("button", { name: "Periksa pesanan sebelumnya", exact: true }).first();
  await expect(retry).toBeVisible({ timeout: 60000 });
  expect(sent).toHaveLength(0);
  await retry.click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(retry).toBeEnabled();
  await page.reload();
  await retry.click();
  await expect(page.getByTestId("order-payment-hold")).toContainText("QR-101");
  await expect(page.getByText(/Tinggal bayar/)).toHaveCount(0);
  expect(sent).toEqual([{ key, payload }, { key, payload }]);
  expect(await page.evaluate(() => sessionStorage.getItem("garage:eventCheckout:pending:default"))).toBeNull();
  check();
});

test("Antrean pelanggan: gangguan dan tiket gabungan Bar dan Dapur", async ({ page }) => {
  const check = failOnPageErrors(page);
  let phase = 0;
  await page.route("**/api/display/customer-queue", route => {
    if (!phase) return route.fulfill({ status: 503, json: {} });
    const base = { orderNo: "TEST-137", elapsed: 5, tableLabel: "Take Away" };
    return route.fulfill({ json: { data: [
      { ...base, station: "Bar", ticketNo: "T-1", status: "ready" },
      { ...base, station: "Dapur", ticketNo: "T-2", status: phase === 1 ? "cooking" : "ready" },
    ] } });
  });
  await page.goto("/display/customer-queue");
  await expect(page.getByText(/Antrean belum bisa diperbarui/)).toBeVisible({ timeout: 60000 });
  await expect(page.getByText("Tidak ada antrean.")).toHaveCount(0);
  phase = 1;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("SEDANG DIPROSES").locator("..").locator("..").getByRole("article")).toContainText("137");
  phase = 2;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("SIAP DIAMBIL / DIANTAR").locator("..").locator("..").getByRole("article")).toContainText("137");
  await expect(page.getByRole("article")).toHaveCount(1);
  check();
});

test("Gajian: validasi kasbon dan tutup periode lama ketika pemuatan gagal", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  let failed = false;
  await page.route("**/api/payroll/backup", route => route.fulfill({ json: { data: { backups: [] } } }));
  await page.route("**/api/payroll/payments?*", route => {
    const until = new URL(route.request().url()).searchParams.get("until");
    if (failed) return route.fulfill({ status: 503, json: { error: { message: "Periode gagal dimuat" } } });
    return route.fulfill({ json: { data: {
      until, pendingDates: [], payments: [], advances: [],
      payables: [{ code: "TEST", name: "Staf Uji", gaji: 60000, fee: 5000, net: 65000,
        deduction: 0, advance: 0, carryOver: 0, active: true, pendingDays: 0, advancePending: 0 }],
    } } });
  });
  await page.goto("/owner/payroll/pay");
  const staff = page.getByText("Staf Uji", { exact: true });
  await expect(staff).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Beri kasbon" }).click();
  const nominal = page.getByPlaceholder("mis. 200.000");
  const submit = page.getByRole("button", { name: "Catat kasbon" });
  for (const value of ["-5000", "100000000", "1.20"]) {
    await nominal.fill(value);
    await expect(submit).toBeDisabled();
  }
  await nominal.fill("200.000");
  await expect(submit).toBeEnabled();
  const ids: string[] = [];
  await page.route("**/api/payroll/advances", route => {
    ids.push(route.request().postDataJSON().requestId);
    return route.fulfill({ status: 503, json: { error: { message: "Gangguan uji " + ids.length } } });
  });
  for (const attempt of [1, 2]) {
    await submit.click();
    await expect(page.getByText("Gangguan uji " + attempt, { exact: false })).toBeVisible();
    await expect(submit).toBeEnabled();
  }
  expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(ids[1]).toBe(ids[0]);
  failed = true;
  await page.locator('input[type="date"]').fill("2025-01-05");
  await expect(page.getByText("Periode gagal dimuat", { exact: false }).first()).toBeVisible();
  await expect(staff).toHaveCount(0);
  await expect(nominal).toHaveCount(0);
  failed = false;
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(staff).toBeVisible();
  check();
});

test("Waiter tidak berhak melihat log staf atau gajian", async ({ page }) => {
  await login(page, "waiter@garage.id");
  for (const path of ["/api/hr/attendance/logs?scope=all", "/api/payroll/payments", "/api/hr/team/payroll?period=2026-09", "/api/hr/team/payroll/pdf"]) {
    expect((await page.request.get(path, { timeout: 60000 })).status()).toBe(403);
  }
});

test("PIN: halaman HTML sukses palsu tidak mengaktifkan PIN", async ({ page }) => {
  await login(page, "owner@garage.id");
  await page.route("**/api/account/pin", route => route.fulfill({ contentType: "text/html", body: "<html>Login</html>" }));
  await page.goto("/account/pin");
  const fields = page.locator('main input');
  await fields.nth(0).fill("contoh-uji");
  await fields.nth(1).fill("6935");
  await fields.nth(2).fill("6935");
  await page.getByRole("button", { name: "Simpan PIN" }).click();
  await expect(page.getByText("Gagal menyimpan PIN.")).toBeVisible();
  for (let i = 0; i < 3; i++) await expect(fields.nth(i)).toHaveValue("");
});

test("Persetujuan HP: pilihan tersembunyi dikecualikan dan preview gagal mengunci aksi", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.setViewportSize({ width: 390, height: 844 });
  const rows = ["Alfa", "Beta"].map(name => ({
    id: "UJI-" + name, requester: name, requesterPhone: null, type: "Pengeluaran", category: "pengeluaran",
    categoryLabel: "Pengeluaran", amount: "Rp 10.000", reason: "Uji " + name, status: "pending", age: "baru",
    risk: "medium", riskTier: "R2", createdAt: new Date().toISOString(), payload: {},
  }));
  const submitted: string[][] = [];
  await page.route("**/api/approvals?*", route => route.fulfill({
    headers: { "x-approval-view": "view-test" }, json: { data: rows },
  }));
  await page.route("**/api/approvals/stats", route => route.fulfill({ json: {} }));
  await page.route("**/api/approvals/UJI-*", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/approvals/bulk", route => {
    const ids = route.request().postDataJSON().ids;
    submitted.push(ids);
    return route.fulfill({ json: { data: { results: ids.map((id: string) => ({ id, ok: true })) } } });
  });
  await page.goto("/os?module=approvals");
  const first = page.getByLabel("Pilih UJI-Alfa");
  await expect(first).toBeVisible({ timeout: 60000 });
  await first.check();
  await page.getByLabel("Pilih UJI-Beta").check();
  await page.getByPlaceholder("Cari pengaju", { exact: false }).fill("Alfa");
  await page.getByRole("button", { name: "Setujui 1", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Setujui 1", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(submitted).toEqual([["UJI-Alfa"]]);
  await page.getByText("Uji Alfa", { exact: true }).click();
  await expect(dialog.getByText(/Belum bisa diverifikasi/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Setujui", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Tolak", exact: true })).toBeDisabled();
  check();
});
