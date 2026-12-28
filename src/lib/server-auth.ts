import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";

import { ensureDatabaseReady, getDb } from "@/db";
import { outlets, staffProfiles } from "@/db/schema";
import { fail } from "@/lib/api-response";
import { extractAgentKey, resolveAgentSession } from "@/lib/agent-api-key";
import { auth } from "@/lib/auth";
import type { Role } from "@/lib/garage-data";
import { canHandleMoney, canUseApiAs, MANAGEMENT_ROLES, rolePermissions, type Permission } from "@/lib/role-access";
import { ensureStaffProfileAccessColumns } from "@/lib/staff-profile-schema-compat";
import { API_PATH_HEADER, needsTwoFactorPolicyCheck } from "@/lib/two-factor-api-gate";

export const ACTIVE_OUTLET_COOKIE = "garage_active_outlet";

export function canSwitchOutlet(role: Role): boolean {
  return MANAGEMENT_ROLES.includes(role);
}

export type GarageSession = {
  session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;
  user: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>["user"];
  profile: {
    id: string;
    role: Role;
    shiftLabel: string;
    deviceLabel: string;
    passwordResetRequired: boolean;
    // Workstation Production Hub ("bar" | "dapur" | "all" | null). Lihat
    // canOperateStation di garage-production-rules.
    workstation?: string | null;
    // Jabatan (Barista, Koki, Asisten Koki, ...). Bersama workstation
    // menentukan kapabilitas akun role Kasir — lihat effectivePermissions.
    position?: string | null;
    outlet: {
      id: string;
      code: string;
      name: string;
      timezone: string;
    };
    /** Ada bila request memakai API key agent AI (lihat agent-api-key.ts). */
    agentKey?: { id: string; label: string; scope: "owner" | "manajer" | "readonly" } | null;
  };
};

/**
 * Sesi akun Better Auth TANPA syarat profil staf — hanya untuk pemohon akses
 * staf (I3, /api/staff-access/*). API key agent ditolak. Endpoint staf lain
 * tetap memakai requireGarageSession (pemohon = STAFF_PROFILE_MISSING).
 */
export async function requireAccountSession() {
  await ensureDatabaseReady();
  const requestHeaders = await headers();
  if (extractAgentKey(requestHeaders)) {
    return { data: null, response: fail(403, "AGENT_FORBIDDEN_PATH", "Endpoint ini tidak boleh diakses lewat API key agent.") };
  }
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session?.user) {
    return { data: null, response: fail(401, "UNAUTHENTICATED", "Silakan login atau daftar dulu.") };
  }
  return { data: session.user, response: null };
}

