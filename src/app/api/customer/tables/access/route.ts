import { z } from "zod";

import { fail, ok, readJson } from "@/lib/api-response";
import { TableAccessError, joinTableAccess, readTableAccess } from "@/lib/garage-service";
import { parseCookies, secureCookieAttribute } from "@/lib/member-auth";
import { rateLimit } from "@/lib/rate-limit";
import { TABLE_ACCESS_COOKIE } from "@/lib/table-access";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const joinSchema = z.object({
  table: z.string().trim().min(1).max(8),
  code: z.string().trim().min(6).max(12),
  outletId: z.string().regex(UUID).optional(),
});

function accessCookie(token: string, expiresAt: string, request: Request) {
  const maxAge = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
  return `${TABLE_ACCESS_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookieAttribute(request)}`;
}

function clearCookie(request: Request) {
  return `${TABLE_ACCESS_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookieAttribute(request)}`;
}

/**
 * Menu digital V3 F2: tamu memasukkan nomor meja + kode 6 digit dari kasir → cookie httpOnly sesi meja.
 * Batas: 20/mnt per IP + 6 percobaan per meja per IP / 10 mnt (kode tidak bisa ditebak beruntun).
 * Kode tidak pernah dikirim balik; respons hanya meja & lantai.
 */
export async function POST(request: Request) {
  const limited = rateLimit(request, "customer-table-access", { limit: 20, windowMs: 60_000 });
  if (limited) return limited;
  const body = await readJson(request, joinSchema);
  if (body.error) return body.error;
  const perTable = rateLimit(request, `customer-table-access:${body.data.table}`, { limit: 6, windowMs: 10 * 60_000 });
  if (perTable) return perTable;
  try {
    const result = await joinTableAccess({ tableNumber: body.data.table, code: body.data.code, outletId: body.data.outletId });
    const { token, ...publicResult } = result;
    return ok(publicResult, {
      headers: { "cache-control": "no-store", "set-cookie": accessCookie(token, result.expiresAt, request) },
    });
  } catch (error) {
    if (error instanceof TableAccessError) return fail(error.status, error.code, error.message);
    return fail(400, "TABLE_ACCESS_FAILED", error instanceof Error ? error.message : "Gagal masuk meja.");
  }
}

/** Meja HP ini (untuk banner); `null` bila belum masuk / sesi sudah ditutup kasir. */
export async function GET(request: Request) {
  const limited = rateLimit(request, "customer-table-access-read", { limit: 90, windowMs: 60_000 });
  if (limited) return limited;
  const access = await readTableAccess(parseCookies(request)[TABLE_ACCESS_COOKIE]);
  if (!access) {
    return ok(null, { headers: { "cache-control": "no-store", "set-cookie": clearCookie(request) } });
  }
  return ok(access, { headers: { "cache-control": "no-store" } });
}

/** Ganti meja / keluar: hapus cookie HP ini (sesi meja di kasir tetap). */
export async function DELETE(request: Request) {
  const limited = rateLimit(request, "customer-table-access-read", { limit: 90, windowMs: 60_000 });
  if (limited) return limited;
  return ok({ left: true }, { headers: { "cache-control": "no-store", "set-cookie": clearCookie(request) } });
}
