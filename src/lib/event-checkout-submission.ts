export type FrozenEventSubmission = {
  memberId?: string;
  fingerprint: string;
  key: string;
  payload: Record<string, unknown>;
  cartSignature: string;
};

/** Snapshot the JSON actually sent, so timers or later form edits cannot mutate a retry. */
export function freezeEventSubmission(payload: Record<string, unknown>, key: string, cartSignature: string, memberId?: string): FrozenEventSubmission {
  const fingerprint = JSON.stringify(payload);
  return { ...(memberId ? { memberId } : {}), fingerprint, key, payload: JSON.parse(fingerprint) as Record<string, unknown>, cartSignature };
}

/** Never release a basket on a malformed 2xx acknowledgement. */
export function requireOrderAck<T>(result: T): T {
  const order = (result as { order?: { id?: unknown; orderNo?: unknown; status?: unknown; total?: unknown } } | null)?.order;
  if (typeof order?.id !== "string" || !order.id.trim() || typeof order.orderNo !== "string" || !order.orderNo.trim() ||
      typeof order.status !== "string" || !order.status.trim() || typeof order.total !== "number" ||
      !Number.isFinite(order.total) || order.total < 0) {
    throw new Error("Konfirmasi pesanan belum lengkap. Periksa pesanan yang sama.");
  }
  return result;
}

/** A server may have committed before a transport/5xx error reached the customer. */
export function checkoutNeedsRecovery(status?: number) {
  return status === undefined || status === 408 || status >= 500;
}

// These errors originate after durable replay lookup in createCustomerOrder;
// its failure handler reconciles again under the event lock before returning.
// Auth, schema, fingerprint conflicts and unknown errors cannot prove rejection.
const definitiveCheckoutRejections: Record<string, readonly number[]> = {
  EVENT_NOT_FOUND: [404],
  EVENT_NOT_ACTIVE: [409],
  EVENT_MENU_UNAVAILABLE: [409],
  EVENT_MENU_QUOTA: [409],
  EVENT_SELECTION_INVALID: [400],
  EVENT_PRODUCT_UNAVAILABLE: [409],
  EVENT_PRODUCT_HIDDEN: [409],
  EVENT_CART_TOO_LARGE: [400],
  EVENT_CART_EMPTY: [400],
  EVENT_MENU_OVERLAP: [409],
  TABLE_CLEANING: [409],
  TABLE_OCCUPIED: [409],
  TABLE_JOIN_CODE_INVALID: [409],
  TABLE_RESERVED: [409],
  TABLE_HELD: [409],
};

export function checkoutRejectionIsDefinitive(code?: string, status?: number) {
  return Boolean(code && status !== undefined && definitiveCheckoutRejections[code]?.includes(status));
}

export function restoreEventSubmission(value: string | null): FrozenEventSubmission | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<FrozenEventSubmission>;
    if (typeof parsed.key !== "string" || parsed.key.length < 8 || typeof parsed.fingerprint !== "string" || typeof parsed.cartSignature !== "string" || !parsed.payload || typeof parsed.payload !== "object" || Array.isArray(parsed.payload) || JSON.stringify(parsed.payload) !== parsed.fingerprint) return null;
    const body = parsed.payload;
    if (body.eventId !== undefined) {
      if (typeof body.eventId !== "string" || !body.eventId.trim()) return null;
    } else {
      if (body.eventItems !== undefined || !Array.isArray(body.items) || !body.items.length ||
        !body.items.every(line => typeof line?.itemId === "string" && line.itemId.trim() &&
          typeof line.variantId === "string" && line.variantId.trim() &&
          Number.isInteger(line.qty) && line.qty > 0 && line.qty <= 25)) return null;
      if (body.customerMode !== "guest" && body.customerMode !== "member") return null;
      if (body.customerMode === "member" && !parsed.memberId) return null;
    }
    if (parsed.memberId !== undefined && (typeof parsed.memberId !== "string" || !parsed.memberId.trim())) return null;
    return parsed as FrozenEventSubmission;
  } catch { return null; }
}
