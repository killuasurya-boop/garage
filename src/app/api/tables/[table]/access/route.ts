import { z } from "zod";

import { fail, ok, readJson, serviceErrorResponse } from "@/lib/api-response";
import { TableAccessError, openTableAccessSession, resetTableAccessCode } from "@/lib/garage-service";
import { requirePermission } from "@/lib/server-auth";

export const runtime = "nodejs";

const openSchema = z.object({ floor: z.number().int().min(1).max(9) });
const resetSchema = z.object({ reason: z.string().trim().min(3).max(160) });

type Params = { params: Promise<{ table: string }> };

function failure(error: unknown, fallback: string) {
  if (error instanceof TableAccessError) return fail(error.status, error.code, error.message);
  // Error lain (DB/driver/audit) tanpa SQL/stack ke klien (Codex #288).
  return serviceErrorResponse(error, "TABLE_ACCESS_FAILED", fallback);
}

/** Kasir membuka sesi meja (menu digital V3 F2): pilih lantai → meja → kode 6 digit untuk tamu. */
export async function POST(request: Request, { params }: Params) {
  const session = await requirePermission("tables:write");
  if (session.response) return session.response;
  const body = await readJson(request, openSchema);
  if (body.error) return body.error;
  const { table } = await params;
  try {
    return ok(await openTableAccessSession(table, { floor: body.data.floor }, session.data), {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return failure(error, "Meja gagal dibuka.");
  }
}

/** Reset kode (alasan wajib, tercatat di audit): semua HP lama harus masuk ulang dengan kode baru. */
export async function PATCH(request: Request, { params }: Params) {
  const session = await requirePermission("tables:write");
  if (session.response) return session.response;
  const body = await readJson(request, resetSchema);
  if (body.error) return body.error;
  const { table } = await params;
  try {
    return ok(await resetTableAccessCode(table, { reason: body.data.reason }, session.data), {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return failure(error, "Kode meja gagal direset.");
  }
}
