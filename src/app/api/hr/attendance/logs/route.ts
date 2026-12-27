import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { employeeAttendances, staffProfiles, user } from "@/db/schema";
import { requirePermission } from "@/lib/server-auth";
import { eq, and, gte, lt, desc } from "drizzle-orm";
import { jakartaDayRange } from "@/lib/attendance";
import { fail } from "@/lib/api-response";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const session = await requirePermission("staff:manage");
    if (session.response) return session.response;

    const db = await getDb();
    const { searchParams } = new URL(req.url);

    // Ringkasan dashboard hanya memerlukan identitas dan waktu, tanpa GPS atau foto.
    const scope = searchParams.get("scope");
    const { start, end } = jakartaDayRange();

    const outletId = session.data.profile.outlet.id;
    const summary = searchParams.get("view") === "summary";
    const query = db
      .select({
        id: employeeAttendances.id,
        staffId: employeeAttendances.staffId,
        action: employeeAttendances.action,
        timestamp: employeeAttendances.timestamp,
        status: employeeAttendances.status,
        ...(summary ? {} : {
          latitude: employeeAttendances.latitude,
          longitude: employeeAttendances.longitude,
          distanceMeters: employeeAttendances.distanceMeters,
          photoUrl: employeeAttendances.photoUrl,
        }),
        role: staffProfiles.role,
        name: user.name,
      })
      .from(employeeAttendances)
      .leftJoin(staffProfiles, eq(employeeAttendances.staffId, staffProfiles.id))
      .leftJoin(user, eq(staffProfiles.userId, user.id))
      .where(and(
        eq(employeeAttendances.outletId, outletId),
        eq(staffProfiles.outletId, outletId),
        scope === "all" ? undefined : gte(employeeAttendances.timestamp, start),
        scope === "all" ? undefined : lt(employeeAttendances.timestamp, end),
      ))
      .orderBy(desc(employeeAttendances.timestamp), desc(employeeAttendances.createdAt));
    const logs = await (scope === "all" ? query.limit(200) : query);

    const enriched = logs.map((log) => ({
      ...log,
      name: log.name ?? "Staf tidak dikenal",
      role: log.role ?? "—",
    }));

    return NextResponse.json({ logs: enriched }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Failed to fetch attendance logs:", error);
    return fail(500, "INTERNAL_ERROR", "Internal server error");
  }
}
