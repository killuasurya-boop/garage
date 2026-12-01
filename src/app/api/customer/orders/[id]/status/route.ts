import { z } from "zod";

import { fail, ok, readJson, serviceErrorResponse } from "@/lib/api-response";
import { updateCustomerOrderStatus } from "@/lib/garage-service";
import { requireCashierSession } from "@/lib/server-auth";

export const runtime = "nodejs";

const decisionSchema = z.object({
  action: z.enum([
    "accept",
    "reject",
    "paid",
    "request_bill",
    "whatsapp_sent",
    "waiter_cash_received",
    "waiter_cash_deposited",
    "delivery_status",
  ]),
  deliveryStatus: z.enum(["preparing", "on_the_way", "delivered"]).optional(),
  reason: z.string().trim().max(240).optional(),
  paymentMethod: z.string().trim().max(40).optional(),
  paymentProvider: z.string().trim().max(60).optional(),
  paymentReference: z.string().trim().max(80).optional(),
  cashReceived: z.number().int().nonnegative().optional(),
  cashDeposited: z.number().int().nonnegative().optional(),
  paymentNote: z.string().trim().max(240).optional(),
  // Menu digital V3 F3: kasir sudah mencocokkan transaksi di BNI Merchant + catatan verifikasi.
  bniChecked: z.boolean().optional(),
  verificationNote: z.string().trim().max(200).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  // Terima/tolak order QR = validasi kasir (pembayaran). Waiter TIDAK termasuk:
  // tugas waiter = antar + pesankan order, bukan validasi. Hindari ambiguitas
  // "Tunggu Kasir" tapi waiter ikut acc.
  const session = await requireCashierSession();
  if (session.response) {
    return session.response;
  }

  const body = await readJson(request, decisionSchema);
  if (body.error) {
    return body.error;
  }

  const { id } = await context.params;
  try {
    const result = await updateCustomerOrderStatus(id, body.data, session.data);
    if (!result) {
      return fail(404, "CUSTOMER_ORDER_NOT_FOUND", "Customer QR order tidak ditemukan.");
    }

    return ok(result);
  } catch (error) {
    return serviceErrorResponse(error, "CUSTOMER_ORDER_STATUS_FAILED", "Status pesanan gagal diproses. Coba lagi.");
  }
}
