import { fail, ok, readJson } from "@/lib/api-response";
import { readIdempotencyKey } from "@/lib/idempotency";
import { cashProofSchema, hasCashProof } from "@/lib/pos-offline-proof";
import { saleContext } from "@/lib/pos-offline-rules";
import { rateLimit } from "@/lib/rate-limit";
import { requirePermission } from "@/lib/server-auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = rateLimit(request, "offline-proof", { limit: 60, windowMs: 60000 });
  if (limited) return limited;
  const session = await requirePermission("orders:manage");
  if (session.response) return session.response;
  if (request.headers.get("x-garage-pos-context") !== saleContext(session.data.user.id, session.data.profile.outlet.id)) {
    return fail(409, "POS_CONTEXT_CHANGED", "Akun atau outlet berubah.");
  }
  const key = readIdempotencyKey(request);
  if (!key) return fail(400, "MISSING_KEY", "Kunci transaksi diperlukan.");
  const body = await readJson(request, cashProofSchema);
  if (body.error) return body.error;
  const verified = await hasCashProof(key, body.data, session.data);
  return ok({ verified, key }, { headers: { "Cache-Control": "private, no-store" } });
}
