import { describe, expect, it } from "vitest";
import { staffPageFailure } from "./staff-page-failure";
import { safeReturnTo } from "./staff-return";

describe("staff pages after server access checks", () => {
  it.each(["/partners?tab=manage", "/shift?tab=history", "/sales-history", "/warehouse"])(
    "retains %s after authentication", async (path) => {
      const redirect = await staffPageFailure(new Response(null, { status: 401 }), path);
      const url = new URL(redirect, "https://garage.test");
      expect(url.pathname).toBe("/login");
      expect(url.searchParams.get("reason")).toBe("SESSION_EXPIRED");
      expect(safeReturnTo(url.searchParams.get("next") ?? undefined)).toBe(path);
    },
  );

  it.each([
    ["FORBIDDEN", "/access-denied"],
    ["UNKNOWN", "/access-denied"],
    ["PASSWORD_RESET_REQUIRED", "/account/password?required=1"],
    ["TWO_FACTOR_REQUIRED", "/control/2fa?enforced=1"],
    ["PANITIA_ONLY", "/panitia"],
    ["ACCOUNT_INACTIVE", "/login?reason=ACCOUNT_INACTIVE"],
  ])("keeps the server restriction for %s", async (code, expected) => {
    const response = Response.json({ error: { code } }, { status: 403 });
    await expect(staffPageFailure(response, "/shift")).resolves.toBe(expected);
  });

  it("does not treat a service failure as an expired session", async () => {
    await expect(staffPageFailure(new Response(null, { status: 503 }), "/shift"))
      .rejects.toThrow("Pemeriksaan akses");
  });
});