export async function requireGarageSession(allowedRoles?: Role[]) {
  await ensureDatabaseReady();

  const requestHeaders = await headers();
  // API key agent AI (OpenClaw / Hermes): sesi sintetis atas nama Owner pembuat key.
  const agentKey = extractAgentKey(requestHeaders);
  if (agentKey) {
    return resolveAgentSession(agentKey, requestHeaders, allowedRoles);
  }

  const session = await auth.api.getSession({
    headers: requestHeaders,
  });

  if (!session?.user) {
    return {
      data: null,
      response: fail(401, "UNAUTHENTICATED", "Silakan login ke Garage OS."),
    };
  }

  const db = getDb();
  await ensureStaffProfileAccessColumns(db);
  const [row] = await db
    .select({
      profileId: staffProfiles.id,
      role: staffProfiles.role,
      shiftLabel: staffProfiles.shiftLabel,
      deviceLabel: staffProfiles.deviceLabel,
      status: staffProfiles.status,
      lastLoginAt: staffProfiles.lastLoginAt,
      passwordResetRequired: staffProfiles.passwordResetRequired,
      workstation: staffProfiles.workstation,
      position: staffProfiles.position,
      outletId: outlets.id,
      outletCode: outlets.code,
      outletName: outlets.name,
      outletTimezone: outlets.timezone,
    })
    .from(staffProfiles)
    .innerJoin(outlets, eq(staffProfiles.outletId, outlets.id))
    .where(eq(staffProfiles.userId, session.user.id))
    .limit(1);

  if (!row) {
    return {
      data: null,
      response: fail(403, "STAFF_PROFILE_MISSING", "Profil staf Garage tidak ditemukan."),
    };
  }

  if (row.status === "suspended") {
    return {
      data: null,
      response: fail(403, "ACCOUNT_SUSPENDED", "Akun anda di-suspend oleh admin."),
    };
  }
  if (row.status !== "active") {
    return {
      data: null,
      response: fail(403, "ACCOUNT_INACTIVE", "Akun anda sudah tidak aktif. Hubungi Owner/Manajer."),
    };
  }

  if (!Object.prototype.hasOwnProperty.call(rolePermissions, row.role)) {
    return { data: null, response: fail(403, "FORBIDDEN", "Peran staf belum dikenali. Hubungi pengelola.") };
  }

  // Update lastLoginAt sekali per sesi: kalau session lebih baru dari last login,
  // berarti login baru → catat. Idempotent: hit kedua dst di sesi yang sama no-op.
  const sessionCreatedAt = new Date(session.session.createdAt);
  if (!row.lastLoginAt || sessionCreatedAt > row.lastLoginAt) {
    db
      .update(staffProfiles)
      .set({ lastLoginAt: sessionCreatedAt })
      .where(eq(staffProfiles.id, row.profileId))
      .catch(() => {
        // last-login update gak boleh blocking
      });
  }

  // Peran Panitia (Owner 18 Nov 2026): hanya rute yang EKSPLISIT mengizinkan "Panitia" (Ruang Panitia).
  // Ditolak terpusat di sini, termasuk rute lama yang menerima "semua peran" (requireGarageSession() tanpa daftar).
  if (row.role === "Panitia" && !allowedRoles?.includes("Panitia")) {
    return {
      data: null,
      response: fail(403, "PANITIA_ONLY", "Akun panitia hanya bisa membuka Ruang Panitia (/panitia)."),
    };
  }
  if (allowedRoles?.length && !allowedRoles.includes(row.role as Role)) {
    return {
      data: null,
      response: fail(403, "FORBIDDEN", "Role Anda tidak punya akses untuk aksi ini."),
    };
  }
  // Rute berbasis role (gudang, payroll, koreksi absen, …) juga diblok selama
  // password wajib diganti — sama seperti rute berbasis permission.
  if (allowedRoles?.length && row.passwordResetRequired) {
    return {
      data: null,
      response: fail(
        403,
        "PASSWORD_RESET_REQUIRED",
        "Ganti password akun Anda dulu (menu Akun → Ganti Password) sebelum memakai menu ini.",
      ),
    };
  }

  // Kebijakan 2FA wajib Owner/Manajer ditegakkan juga di API (dulu hanya
  // halaman lewat page-access). Policy dibaca hanya untuk akun tanpa 2FA.
  if (
    needsTwoFactorPolicyCheck({
      apiPath: requestHeaders.get(API_PATH_HEADER),
      role: row.role as Role,
      twoFactorEnabled: Boolean((session.user as { twoFactorEnabled?: boolean }).twoFactorEnabled),
    })
  ) {
    const { loadSettingsByKeys } = await import("@/lib/garage-settings-service");
    const policy = await loadSettingsByKeys(["securityRequire2faForOwner"]);
    if (policy["securityRequire2faForOwner"]) {
      return {
        data: null,
        response: fail(
          403,
          "TWO_FACTOR_REQUIRED",
          "Aktifkan 2FA dulu (Pengaturan → Keamanan → 2FA, /control/2fa) sebelum memakai menu Owner/Manajer.",
        ),
      };
    }
  }

  // Cek active outlet override dari cookie (hanya untuk role yg boleh switch).
  // Kalau cookie valid & outlet aktif, ganti outlet info di profile.
  let activeOutlet = {
    id: row.outletId,
    code: row.outletCode,
    name: row.outletName,
    timezone: row.outletTimezone,
  };

  if (canSwitchOutlet(row.role as Role)) {
    try {
      const cookieStore = await cookies();
      const overrideId = cookieStore.get(ACTIVE_OUTLET_COOKIE)?.value;
      // Preferensi lama yang rusak tidak boleh memicu error cast UUID di database.
      if (overrideId && overrideId !== row.outletId && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(overrideId)) {
        const [override] = await db
          .select({
            id: outlets.id,
            code: outlets.code,
            name: outlets.name,
            timezone: outlets.timezone,
            status: outlets.status,
          })
          .from(outlets)
          .where(eq(outlets.id, overrideId))
          .limit(1);
        if (override && override.status === "active") {
          activeOutlet = {
            id: override.id,
            code: override.code,
            name: override.name,
            timezone: override.timezone,
          };
        }
      }
    } catch {
      // Jangan proses permintaan di outlet bawaan ketika konteks aktif gagal dibaca.
      return { data: null, response: fail(503, "OUTLET_CONTEXT_UNAVAILABLE", "Outlet aktif belum dapat diperiksa. Coba lagi.") };
    }
  }

  return {
    data: {
      session,
      user: session.user,
      profile: {
        id: row.profileId,
        role: row.role as Role,
        shiftLabel: row.shiftLabel,
        deviceLabel: row.deviceLabel,
        passwordResetRequired: row.passwordResetRequired,
        workstation: row.workstation ?? null,
        position: row.position ?? null,
        outlet: activeOutlet,
      },
    } satisfies GarageSession,
    response: null,
  };
}

