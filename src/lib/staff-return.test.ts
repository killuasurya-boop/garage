import { describe, expect, it } from "vitest";
import { safeReturnTo } from "./staff-return";

describe("staff login and two-factor return paths", () => {
  it.each([
    "/pos", "/os?module=finance", "/partners?tab=manage", "/partners?tab=pickup",
    "/shift?tab=history", "/sales-history", "/warehouse", "/control/cash-closing", "/panitia",
  ])("preserves %s across both redirects", (target) => {
    const query = new URLSearchParams({ next: target });
    const afterLogin = safeReturnTo(new URLSearchParams(query.toString()).get("next") ?? undefined);
    expect(safeReturnTo(afterLogin)).toBe(target);
  });

  it("rejects ambiguous and non-local destinations", () => {
    for (const value of [
      undefined, ["/pos", "/partners"], "//example.invalid", "https://example.invalid",
      "/\\example.invalid", "/%5Cexample.invalid", "%2F%2Fexample.invalid", "/%252Fexample.invalid",
      "/control/../pos", "/control/%2e%2e/pos", "/control/unknown", "/pos#fragment", "/pos\n",
    ]) expect(safeReturnTo(value)).toBe("/os");
  });

  it("rebuilds only approved context without carrying arbitrary values", () => {
    expect(safeReturnTo("/partners?tab=manage&q=sample&token=discard")).toBe("/partners?tab=manage");
    expect(safeReturnTo("/shift?tab=history&tab=active")).toBe("/shift");
    expect(safeReturnTo("/os?module=unknown")).toBe("/os");
    expect(safeReturnTo("/pos?order=123")).toBe("/pos");
  });
});
