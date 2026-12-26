import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Optional on developer machines. No server, customer data, external requests or downloads.
const executablePath = ["/usr/bin/google-chrome", "/opt/google/chrome/chrome"].find(path => existsSync(path));
it.skipIf(!executablePath)("POS parking survives reload and rejects stale tabs in Chrome", async () => {
  const { chromium } = await import("@playwright/test");
  const ts = await import("typescript");
  const code = ts.transpileModule(readFileSync("src/lib/pos-cart-safety.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://garage.test") return route.abort();
      if (url.pathname === "/cart.js") return route.fulfill({ contentType: "text/javascript", body: code });
      return route.fulfill({ contentType: "text/html", body: `<script type="module">
        import { parkingKey, parkedSnapshot, changeParking } from "/cart.js";
        const key = parkingKey("A","one"), rows = parkedSnapshot(key);
        document.title = [rows.length, parkedSnapshot(parkingKey("B","one")).length,
          parkedSnapshot(parkingKey("A","two")).length].join("-");
        document.querySelector("button").onclick = async () => {
          const bill = { id: crypto.randomUUID(), label: "sample", cart: [{ itemId:"a",variantId:"b",qty:1 }],
            parkedAt:new Date().toISOString(), guestName:"",guestPhone:"",memberPhone:"",voucherCode:"",
            selectedTableNumber:"",posCustomerMode:"guest",orderType:"takeaway",estimatedTotal:1,itemCount:1 };
          const error = await changeParking(key, rows, null, bill, () => true, () => {});
          document.querySelector("output").textContent = error || "saved";
        };
        </script><button>Park</button><output></output>` });
    });
    const first = await context.newPage();
    const other = await context.newPage();
    for (const page of [first, other]) await page.goto("https://garage.test/");
    expect(await first.title()).toBe("0-0-0");
    await first.locator("button").click();
    await first.getByText("saved").waitFor({ timeout: 4000 });
    await other.locator("button").click();
    await other.getByText(/tab lain/).waitFor({ timeout: 4000 });
    await first.reload();
    expect(await first.title()).toBe("1-0-0");
  } finally {
    await browser.close();
  }
}, 45000);
