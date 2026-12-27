"use client";

const pending = new Set<string>();

/**
 * Catat & cek batas cetak ulang struk SEBELUM mengirim ke printer
 * (maks. 3x per order untuk kasir; Manajer/Owner boleh lebih, tetap diaudit).
 */
export async function claimReprint(orderRef: string): Promise<{ ok: true; remaining: number } | { ok: false; message: string }> {
  if (pending.has(orderRef)) return { ok: false, message: "Permintaan cetak ulang sedang diproses." };
  pending.add(orderRef);
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderRef)}/log-reprint`, {
      method: "POST",
      redirect: "error",
      credentials: "same-origin",
    });
    const body = (await res.json().catch(() => ({}))) as {
      data?: { count: number; max: number; remaining: number };
      error?: { message?: string };
    };
    if (!res.ok) {
      return { ok: false, message: body.error?.message ?? "Cetak ulang tidak diizinkan." };
    }
    const data = body?.data;
    if (!data || body.error || !Number.isSafeInteger(data.count) || data.count < 1 ||
        !Number.isSafeInteger(data.max) || data.max < 1 || data.remaining !== data.max - data.count) {
      return { ok: false, message: "Izin cetak ulang belum terverifikasi. Periksa riwayat sebelum mencoba lagi." };
    }
    return { ok: true, remaining: data.remaining };
  } catch {
    return { ok: false, message: "Koneksi gagal. Periksa riwayat sebelum mencoba lagi." };
  } finally {
    pending.delete(orderRef);
  }
}
