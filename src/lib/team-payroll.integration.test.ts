import { expect, test, vi } from "vitest";
import { setupGarageTestDb, seedGarageBasics, teardownGarageTestDb } from "./test-helpers/garage-test-db";
let outletId: string;
vi.mock("@/lib/server-auth", () => ({
  requirePermission: async () => ({ data: { profile: { outlet: { id: outletId } } } }),
}));

test("Payroll bulanan menjaga batas outlet, revisi, pembayaran paralel dan mode V2", async () => {
  const t = await setupGarageTestDb();
  try {
    vi.stubEnv("PAYROLL_V2_ENABLED", "false");
    const seed = await seedGarageBasics(t);
    outletId = seed.outletId;
    const db = t.getDb();
    const { outlets, user, staffProfiles, staffPayrolls } = t.schema;
    const [other] = await db.insert(outlets).values({ code: "OTHER", name: "Outlet B" }).returning();
    await db.insert(user).values({ id: "other", name: "Staff Test", email: "other@example.test" });
    const [a, b] = await db.insert(staffProfiles).values([
      { userId: seed.userId, outletId, role: "Kasir" },
      { userId: "other", outletId: other.id, role: "Kasir" },
    ]).returning();
    const route = await import("@/app/api/hr/team/payroll/route");
    const pdf = await import("@/app/api/hr/team/payroll/pdf/route");
    const period = "2026-09";
    const url = "http://localhost/api/hr/team/payroll";
    const read = () => route.GET(new Request(url + "?period=" + period));
    const input = {
      staffId: a.id, period, revision: null, action: "pay_salary", baseSalary: 1000000,
      allowance: 200000, bonus: 30000, deduction: 50000,
    };
    const submit = (changes: Record<string, unknown> = {}) => route.POST(new Request(url, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, ...changes }),
    }));
    await db.insert(staffPayrolls).values({ staffId: b.id, period, baseSalary: 1000000, allowance: 200000, bonus: 30000, deduction: 50000, netSalary: 1180000 });
    const res = await read();
    expect(res.headers.get("cache-control")).toContain("no-store");
    const list = (await res.json()).payrolls;
    expect(list.map((row: { staffId: string }) => row.staffId)).toEqual([a.id]);
    expect((await pdf.GET(new Request(url + "/pdf?period=" + period + "&staffId=" + b.id))).status).toBe(404);
    expect((await submit({ staffId: b.id })).status).toBe(404);
    expect((await submit({ action: "save_base_salary", staffId: b.id })).status).toBe(404);
    for (const bad of [{ period: "2026-13" }, { bonus: "100abc" }, { bonus: -5 }, { deduction: 2000000 }, { revision: undefined }]) {
      expect((await submit(bad)).status).toBe(400);
    }
    expect((await submit({ action: "save_monthly_payroll" })).status).toBe(200);
    expect((await submit()).status).toBe(409);
    const { revision } = (await (await read()).json()).payrolls[0];
    const results = await Promise.all([submit({ revision }), submit({ revision })]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const paid = (await (await read()).json()).payrolls[0];
    expect(paid).toMatchObject({ status: "paid", netSalary: 1180000 });
    expect((await submit({ action: "save_monthly_payroll", revision: paid.revision, bonus: 1 })).status).toBe(409);
    expect(await db.select().from(staffPayrolls)).toHaveLength(2);
    vi.stubEnv("PAYROLL_V2_ENABLED", "true");
    expect((await (await read()).json()).readOnly).toBe(true);
    expect((await submit({ period: "2026-10" })).status).toBe(409);
  } finally {
    vi.unstubAllEnvs();
    await teardownGarageTestDb(t);
  }
}, 90000);
