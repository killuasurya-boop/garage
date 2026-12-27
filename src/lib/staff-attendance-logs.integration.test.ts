import { expect, test, vi } from "vitest";
import { setupGarageTestDb, seedGarageBasics, teardownGarageTestDb } from "./test-helpers/garage-test-db";
import { staffAttendanceSummary, validAttendanceLogs } from "./staff-attendance-summary";

let outletId: string;
vi.mock("@/lib/server-auth", () => ({
  requirePermission: async () => ({ data: { profile: { outlet: { id: outletId } } } }),
}));

test("log absensi mengikuti outlet sesi dan profil, ringkasan tanpa bukti lokasi", async () => {
  const t = await setupGarageTestDb();
  try {
    const seed = await seedGarageBasics(t);
    outletId = seed.outletId;
    const db = t.getDb();
    const { outlets, user, staffProfiles, employeeAttendances } = t.schema;
    const [other] = await db.insert(outlets).values({ code: "OTHER", name: "Outlet B" }).returning();
    await db.insert(user).values({ id: "other", name: "Staff Test", email: "other@example.test" });
    const [a, b] = await db.insert(staffProfiles).values([
      { userId: seed.userId, outletId, role: "Kasir" },
      { userId: "other", outletId: other.id, role: "Kasir" },
    ]).returning();
    await db.insert(employeeAttendances).values([
      { staffId: a.id, outletId, action: "in", latitude: 1, photoUrl: "/example" },
      { staffId: b.id, outletId: other.id, action: "in" },
      { staffId: b.id, outletId, action: "in" },
      { staffId: a.id, outletId: other.id, action: "in" },
    ]);
    const { GET } = await import("@/app/api/hr/attendance/logs/route");
    for (const query of ["?scope=all", "?view=summary"]) {
      const res = await GET(new Request("http://localhost/api/hr/attendance/logs" + query));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("no-store");
      const { logs } = await res.json();
      expect(logs).toHaveLength(1);
      expect(logs[0].staffId).toBe(a.id);
      if (query.includes("summary")) {
        for (const key of ["photoUrl", "latitude", "longitude", "distanceMeters"]) expect(logs[0]).not.toHaveProperty(key);
      } else expect(logs[0].latitude).toBe(1);
    }
  } finally {
    await teardownGarageTestDb(t);
  }
}, 90000);

test("dua nama sama tetap terpisah, telat unik dan status terakhir berdasarkan waktu", () => {
  const punch = { staffId: "a", name: "Sama", timestamp: "2026-09-01T01:00:00Z", action: "in", status: "late" } as const;
  expect(staffAttendanceSummary([
    { ...punch, timestamp: "2026-09-01T02:00:00Z", action: "out" },
    punch, punch, { ...punch, staffId: "b", status: "normal" },
  ])).toEqual({ totalPunch: 4, present: 2, currentlyIn: 1, late: 1 });
  expect(validAttendanceLogs([{ ...punch, staffId: "" }])).toBe(false);
});