/**
 * Akun dengan kewajiban ganti password (akun baru / direset Owner) tidak boleh
 * memakai API operasional sampai password diganti. Halaman diarahkan oleh
 * page-access; API berizin ditolak di sini (dulu hanya halaman yang dicek).
 */
function passwordResetBlocked(session: { data: GarageSession }) {
  if (!session.data.profile.passwordResetRequired) return null;
  return {
    data: null,
    response: fail(
      403,
      "PASSWORD_RESET_REQUIRED",
      "Ganti password akun Anda dulu (menu Akun → Ganti Password) sebelum memakai kasir.",
    ),
  };
}

export async function requirePermission(permission: Permission) {
  const session = await requireGarageSession();
  if (session.response) {
    return session;
  }
  const resetBlocked = passwordResetBlocked(session);
  if (resetBlocked) return resetBlocked;

  if (!canUseApiAs(session.data.profile, permission)) {
    return {
      data: null,
      response: fail(403, "FORBIDDEN", "Akun Anda tidak punya akses untuk aksi ini."),
    };
  }

  return session;
}

/**
 * Aksi administratif order/invoice (ubah status/metode bayar, edit, batal,
 * hapus/arsip/pulihkan, riwayat): hanya Owner/Manajer. Dicek di backend —
 * tombol di UI hanya tampilan.
 */
export async function requireOwnerOrManager() {
  const session = await requirePermission("finance:write");
  if (session.response) return session;
  if (session.data.profile.role !== "Owner" && session.data.profile.role !== "Manajer") {
    return {
      data: null,
      response: fail(403, "FORBIDDEN", "Hanya Owner atau Manajer yang boleh melakukan aksi ini."),
    };
  }
  return session;
}

/**
 * Sesi untuk aksi uang (terima/tandai lunas, split bill, voucher, serah-terima
 * kas): hanya kasir (role Kasir tanpa workstation) + Owner/Manajer.
 */
export async function requireCashierSession() {
  const session = await requireGarageSession(["Owner", "Manajer", "Kasir"]);
  if (session.response) {
    return session;
  }
  const resetBlocked = passwordResetBlocked(session);
  if (resetBlocked) return resetBlocked;
  if (!canHandleMoney(session.data.profile)) {
    return {
      data: null,
      response: fail(403, "CASHIER_ONLY", "Hanya kasir yang boleh memegang uang/pembayaran."),
    };
  }
  return session;
}

/**
 * Semua akun staf yang login langsung (Owner, Manajer, Kasir termasuk Kasir-bar/dapur,
 * Waiter termasuk kurir). API key agent ditolak supaya jejak audit selalu orang nyata.
 * Dipakai untuk aksi operasional yang Owner izinkan untuk semua staf
 * (mis. memproses pesanan mitra atas nama mitra).
 *
 * `agentReadPermission`: khusus endpoint baca — API key agent tetap boleh bila punya izin itu
 * (perilaku lama endpoint tersebut tidak berubah untuk agent).
 */
export async function requireStaffSession(options: { agentReadPermission?: Permission } = {}) {
  const session = await requireGarageSession(["Owner", "Manajer", "Kasir", "Waiter"]);
  if (session.response) return session;
  const resetBlocked = passwordResetBlocked(session);
  if (resetBlocked) return resetBlocked;
  if (session.data.profile.agentKey) {
    if (options.agentReadPermission && canUseApiAs(session.data.profile, options.agentReadPermission)) return session;
    return {
      data: null,
      response: fail(403, "HUMAN_SESSION_REQUIRED", "Aksi ini hanya untuk staf yang login langsung."),
    };
  }
  return session;
}

export async function requireAnyPermission(permissions: Permission[]) {
  const session = await requireGarageSession();
  if (session.response) {
    return session;
  }
  const resetBlocked = passwordResetBlocked(session);
  if (resetBlocked) return resetBlocked;

  if (!permissions.some((permission) => canUseApiAs(session.data.profile, permission))) {
    return {
      data: null,
      response: fail(403, "FORBIDDEN", "Role Anda tidak punya akses untuk aksi ini."),
    };
  }

  return session;
}

/**
 * Sesi manusia (login cookie) saja — API key agent ditolak. Dipakai untuk aksi
 * yang tidak boleh dilakukan agent: kelola API key, keamanan akun.
 */
export async function requireHumanSession(allowedRoles?: Role[]) {
  const session = await requireGarageSession(allowedRoles);
  if (session.response) return session;
  if (session.data.profile.agentKey) {
    return {
      data: null,
      response: fail(403, "HUMAN_SESSION_REQUIRED", "Aksi ini hanya bisa dilakukan Owner yang login langsung, bukan lewat API key."),
    };
  }
  return session;
}
