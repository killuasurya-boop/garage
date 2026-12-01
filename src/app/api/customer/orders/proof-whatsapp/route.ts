import { z } from "zod";

import { fail, ok, readJson } from "@/lib/api-response";
import { markPaymentProofViaWhatsapp } from "@/lib/payment-proof";
import { ProfileFileError } from "@/lib/profile-file-storage";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ token: z.string().trim().min(12).max(120) });

// Publik (menu digital, Owner 1 Des 2026): pelanggan menekan "Kirim bukti ke WhatsApp". Bukti kepemilikan = token invoice.
// Hanya mencatat waktu bukti dikirim (tanpa file); tidak pernah melunasi.
export async function POST(request: Request) {
  const limited = rateLimit(request, "customer-proof-whatsapp", { limit: 20, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const body = await readJson(request, schema);
  if (body.error) return body.error;
  try {
    return ok(await markPaymentProofViaWhatsapp(body.data.token));
  } catch (error) {
    if (error instanceof ProfileFileError) return fail(error.status, error.code, error.message);
    console.error("Payment proof (WhatsApp) mark failed");
    return fail(500, "PAYMENT_PROOF_FAILED", "Gagal mencatat bukti. Kirim tetap lewat WhatsApp.");
  }
}
