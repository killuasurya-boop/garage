// Sesi akses meja — menu digital V3 F2 (Owner 1 Des 2026, docs/digital-menu-v3/AUDIT-2026-11-30.md).
// Kasir membuka meja (pilih lantai Bawah/Atas → meja) → kode 6 digit. Tamu membuka QR umum, mengisi nomor meja + kode →
// HP menerima token (cookie httpOnly) yang terikat ke `accessSessionId` meja itu. Buka ulang / reset kode / kosongkan meja
// mengganti atau menghapus `accessSessionId` → token lama otomatis tidak berlaku. Teman semeja = kode sama = sesi sama.
// Aturan murni + tanda tangan token (HMAC-SHA256, secret server, awalan domain "table-access").
import { createHmac, randomInt, timingSafeEqual } from "crypto";

import { memberAuthSecret } from "@/lib/member-auth";

export const TABLE_ACCESS_COOKIE = "garage_table_access";
export const TABLE_ACCESS_CODE_LENGTH = 6;
export const DEFAULT_TABLE_ACCESS_MAX_HOURS = 6;

/** Lantai 1 = Bawah, Lantai 2 = Atas (sama dengan `defaultTableFloor`: meja 01–25 bawah, 26–50 atas). */
export const TABLE_ACCESS_FLOORS = [
  { floor: 1, label: "Bawah" },
  { floor: 2, label: "Atas" },
] as const;

export function floorLabel(floor: number | null | undefined) {
  const found = TABLE_ACCESS_FLOORS.find((entry) => entry.floor === floor);
  return found ? `Lantai ${found.label}` : floor ? `Lantai ${floor}` : "Lantai";
}

export function newAccessCode() {
  return String(randomInt(0, 10 ** TABLE_ACCESS_CODE_LENGTH)).padStart(TABLE_ACCESS_CODE_LENGTH, "0");
}

export function normalizeAccessCode(value: unknown) {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\s+/g, "");
  return new RegExp(`^\\d{${TABLE_ACCESS_CODE_LENGTH}}$`).test(digits) ? digits : null;
}

/** Bandingkan kode waktu-konstan (panjang tetap 6). */
export function accessCodeMatches(expected: string | null | undefined, given: string | null | undefined) {
  if (!expected || !given || expected.length !== given.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}

export function accessSessionExpiresAt(openedAt: Date, maxHours: number) {
  return new Date(openedAt.getTime() + Math.max(1, maxHours) * 3_600_000);
}

export function accessSessionExpired(openedAt: Date | null | undefined, now: Date, maxHours: number) {
  if (!openedAt) return true;
  return now.getTime() >= accessSessionExpiresAt(openedAt, maxHours).getTime();
}

export type TableAccessClaims = {
  outletId: string;
  tableNumber: string;
  accessSessionId: string;
  /** Detik epoch. */
  exp: number;
};

function sign(body: string) {
  return createHmac("sha256", `table-access:${memberAuthSecret()}`).update(body).digest("base64url");
}

export function signTableAccess(claims: TableAccessClaims) {
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${sign(body)}`;
}

/** Token sah & belum kedaluwarsa → klaim; selain itu null (dipalsukan, rusak, kedaluwarsa). */
export function verifyTableAccess(token: string | null | undefined, now = new Date()): TableAccessClaims | null {
  if (!token || token.length > 1024) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<TableAccessClaims>;
    if (
      typeof claims.outletId !== "string" ||
      typeof claims.tableNumber !== "string" ||
      typeof claims.accessSessionId !== "string" ||
      typeof claims.exp !== "number"
    ) {
      return null;
    }
    if (claims.exp * 1000 <= now.getTime()) return null;
    return claims as TableAccessClaims;
  } catch {
    return null;
  }
}
