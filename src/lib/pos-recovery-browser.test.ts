import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const executablePath = ["/usr/bin/google-chrome", "/opt/google/chrome/chrome"].find(p => existsSync(p));
it.skipIf(!executablePath)("Chrome POS reload and offline replay across two tabs with intercepted orders", async () => {
  const { chromium } = await import("@playwright/test");
  const ts = await import("typescript");
  const modules = new Map<string, string>();
  for (const name of ["pos-offline-queue", "pos-offline-sync", "pos-offline-rules", "pos-recovery"]) {
    const source = readFileSync("src/lib/" + name + ".ts", "utf8");
    modules.set("/" + name, ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText.replaceAll("@/lib/", "/"));
  }
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const keys: string[] = [];
    let proofCalls = 0;
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://garage.test") return route.abort();
      if (modules.has(url.pathname)) return route.fulfill({ contentType: "text/javascript", body: modules.get(url.pathname) });
      if (url.pathname === "/api/orders/offline-proof") {
        proofCalls++;
        expect(route.request().postData()).not.toContain("private");
        return route.fulfill({ json: { data: { verified: true, key: proofCalls === 1 ? "wrong" : "proof-test" } } });
      }
      if (url.pathname === "/api/orders") {
        keys.push(route.request().headers()["x-idempotency-key"]);
        if (keys.length === 1) return route.fulfill({ status: 200, contentType: "text/html", body: "<p>login</p>" });
        return route.fulfill({ status: 201, json: { data: { orderId: "order1", orderNo: "TEST-1" } } });
      }
      if (url.pathname !== "/") return route.abort();
      return route.fulfill({ contentType: "text/html", body: `<main></main><script type="module">
        import * as queue from "/pos-offline-queue";
        import * as sync from "/pos-offline-sync";
        import { saveForReload, takeReload } from "/pos-recovery";
        const item = {itemId:"coffee",variantId:"hot",qty:1};
        document.title = JSON.stringify(takeReload("scope"));
        window.addEventListener("pagehide", () => saveForReload("scope", [item], window.review === true));
        window.other = async () => {
          await queue.enqueueOrder("legacy", {items:[item]});
          await queue.enqueueOrder("different-owner", {items:[item]}, {}, {context:"other"});
        };
        window.ids = async () => (await queue.listQueue()).map(q => q.id).sort();
        window.seed = () => queue.enqueueOrder("same-attempt", { items:[item] }, {}, {context:"owner"});
        window.addProof = async () => {
          await queue.enqueueOrder("proof-test", {paymentMethod:"Cash", orderType:"takeaway",
            guestName:"private", items:[{...item, note:"private"}],
            offline:{offlineNo:"OFF-T-0001",soldAt:new Date().toISOString(),cashSessionId:"test-shift"}
          }, {total:5000}, {offlineNo:"OFF-T-0001",context:"owner"});
          await queue.markFailed("proof-test", "Periksa", true);
        };
        window.prove = async () => {
          const row = (await queue.listQueue()).find(q => q.id === "proof-test");
          return row ? queue.reconcileOfflineCash(row, "owner") : false;
        };
        window.start = () => sync.startSyncWorker("owner");
        window.statusOfSale = async () => (await queue.listQueue()).find(q => q.id === "same-attempt")?.status || "empty";
        window.advance = () => { const base = Date.now(); Date.now = () => base + 61000; sync.triggerSyncNow(); };
      </script>` });
    });
    const a = await context.newPage();
    const b = await context.newPage();
    await a.goto("https://garage.test/");
    await b.goto("https://garage.test/");
    await a.reload();
    expect(JSON.parse(await a.title())).toEqual({ review: false, items: [{ itemId: "coffee", variantId: "hot", qty: 1 }] });
    await a.evaluate("window.review = true");
    await a.reload();
    expect(JSON.parse(await a.title())).toEqual({ review: true });
    await a.evaluate("window.other()");
    await a.evaluate("window.seed()");
    await Promise.all([a.evaluate("window.start()"), b.evaluate("window.start()")]);
    await expect.poll(() => a.evaluate("window.statusOfSale()"), { timeout: 5000 }).toBe("failed");
    expect(keys).toEqual(["same-attempt"]);
    await expect(b.evaluate("window.seed()")).rejects.toThrow(/sudah ada dalam antrean/);
    expect(await a.evaluate("window.statusOfSale()")).toBe("failed");
    await Promise.all([a.evaluate("window.advance()"), b.evaluate("window.advance()")]);
    await expect.poll(() => a.evaluate("window.statusOfSale()"), { timeout: 5000 }).toBe("empty");
    expect(keys).toEqual(["same-attempt", "same-attempt"]);
    await a.evaluate("window.addProof()");
    expect(await a.evaluate("window.prove()")).toBe(false);
    expect(await a.evaluate("window.ids()")).toContain("proof-test");
    const checked = await Promise.all([a.evaluate("window.prove()"), b.evaluate("window.prove()")]);
    expect(checked.filter(Boolean)).toHaveLength(1);
    expect(await a.evaluate("window.ids()")).toEqual(["different-owner", "legacy"]);
    expect(keys).toHaveLength(2);
  } finally {
    await browser.close();
  }
}, 45000);
