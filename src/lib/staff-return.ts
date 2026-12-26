// Positive lists only. Never forward the original query, free text or fragments.
const paths = new Set([
  "/os", "/dashboard", "/pos", "/partners", "/warehouse", "/warehouse/master", "/shift", "/sales-history",
  "/panitia", "/control",
  "/control/2fa",
  "/control/access-approval",
  "/control/admin",
  "/control/ai-command",
  "/control/ai-connect",
  "/control/ai-governance",
  "/control/aya-solver",
  "/control/branches",
  "/control/briefing",
  "/control/cash-closing",
  "/control/cashflow",
  "/control/compliance",
  "/control/customers",
  "/control/decision",
  "/control/design-system",
  "/control/event-finance",
  "/control/event-transparency",
  "/control/financial/closing",
  "/control/financial/intelligence",
  "/control/financial",
  "/control/financial/settings",
  "/control/health",
  "/control/hr",
  "/control/intelligence",
  "/control/inventory-intel",
  "/control/kitchen-ops",
  "/control/lineup",
  "/control/living-intelligence",
  "/control/menu-engineering",
  "/control/onboarding",
  "/control/operations",
  "/control/permissions",
  "/control/profitmax",
  "/control/registrations",
  "/control/risk",
  "/control/sales",
  "/control/security",
  "/control/settings",
  "/control/sponsors",
  "/control/themes",
  "/control/users",
]);
const modules = new Set([
  "dashboard",
  "ops-center",
  "events",
  "courier",
  "pos",
  "ai-agent",
  "kitchen",
  "waiter",
  "produk",
  "partners",
  "inventory",
  "finance",
  "crm",
  "membership",
  "marketing",
  "approvals",
  "website",
  "company-control",
  "earnings",
  "audit",
  "chat",
  "smart-notif",
  "team-management",
  "settings",
  "training",
  "recruitment",
  "absensi-v2",
  "wallet-gaji",
  "wallet-fee",
  "payroll-owner",
]);
const tabs: Record<string, string[]> = {
  "/partners": ["orders", "pickup", "finance", "manage", "applications"],
  "/shift": ["active", "history", "sales", "full", "petty", "incident", "daily"],
};

export function safeReturnTo(value?: string | string[]) {
  // Next has decoded the outer next parameter once. Never recursively decode paths.
  if (typeof value !== "string" || value.includes("\\") || value.includes("#")) return "/os";
  if (Array.from(value).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return "/os";
  const [path, query, extra] = value.split("?");
  if (extra !== undefined) return "/os";
  if (!paths.has(path)) return "/os";
  const params = new URLSearchParams(query);
  const key = path === "/os" ? "module" : "tab";
  const values = params.getAll(key);
  if (values.length !== 1) return path;
  const item = values[0];
  const valid = key === "module" ? modules.has(item) : tabs[path]?.includes(item);
  return valid ? path + "?" + key + "=" + item : path;
}
