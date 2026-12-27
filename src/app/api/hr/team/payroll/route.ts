import { NextResponse } from "next/server";
import { isPayrollV2Enabled } from "@/lib/garage-payroll-settings";
import { z } from "zod";
import { getDb } from "@/db";
import { staffSalaries, staffPayrolls, staffProfiles, user, kpiEvaluations, employeeAttendances, staffAdvances } from "@/db/schema";
import { requirePermission } from "@/lib/server-auth";
import { and, eq, gte, lt, inArray } from "drizzle-orm";
import { computeWorkedStats, formatWorkedHours } from "@/lib/attendance";
import { fail, readJson } from "@/lib/api-response";

const payrollMonth = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
const payrollNumLike = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().nonnegative().max(2147483647));
const payrollBodySchema = z.object({
  action: z.string().optional(),
  staffId: z.string().uuid(),
  period: payrollMonth.optional(),
  revision: z.string().nullable().optional(),
  baseSalary: payrollNumLike.optional(),
  allowance: payrollNumLike.optional(),
  bonus: payrollNumLike.optional(),
  deduction: payrollNumLike.optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export async function GET(req: Request) {
  try {
    const session = await requirePermission("finance:read");
    if (session.response) return session.response;

    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period"); // YYYY-MM

    if (!period || !payrollMonth.safeParse(period).success) {
      return fail(400, "VALIDATION_ERROR", "period is required");
    }

    const db = await getDb();

    const outletId = session.data.profile.outlet.id;
    const reply = (payrolls: unknown[]) => NextResponse.json(
      { payrolls, period, readOnly: isPayrollV2Enabled() },
      { headers: { "Cache-Control": "private, no-store" } },
    );
    const staffList = await db
      .select({
        id: staffProfiles.id,
        role: staffProfiles.role,
        name: user.name,
        email: user.email,
        outletId: staffProfiles.outletId,
      })
      .from(staffProfiles)
      .innerJoin(user, eq(staffProfiles.userId, user.id))
      .where(and(eq(staffProfiles.status, "active"), eq(staffProfiles.outletId, outletId)));
    const ids = staffList.map(st => st.id);
    if (!ids.length) return reply([]);

    // 2. Fetch master base salaries
    const baseSalaries = await db.select().from(staffSalaries).where(inArray(staffSalaries.staffId, ids));
    const salaryMap = new Map(baseSalaries.map(s => [s.staffId, s]));

    // 3. Fetch saved payroll records for the period
    const savedPayrolls = await db
      .select()
      .from(staffPayrolls)
      .where(and(eq(staffPayrolls.period, period), inArray(staffPayrolls.staffId, ids)));
    const payrollMap = new Map(savedPayrolls.map(p => [p.staffId, p]));

    // 4. Fetch KPI evaluations for calculations
    const kpiEvals = await db
      .select()
      .from(kpiEvaluations)
      .where(and(eq(kpiEvaluations.period, period), inArray(kpiEvaluations.staffId, ids)));
    const kpiMap = new Map(kpiEvals.map(k => [k.staffId, k.score]));

    // 5. Fetch approved cash advances (kasbon) in this period
    const approvedAdvances = await db
      .select()
      .from(staffAdvances)
      .where(
        and(
          inArray(staffAdvances.staffId, ids),
          eq(staffAdvances.period, period),
          eq(staffAdvances.status, "approved")
        )
      );

    const advanceMap = new Map<string, number>();
    approvedAdvances.forEach((adv) => {
      const current = advanceMap.get(adv.staffId) || 0;
      advanceMap.set(adv.staffId, current + adv.amount);
    });

    // 6. Absensi sepanjang periode -> jam kerja, hari hadir, jumlah telat.
    // period = "YYYY-MM"; rentang [bulan, bulan+1).
    const [yearText, monthText] = period.split("-");
    const year = Number(yearText);
    const month = Number(monthText); // 1-12
    const attendanceStatsMap = new Map<string, ReturnType<typeof computeWorkedStats>>();
    if (Number.isFinite(year) && Number.isFinite(month)) {
      const periodStart = new Date(Date.UTC(year, month - 1, 1) - 7 * 60 * 60 * 1000);
      const periodEnd = new Date(Date.UTC(year, month, 1) - 7 * 60 * 60 * 1000);
      const punches = await db
        .select({
          staffId: employeeAttendances.staffId,
          action: employeeAttendances.action,
          timestamp: employeeAttendances.timestamp,
          status: employeeAttendances.status,
        })
        .from(employeeAttendances)
        .where(
          and(
            eq(employeeAttendances.outletId, outletId),
            inArray(employeeAttendances.staffId, ids),
            gte(employeeAttendances.timestamp, periodStart),
            lt(employeeAttendances.timestamp, periodEnd),
          ),
        );
      const byStaff = new Map<string, typeof punches>();
      for (const p of punches) {
        const list = byStaff.get(p.staffId) ?? [];
        list.push(p);
        byStaff.set(p.staffId, list);
      }
      for (const [staffId, list] of byStaff) {
        attendanceStatsMap.set(staffId, computeWorkedStats(list));
      }
    }

    // Enrich the staff list with payroll calculation data
    const payrollList = staffList.map((st) => {
      const masterSal = salaryMap.get(st.id);
      const savedPay = payrollMap.get(st.id);
      const kpiScore = kpiMap.get(st.id) || 0;

      // Base & Fixed Allowance defaults (2,500,000 to 5,000,000 depending on role if not set)
      const baseSalary = masterSal?.baseSalary ?? (
        st.role === "Owner" ? 5000000 :
        st.role === "Manajer" ? 4000000 :
        st.role === "Kasir" ? 3200000 : 2500000
      );
      const allowance = masterSal?.allowance ?? 300000;

      // Auto Bonus calculation from KPI:
      // KPI A (score >= 90): +250,000, KPI B (80 - 89): +100,000
      let autoBonus = 0;
      if (kpiScore >= 90) autoBonus = 250000;
      else if (kpiScore >= 80) autoBonus = 100000;

      // Auto Deduction calculation (includes approved cash advances!)
      const autoDeduction = advanceMap.get(st.id) || 0;

      const att = attendanceStatsMap.get(st.id);

      return {
        staffId: st.id,
        name: st.name,
        role: st.role,
        outletId: st.outletId,
        kpiScore,

        // Statistik absensi periode (display & verifikasi payroll)
        presentDays: att?.presentDays ?? 0,
        workedMinutes: att?.workedMinutes ?? 0,
        workedHoursLabel: att ? formatWorkedHours(att.workedMinutes) : "0j 0m",
        lateCount: att?.lateCount ?? 0,
        earlyLeaveCount: att?.earlyLeaveCount ?? 0,
        unpairedCount: att?.unpairedCount ?? 0,
        
        // Master Configs
        masterBaseSalary: masterSal?.baseSalary ?? 0,
        masterAllowance: masterSal?.allowance ?? 0,

        // Monthly payroll dynamic stats
        baseSalary: savedPay?.baseSalary ?? baseSalary,
        allowance: savedPay?.allowance ?? allowance,
        bonus: savedPay ? savedPay.bonus : autoBonus,
        deduction: savedPay ? savedPay.deduction : autoDeduction,
        netSalary: savedPay ? savedPay.netSalary : (baseSalary + allowance + autoBonus - autoDeduction),
        status: savedPay?.status ?? "draft",
        paidAt: savedPay?.paidAt ?? null,
        notes: savedPay?.notes ?? "",
        payrollId: savedPay?.id ?? null,
        revision: savedPay?.updatedAt.toISOString() ?? null,
        
        // Default suggestions
        suggestedBonus: autoBonus,
        suggestedDeduction: autoDeduction,
      };
    });

    return reply(payrollList);
  } catch (error) {
    console.error("Failed to fetch payroll data:", error);
    return fail(500, "INTERNAL_ERROR", "Internal server error");
  }
}

export async function POST(req: Request) {
  try {
    const session = await requirePermission("finance:write");
    if (session.response) return session.response;
    if (isPayrollV2Enabled()) {
      return fail(
        409,
        "PAYROLL_V2_ACTIVE",
        "Payroll V2 aktif — gaji, kasbon & pembayaran dikelola di menu Payroll (/owner/payroll). Data di sini hanya riwayat.",
      );
    }

    const parsed = await readJson(req, payrollBodySchema);
    if (parsed.error) return parsed.error;
    const { action, staffId, period, baseSalary, allowance, bonus, deduction, notes, revision } = parsed.data;
    if (baseSalary === undefined || allowance === undefined) {
      return fail(400, "VALIDATION_ERROR", "Lengkapi gaji pokok dan tunjangan.");
    }
    const db = await getDb();
    const outletId = session.data.profile.outlet.id;
    return await db.transaction(async tx => {
      // Serialisasi juga saat draf pertama belum ada. Profil tidak boleh pindah outlet saat ditulis.
      const [staff] = await tx.select({ id: staffProfiles.id }).from(staffProfiles)
        .where(and(eq(staffProfiles.id, staffId), eq(staffProfiles.outletId, outletId), eq(staffProfiles.status, "active")))
        .for("update");
      if (!staff) return fail(404, "STAFF_NOT_FOUND", "Staf tidak tersedia di outlet ini.");
      if (action === "save_base_salary") {
        const rows = await tx.select().from(staffSalaries).where(eq(staffSalaries.staffId, staffId)).limit(2);
        if (rows.length > 1) return fail(409, "DUPLICATE", "Ada dua pengaturan gaji. Periksa dahulu.");
        if (rows.length) {
          await tx.update(staffSalaries).set({ baseSalary, allowance, updatedAt: new Date() })
            .where(eq(staffSalaries.id, rows[0].id));
        } else await tx.insert(staffSalaries).values({ staffId, baseSalary, allowance });
        return NextResponse.json({ success: true });
      }
      if ((action !== "save_monthly_payroll" && action !== "pay_salary") || !period ||
          bonus === undefined || deduction === undefined || revision === undefined) {
        return fail(400, "VALIDATION_ERROR", "Muat ulang dan periksa seluruh komponen gaji.");
      }
      const netSalary = baseSalary + allowance + bonus - deduction;
      if (netSalary < 0 || netSalary > 2147483647) return fail(400, "INVALID_NET", "Gaji bersih di luar batas.");
      const rows = await tx.select().from(staffPayrolls)
        .where(and(eq(staffPayrolls.staffId, staffId), eq(staffPayrolls.period, period))).limit(2).for("update");
      const existing = rows[0];
      if (rows.length > 1 || (existing && existing.status !== "draft") ||
          (existing?.updatedAt.toISOString() ?? null) !== revision) {
        return fail(409, "PAYROLL_CHANGED", "Rekap berubah, terkunci atau ganda. Periksa kembali sebelum membayar.");
      }
      const paid = action === "pay_salary";
      const updatedAt = new Date(Math.max(Date.now(), (existing?.updatedAt.getTime() ?? 0) + 1));
      const values = { baseSalary, allowance, bonus, deduction, netSalary, notes: notes || null,
        status: paid ? "paid" : "draft", paidAt: paid ? updatedAt : null, updatedAt };
      if (existing) await tx.update(staffPayrolls).set(values).where(eq(staffPayrolls.id, existing.id));
      else await tx.insert(staffPayrolls).values({ ...values, staffId, period });
      return NextResponse.json({ success: true });
    });
  } catch (error) {
    console.error("Failed to manage payroll:", error);
    return fail(500, "INTERNAL_ERROR", "Internal server error");
  }
}
