// Lama menunggu panggilan meja (audit waiter 6 Des 2026). Dihitung dari waktu sinkron
// terakhir (ikut polling 6 dtk), bukan jam render: ≥3 menit kuning, ≥5 menit merah —
// supaya panggilan yang terlupa langsung terlihat di layar waiter.
export type ServiceRequestWaitLevel = "ok" | "watch" | "late";

export function serviceRequestWait(createdAt: string, now: Date | null): { minutes: number; level: ServiceRequestWaitLevel } {
  const created = new Date(createdAt).getTime();
  const minutes = now && Number.isFinite(created) ? Math.max(0, Math.floor((now.getTime() - created) / 60_000)) : 0;
  const level: ServiceRequestWaitLevel = minutes >= 5 ? "late" : minutes >= 3 ? "watch" : "ok";
  return { minutes, level };
}
