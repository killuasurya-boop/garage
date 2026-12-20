import { eq, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { staffProfiles, user } from "@/db/schema";
import { resetUserPassword } from "@/lib/admin-user-service";

// Pemulihan darurat password Owner (Owner lupa password dan tidak ada Owner lain).
// Hanya dipanggil dari CLI src/db/owner-password-reset.ts yang dijalankan di VPS
// (butuh shell server + .env.production) — sengaja TIDAK ada endpoint HTTP.
// Reset memakai resetUserPassword: hash Better Auth, semua sesi dihapus,
// wajib ganti password saat login, dan tercatat di audit. 2FA tidak diubah.

export const RECOVERY_PASSWORD_MIN_LENGTH = 12;

export const OWNER_RECOVERY_AUDIT = {
  actorUserId: "system:vps-break-glass",
  actorName: "Pemulihan darurat (VPS)",
  deviceLabel: "vps-break-glass",
} as const;

export function normalizeRecoveryEmail(email: string) {
  return email.trim().toLowerCase();
}

/** "owner@garage.id" → "o***@garage.id" — aman untuk ditampilkan di terminal/log. */
export function maskEmail(email: string) {
  const value = normalizeRecoveryEmail(email);
  const at = value.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${value[0]}***${value.slice(at)}`;
}

export function validateRecoveryPassword(
  password: string,
  confirmation: string,
): { ok: true } | { error: string } {
  if (password.length < RECOVERY_PASSWORD_MIN_LENGTH) {
    return { error: `Password minimal ${RECOVERY_PASSWORD_MIN_LENGTH} karakter.` };
  }
  if (password.trim() !== password) {
    return { error: "Password tidak boleh diawali/diakhiri spasi." };
  }
  if (password !== confirmation) {
    return { error: "Kedua isian password tidak sama." };
  }
  return { ok: true };
}

export async function recoverOwnerPassword(
  email: string,
  newPassword: string,
): Promise<{ ok: true; maskedEmail: string } | { error: string }> {
  const normalized = normalizeRecoveryEmail(email);
  if (!normalized.includes("@")) return { error: "Email tidak valid." };

  const db = getDb();
  const [row] = await db
    .select({ userId: user.id, role: staffProfiles.role })
    .from(user)
    .leftJoin(staffProfiles, eq(staffProfiles.userId, user.id))
    .where(eq(sql`lower(${user.email})`, normalized))
    .limit(1);

  // Pesan sama untuk "tidak ada" dan "bukan Owner": skrip ini khusus akun Owner.
  if (!row || row.role !== "Owner") {
    return { error: "Akun Owner dengan email itu tidak ditemukan. Staf lain di-reset lewat Kelola Staff." };
  }

  const result = await resetUserPassword(row.userId, newPassword, { ...OWNER_RECOVERY_AUDIT });
  if ("error" in result) return { error: result.error };
  return { ok: true, maskedEmail: maskEmail(normalized) };
}
