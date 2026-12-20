import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { seedGarageBasics, setupGarageTestDb, teardownGarageTestDb, type GarageTestDb } from "@/lib/test-helpers/garage-test-db";

// Pemulihan darurat Owner (CLI di VPS): password diganti dengan hash Better Auth,
// semua sesi dihapus, wajib ganti password saat login, tercatat di audit.
// Akun non-Owner ditolak (staf lain lewat Kelola Staff).

let t: GarageTestDb;
const OWNER = "user-recovery-owner";
const KASIR = "user-recovery-kasir";
const OLD_PASSWORD = "password-lama-123";
const NEW_PASSWORD = "password-baru-2026";

beforeAll(async () => {
  t = await setupGarageTestDb();
  const { outletId } = await seedGarageBasics(t, { userId: OWNER });
  const d = t.getDb();
  const { auth } = await import("@/lib/auth");
  const oldHash = await (await auth.$context).password.hash(OLD_PASSWORD);

  await d.insert(t.schema.user).values({ id: KASIR, name: "Kasir", email: `${KASIR}@garage.id` });
  await d.insert(t.schema.staffProfiles).values([
    { userId: OWNER, outletId, role: "Owner", status: "active" },
    { userId: KASIR, outletId, role: "Kasir", status: "active" },
  ]).onConflictDoNothing();
  await d.update(t.schema.staffProfiles).set({ role: "Owner" }).where(eq(t.schema.staffProfiles.userId, OWNER));
  await d.insert(t.schema.account).values([
    { id: "acc-owner", userId: OWNER, accountId: OWNER, providerId: "credential", password: oldHash },
    { id: "acc-kasir", userId: KASIR, accountId: KASIR, providerId: "credential", password: oldHash },
  ]);
  await d.insert(t.schema.session).values({
    id: "sess-owner",
    userId: OWNER,
    token: "tok-owner-lama",
    expiresAt: new Date(Date.now() + 86_400_000),
  });
}, 90_000);

afterAll(async () => {
  if (t) await teardownGarageTestDb(t);
});

async function ownerPasswordHash(userId: string) {
  const [row] = await t
    .getDb()
    .select({ password: t.schema.account.password })
    .from(t.schema.account)
    .where(and(eq(t.schema.account.userId, userId), eq(t.schema.account.providerId, "credential")));
  return row?.password ?? "";
}

describe("recoverOwnerPassword", () => {
  it("menolak akun bukan Owner dan email tak dikenal, tanpa mengubah password", async () => {
    const { recoverOwnerPassword } = await import("@/lib/owner-recovery");
    const before = await ownerPasswordHash(KASIR);
    expect(await recoverOwnerPassword(`${KASIR}@garage.id`, NEW_PASSWORD)).toMatchObject({ error: expect.stringMatching(/Owner/) });
    expect(await recoverOwnerPassword("tidak-ada@garage.id", NEW_PASSWORD)).toMatchObject({ error: expect.any(String) });
    expect(await ownerPasswordHash(KASIR)).toBe(before);
  });

  it("mengganti password Owner, menghapus sesi, mewajibkan ganti password, dan mencatat audit", async () => {
    const { recoverOwnerPassword } = await import("@/lib/owner-recovery");
    const { auth } = await import("@/lib/auth");
    const ctx = await auth.$context;

    // Email beda huruf besar/kecil tetap cocok.
    const result = await recoverOwnerPassword(`  ${OWNER.toUpperCase()}@GARAGE.ID `, NEW_PASSWORD);
    expect(result).toEqual({ ok: true, maskedEmail: "u***@garage.id" });

    const hash = await ownerPasswordHash(OWNER);
    expect(hash).not.toContain(NEW_PASSWORD);
    expect(await ctx.password.verify({ hash, password: NEW_PASSWORD })).toBe(true);
    expect(await ctx.password.verify({ hash, password: OLD_PASSWORD })).toBe(false);

    const d = t.getDb();
    const sessions = await d.select().from(t.schema.session).where(eq(t.schema.session.userId, OWNER));
    expect(sessions).toHaveLength(0);

    const [profile] = await d
      .select({ passwordResetRequired: t.schema.staffProfiles.passwordResetRequired })
      .from(t.schema.staffProfiles)
      .where(eq(t.schema.staffProfiles.userId, OWNER));
    expect(profile.passwordResetRequired).toBe(true);

    const audits = await d
      .select()
      .from(t.schema.auditLogs)
      .where(and(eq(t.schema.auditLogs.action, "user.reset_password"), eq(t.schema.auditLogs.object, OWNER)));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actor: "Pemulihan darurat (VPS)", device: "vps-break-glass" });
    expect(JSON.stringify(audits[0].metadata ?? {})).not.toContain(NEW_PASSWORD);
  });
});
