import { afterEach, expect, it, vi } from "vitest";
import type { GarageMe } from "./garage-api-types";
import { checkStaffContext, matchesContext, announceStaffChange } from "./staff-context";
import { staffPageFailure } from "./staff-page-failure";

const me: GarageMe = {
  user: { id: "staff-a", name: "Test", email: "a@example.test" },
  outlet: { id: "outlet-a", code: "A", name: "Test", timezone: "Asia/Jakarta" },
  role: "Kasir", workstation: null, shift: "test", device: "test",
};
afterEach(() => { vi.unstubAllGlobals(); });
const check = (path = "/os?module=pos&private=discard") =>
  checkStaffContext(me, path, new AbortController().signal);

it("uses the real API client and a single uncached GET", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: me }));
  vi.stubGlobal("fetch", fetch);
  expect(await check()).toBeNull();
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/me", expect.objectContaining({
    method: "GET", credentials: "same-origin", cache: "no-store",
  }));
});

it.each([
  { ...me, user: { ...me.user, id: "staff-b" } },
  { ...me, outlet: { ...me.outlet, id: "outlet-b" } },
  { ...me, role: "Owner" as const },
  { ...me, workstation: "bar" },
])("rejects changes to staff context %#", async (current) => {
  expect(matchesContext(current, me)).toBe(false);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: current })));
  expect((await check())?.target).toBe("/os");
});

it.each([
  [401, "UNAUTHENTICATED", "/login?next=%2Fos%3Fmodule%3Dpos&reason=SESSION_EXPIRED"],
  [403, "FORBIDDEN", "/access-denied"],
  [403, "TWO_FACTOR_REQUIRED", "/control/2fa?enforced=1"],
  [403, "PASSWORD_RESET_REQUIRED", "/account/password?required=1"],
  [403, "ACCOUNT_SUSPENDED", "/login?reason=ACCOUNT_SUSPENDED"],
] as const)("handles %s %s consistently with protected pages", async (status, code, target) => {
  const response = Response.json({ error: { code } }, { status });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response.clone()));
  expect((await check())?.target).toBe(target);
  expect(await staffPageFailure(response, "/os?module=pos&private=discard")).toBe(target);
});

it("keeps the dedicated tablet login after a confirmed 401", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 401 })));
  expect((await check("/pos"))?.target).toBe("/pos-login");
});

it.each([500, 502, 503])("blocks on %s without sending staff to login", async (status) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("error", { status })));
  const issue = await check();
  expect(issue?.message).toContain("Layanan");
  expect(issue?.target).toBeUndefined();
  await expect(staffPageFailure(new Response(null, { status }), "/pos")).rejects.toThrow();
});

it("blocks on network loss without retrying or redirecting", async () => {
  const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
  vi.stubGlobal("fetch", fetch);
  const issue = await check();
  expect(issue?.message).toContain("Koneksi");
  expect(issue?.target).toBeUndefined();
  expect(fetch).toHaveBeenCalledOnce();
});

it("does not accept an empty success as an authorized profile", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
  expect((await check())?.message).toBeTruthy();
});

it("sends only an invalidation, never staff or order data", () => {
  const postMessage = vi.fn();
  const close = vi.fn();
  vi.stubGlobal("BroadcastChannel", class { postMessage = postMessage; close = close; });
  announceStaffChange();
  expect(postMessage).toHaveBeenCalledExactlyOnceWith("check");
  expect(close).toHaveBeenCalledOnce();
});
