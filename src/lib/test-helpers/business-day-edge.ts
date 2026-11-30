// Penjaga tes "hari ini" (CI #285, 30 Nov 2026): tes integrasi yang membuat transaksi dengan jam nyata lalu
// menghitung omzet hari operasional bisa gagal bila run melintasi batas hari (00:00 WIB, atau jam cut-off setelah
// tanggal efektif). Sebelum membuat data, tunggu sampai batas lewat bila sisa hari operasional < margin.
import { businessDateKey, businessDayRange, type BusinessDayPolicy } from "@/lib/business-date";
import { loadBusinessDayPolicy } from "@/lib/business-date-policy";

/** Sisa milidetik sampai hari operasional `now` berakhir (murni). */
export function msUntilBusinessDayEnd(now: Date, policy: BusinessDayPolicy) {
  const key = businessDateKey(now, policy);
  return businessDayRange(key, key, policy).end.getTime() - now.getTime();
}

/** Tunggu lewat batas hari operasional bila tinggal < `marginMs`. Mengembalikan lama menunggu (ms). */
export async function waitOutBusinessDayEdge(marginMs = 60_000, now: () => Date = () => new Date()) {
  const policy = await loadBusinessDayPolicy();
  const remaining = msUntilBusinessDayEnd(now(), policy);
  if (remaining >= marginMs) return 0;
  const wait = Math.max(0, remaining) + 1_500;
  await new Promise((resolve) => setTimeout(resolve, wait));
  return wait;
}
