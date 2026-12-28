"use client";

// Background retry worker untuk offline queue.
// - Polling 30s saat window aktif
// - Trigger paksa saat 'online' event
// - Pakai idempotency key sehingga aman dari double-submit (backend dilapis juga)
//
// Pemakaian (di root POS view):
//   useEffect(() => { startSyncWorker(); return () => stopSyncWorker(); }, []);

import {
  listQueue,
  markFailed,
  markSynced,
  markSyncing,
  resetStuckSyncing,
  type QueuedOrder,
} from "@/lib/pos-offline-queue";
import { confirmedSale, classifySyncResponse, isRetryDue, OFFLINE_SYNC_BATCH } from "@/lib/pos-offline-rules";

const RETRY_INTERVAL_MS = 30_000;

let intervalId: number | null = null;
let onlineListener: (() => void) | null = null;
let visibilityListener: (() => void) | null = null;
let running = false;
let generation = 0;
let currentContext: string | undefined;
let syncedListener: ((count: number) => void) | null = null;

/** POS memasang listener ini untuk memuat ulang data setelah penjualan offline masuk server. */
export function setPosSyncListener(listener: ((count: number) => void) | null) {
  syncedListener = listener;
}

function endpointFor(item: QueuedOrder) {
  return item.kind === "open-bill" ? "/api/orders/open-bill" : "/api/orders";
}

type SyncStep = "synced" | "failed" | "idle";

async function syncOne(context: string, epoch: number): Promise<SyncStep> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return "idle";
  const all = (await listQueue()).filter(row => row.context === context);
  if (epoch !== generation) return "idle";
  const now = Date.now();
  // Item yang ditolak permanen dilewati (tampil di "Perlu ditinjau"); item gagal sementara menunggu jeda backoff.
  const target =
    all.find((q) => q.status === "pending") ??
    all.find((q) => q.status === "failed" && !q.permanent && isRetryDue(q, now));
  if (!target) return "idle";

  if (!(await markSyncing(target.id, target))) return "idle";
  const attempt = target.attempts + 1;
  if (epoch !== generation) {
    await markFailed(target.id, "Masuk kembali dengan akun asal.", false, attempt);
    return "idle";
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const res = await fetch(endpointFor(target), {
      method: "POST",
      signal: controller.signal,
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "X-Garage-POS-Context": context,
        "X-Idempotency-Key": target.id,
        "X-Garage-Offline-Sync": "1",
        // Waktu order dibuat saat offline — server hanya melonggarkan cek
        // uang kurang untuk order yang memang tertahan di antrean.
        "X-Garage-Offline-Created-At": String(target.createdAt),
      },
      body: JSON.stringify(target.payload),
    });
    const errBody = await res.json().catch(() => null);
    if (res.ok && !confirmedSale(errBody)) {
      await markFailed(target.id, "Bukti simpan belum diterima. Jangan tagih ulang.", false, attempt);
      return "failed";
    }
    const outcome = classifySyncResponse(res.status, errBody?.error?.code ?? null);
    if (outcome === "synced") {
      return (await markSynced(target.id, attempt)) ? "synced" : "idle";
    }
    await markFailed(target.id, errBody?.error?.message ?? `HTTP ${res.status}`, outcome === "permanent" && res.status !== 401, attempt);
    return "failed";
  } catch (e) {
    await markFailed(target.id, e instanceof Error ? e.message : "Koneksi terputus", false, attempt);
    return "failed";
  } finally {
    clearTimeout(timer);
  }
}

async function syncLoop() {
  const context = currentContext;
  const epoch = generation;
  if (running || !context) return;
  running = true;
  let synced = 0;
  try {
    await resetStuckSyncing(context);
    // Kuras antrean (maks OFFLINE_SYNC_BATCH per putaran); berhenti saat tidak ada yang siap atau jaringan gagal.
    for (let index = 0; index < OFFLINE_SYNC_BATCH; index += 1) {
      if (epoch !== generation) break;
      const step = await syncOne(context, epoch);
      if (step === "synced") synced += 1;
      else if (step === "idle") break;
      else if (typeof navigator !== "undefined" && !navigator.onLine) break;
    }
  } catch {
    // Penyimpanan tidak tersedia: jangan kirim ulang tanpa klaim. Polling berikutnya mencoba lagi.
  } finally {
    running = false;
    if (epoch !== generation) {
      if (currentContext) void syncLoop();
    } else if (synced > 0) syncedListener?.(synced);
  }
}

export function startSyncWorker(context?: string) {
  if (typeof window === "undefined") return;
  if (intervalId !== null) {
    if (currentContext === context) return;
    stopSyncWorker();
  }
  generation++;
  currentContext = context;
  void syncLoop();
  // Polling
  intervalId = window.setInterval(() => {
    void syncLoop();
  }, RETRY_INTERVAL_MS);
  // Online → trigger paksa
  onlineListener = () => void syncLoop();
  window.addEventListener("online", onlineListener);
  // Tab kembali visible → trigger paksa
  visibilityListener = () => {
    if (document.visibilityState === "visible") void syncLoop();
  };
  document.addEventListener("visibilitychange", visibilityListener);
}

export function stopSyncWorker() {
  generation++;
  currentContext = undefined;
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
  if (onlineListener) {
    window.removeEventListener("online", onlineListener);
    onlineListener = null;
  }
  if (visibilityListener) {
    document.removeEventListener("visibilitychange", visibilityListener);
    visibilityListener = null;
  }
}

/** Trigger sync sekarang (untuk tombol manual "Sync Sekarang"). */
export function triggerSyncNow() {
  void syncLoop();
}
