// Tab "Siap Antar" Waiter: aturan tampilan murni (aman untuk klien). Status & izin antar tetap divalidasi server
// (deliverClaimedTicketImpl: wajib handover kecuali Owner/Manajer).
import { splitOrderIdentity } from "@/lib/garage-production-rules";
import { parseTableNumber } from "@/lib/garage-tables";

export type SiapAntarState = { kind: "checking" } | { kind: "mine"; forMe: boolean } | { kind: "other"; name: string };

export function siapAntarCardState(
  ticket: { status: string; handoverAt?: string | null; claimedBy?: string | null; claimedByName?: string | null },
  meId: string,
): SiapAntarState {
  if (!ticket.handoverAt) return { kind: "checking" };
  if (!ticket.claimedBy) return { kind: "mine", forMe: false };
  if (ticket.claimedBy === meId) return { kind: "mine", forMe: true };
  return { kind: "other", name: ticket.claimedByName?.trim() || "waiter lain" };
}

const readyTime = (value: string | null) => (value ? new Date(value).getTime() : Number.POSITIVE_INFINITY);

export function groupReadyByFloor<T extends { status: string; floor?: number | null; readyAt: string | null; table: string }>(
  tickets: T[],
): Array<{ floor: number | null; tickets: T[] }> {
  const ready = tickets
    .filter((ticket) => ticket.status === "ready" && parseTableNumber(ticket.table))
    .sort((a, b) => readyTime(a.readyAt) - readyTime(b.readyAt));
  const groups = new Map<number | null, T[]>();
  for (const ticket of ready) {
    const key = ticket.floor ?? null;
    groups.set(key, [...(groups.get(key) ?? []), ticket]);
  }
  // Map menjaga urutan sisip: lantai yang tiket tertuanya paling lama tampil di atas.
  return [...groups.entries()].map(([floor, rows]) => ({ floor, tickets: rows }));
}

/** Nama TAMU saja: order waiter tercatat "Meja 07 · Rina · Waiter" → "Rina"; tanpa nama tamu → null. */
export function siapAntarGuest(ticket: { customerName?: string | null; table: string }): string | null {
  if (!ticket.customerName?.trim()) return null;
  return splitOrderIdentity(ticket.customerName, ticket.table).customer;
}
