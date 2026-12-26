import type { ParkedOrder } from "@/components/garage/garage-app-helpers";

export function parkingKey(user: string, outlet: string) {
  if (!user || !outlet) throw new Error("Akun atau outlet belum tersedia.");
  return "garage:pos:parked:v2:" + JSON.stringify([user, outlet]);
}

function validBill(bill: ParkedOrder) {
  return !!bill && typeof bill.id === "string" && !!bill.id &&
    [bill.label, bill.parkedAt, bill.guestName, bill.guestPhone, bill.memberPhone,
      bill.selectedTableNumber, bill.voucherCode].every(value => typeof value === "string") &&
    Number.isFinite(bill.estimatedTotal) && Number.isSafeInteger(bill.itemCount) &&
    ["dine-in", "takeaway", "delivery"].includes(bill.orderType) &&
    ["guest", "member"].includes(bill.posCustomerMode) &&
    Array.isArray(bill.cart) && bill.cart.length > 0 &&
    bill.cart.every(line => line && typeof line.itemId === "string" && line.itemId &&
      typeof line.variantId === "string" && line.variantId &&
      Number.isSafeInteger(line.qty) && line.qty > 0 && line.qty <= 999 &&
      (line.note == null || typeof line.note === "string"));
}

export function parkedSnapshot(key: string): ParkedOrder[] {
  const raw = localStorage.getItem(key);
  const rows = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(rows) || !rows.every(validBill) ||
      new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new Error("Data parkir tidak valid.");
  }
  return rows;
}

// Remove/resume and park the replaced basket in ONE write, even at capacity.
// Keep the storage operation and React state transition in the same lock.
export async function changeParking(key: string, expected: ParkedOrder[], remove: string | null,
  add: ParkedOrder | null, current: () => boolean, apply: (rows: ParkedOrder[]) => void) {
  const change = () => {
    if (!current()) return "Keranjang berubah. Periksa lagi sebelum melanjutkan.";
    const rows = parkedSnapshot(key);
    if (JSON.stringify(rows) !== JSON.stringify(expected) ||
        (remove && !rows.some(row => row.id === remove))) {
      return "Daftar parkir berubah di tab lain. Periksa daftar terbaru.";
    }
    const next = rows.filter(row => row.id !== remove);
    if (add) {
      if (next.length >= 20) return "Parkir penuh (20 bill). Lanjutkan salah satu bill terlebih dahulu.";
      if (!validBill(add) || next.some(row => row.id === add.id)) return "Bill belum dapat diparkir.";
      next.unshift(add);
    }
    localStorage.setItem(key, JSON.stringify(next));
    apply(next);
    return null;
  };
  try {
    if (typeof navigator !== "undefined" && navigator.locks) {
      return await navigator.locks.request(key, { ifAvailable: true }, lock =>
        lock ? change() : "Parkir sedang digunakan tab lain. Coba lagi.");
    }
    return change();
  } catch {
    return "Penyimpanan parkir tidak tersedia. Periksa ruang perangkat dan coba lagi.";
  }
}

// Synchronous guard before React renders pending=true. Never queue a second payment.
export function createActionGate() {
  let active = false;
  return async (action: () => Promise<void>) => {
    if (active) return;
    active = true;
    try { await action(); } finally { active = false; }
  };
}
