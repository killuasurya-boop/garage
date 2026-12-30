import { createLatestRead } from "./latest-read";

// Ambil sekali saat tab aktif lagi hanya jika ada jadwal yang terlewat.
// Kegagalan sementara mempertahankan angka terakhir sampai jadwal berikutnya.
export function startBadgePolling<T>(
  intervalMs: number,
  fetchCount: (signal: AbortSignal) => Promise<T>,
  apply: (value: T) => void,
) {
  const reads = createLatestRead();
  let deferred = false;
  async function load() {
    deferred = document.hidden;
    if (deferred || reads.pending()) return;
    const request = reads.start(30_000);
    try {
      const result = await fetchCount(request.signal);
      if (request.current() && !request.signal.aborted) apply(result);
    } catch {
      // Tetap gunakan angka terakhir.
    } finally {
      request.finish();
    }
  }
  const resume = () => { if (deferred && !document.hidden) void load(); };
  const id = window.setInterval(load, intervalMs);
  document.addEventListener("visibilitychange", resume);
  void load();
  return () => {
    document.removeEventListener("visibilitychange", resume);
    window.clearInterval(id);
    reads.cancel();
  };
}
