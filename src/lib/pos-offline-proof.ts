import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { orders, payments } from "@/db/schema";
import { posOrderFingerprint } from "@/lib/garage-service";
import type { GarageSession } from "@/lib/server-auth";

export const cashProofSchema = z.object({
  total: z.number().int().positive(),
  orderType: z.enum(["dine-in", "takeaway"]),
  paymentMethod: z.literal("Cash"),
  items: z.array(z.object({
    itemId: z.string().min(1).max(120),
    variantId: z.string().min(1).max(120),
    qty: z.number().int().min(1).max(999),
  }).strict()).min(1).max(100),
  offline: z.object({
    cashSessionId: z.string().uuid(),
    offlineNo: z.string().regex(/^OFF-[A-Z0-9-]{3,40}$/),
    soldAt: z.string().datetime({ offset: true }),
  }).strict(),
}).strict();

// Read-only. A matching total or temporary receipt number alone is never evidence.
export async function hasCashProof(key: string, proof: z.infer<typeof cashProofSchema>, session: GarageSession) {
  const rows = await getDb().select({
    amount: payments.amount, method: payments.method, status: payments.status,
    shift: payments.cashSessionId, metadata: payments.metadata,
  }).from(orders).innerJoin(payments, eq(payments.orderId, orders.id)).where(and(
    eq(orders.clientRequestKey, session.user.id + ":" + key),
    eq(orders.createdBy, session.user.id),
    eq(orders.outletId, session.profile.outlet.id),
    eq(orders.status, "paid"),
    eq(orders.total, proof.total),
    eq(orders.clientRequestFingerprint, posOrderFingerprint(proof)),
  )).limit(2);
  const [p] = rows;
  const meta = p?.metadata as Record<string, unknown> | null;
  return rows.length === 1 && p.status === "captured" && p.method === "Cash" &&
    p.amount === proof.total && p.shift === proof.offline.cashSessionId &&
    meta?.offlineSale === true && meta.offlineNo === proof.offline.offlineNo &&
    meta.offlineSoldAt === proof.offline.soldAt;
}
