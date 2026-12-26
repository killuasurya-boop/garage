import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const executablePath = ["/usr/bin/google-chrome", "/opt/google/chrome/chrome"].find(path => existsSync(path));
it.skipIf(!executablePath)("POS Back only acts on an enabled control and restores both scroll axes", async () => {
  const { chromium } = await import("@playwright/test");
  const ts = await import("typescript");
  const code = ts.transpileModule(readFileSync("src/lib/pos-panel-navigation.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => {
      if (route.request().url() !== "https://garage.test/pos") return route.abort();
      return route.fulfill({ contentType: "text/html", body: `
        <div role="dialog" data-state="open">
          <button data-pos-back disabled>Kembali</button>
          <div id="panel" style="height:80px;overflow:auto">
            <div data-sales-scroll style="width:200px;overflow:auto"></div>
          </div>
        </div>
        <script type="module">
          ${code}
          const btn = document.querySelector("button"), panel = document.querySelector("#panel");
          const table = document.querySelector("[data-sales-scroll]");
          btn.onclick = () => document.title = "back";
          document.title = "pending";
          stepBackInKiosk();
          if (document.title !== "pending") throw Error("pending payment dismissed");
          btn.disabled = false;
          const other = document.createElement("dialog");
          document.body.append(other);
          other.showModal();
          stepBackInKiosk();
          if (document.title !== "pending") throw Error("nested dialog dismissed");
          other.close();
          document.title = "ready";
          addEventListener("popstate", stepBackInKiosk);
          history.pushState({}, "", "/pos");
          restoreReportPosition(panel, 360, 230);
          setTimeout(() => { table.innerHTML = '<div style="width:800px;height:1000px">data</div>'; }, 100);
        </script>` });
    });
    await page.goto("https://garage.test/pos");
    expect(await page.title()).toBe("ready");
    await page.goBack();
    await expect.poll(() => page.title()).toBe("back");
    await expect.poll(() => page.evaluate(() => [
      document.querySelector("#panel")?.scrollTop,
      document.querySelector("[data-sales-scroll]")?.scrollLeft,
    ])).toEqual([360, 230]);
  } finally {
    await browser.close();
  }
}, 45000);
