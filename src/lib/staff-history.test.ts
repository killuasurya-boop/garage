import { afterEach, expect, it, vi } from "vitest";
import { createShellHistory, posExitMessage, previousStaffEntry, shellTarget } from "./staff-history";
import { safeReturnTo } from "./staff-return";

afterEach(() => { vi.unstubAllGlobals(); });

it("maps shell routes without interpreting other staff pages as modules", () => {
  expect(shellTarget("/os", "?module=crm")).toBe("crm");
  expect(shellTarget("/pos", "?module=finance")).toBe("pos");
  expect(shellTarget("/dashboard", "")).toBe("dashboard");
  expect(shellTarget("/shift", "?module=crm")).toBeNull();
});

it("restores independent scroll positions on back and forward and forgets them on clear", () => {
  const history = {
    state: null as unknown, back: vi.fn(),
    pushState: vi.fn((value: unknown) => { history.state = value; }),
  };
  vi.stubGlobal("history", history);
  vi.stubGlobal("window", {});
  const nav = createShellHistory();
  expect(nav.back()).toBe(false);
  nav.push("crm", 210);
  const crm = history.state;
  expect(history.pushState).toHaveBeenCalledWith({ garageEntry: expect.any(String) }, "", "/os?module=crm");
  nav.push("pos", 99);
  const pos = history.state;
  expect(nav.back()).toBe(true);
  expect(history.back).toHaveBeenCalledOnce();
  history.state = crm;
  expect(nav.pop(12)).toBe(99);
  history.state = pos;
  expect(nav.pop(30)).toBe(12);
  expect(createShellHistory().back()).toBe(false);
  nav.clear();
  expect(nav.back()).toBe(false);
  history.state = crm;
  expect(nav.pop(0)).toBe(0);
});

it.each([
  ["https://garage.test/os?module=crm", true],
  ["https://elsewhere.test/os", false],
  ["https://garage.test/login", false],
  ["https://garage.test/partners", false],
  [null, false],
] as const)("checks the real previous entry %s", (url, allowed) => {
  vi.stubGlobal("location", new URL("https://garage.test/partners"));
  vi.stubGlobal("window", { navigation: {
    currentEntry: { index: 4 },
    entries: () => [{ index: 2, url: "https://garage.test/os" }, { index: 3, url }],
  } });
  expect(previousStaffEntry()).toBe(allowed);
});

it("blocks POS exit until payment, shift and basket are clear", () => {
  expect(posExitMessage(true, false, 0)).toBeTruthy();
  expect(posExitMessage(false, true, 0)).toBeTruthy();
  expect(posExitMessage(false, false, 1)).toBeTruthy();
  expect(posExitMessage(false, false, 0)).toBeNull();
});

it("keeps the daily tab without forwarding private query values", () => {
  expect(safeReturnTo("/shift?tab=daily&id=123")).toBe("/shift?tab=daily");
});
