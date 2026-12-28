// Hanya untuk GET. Pembacaan manual mengganti yang lama, polling menunggu.
// Identitas tetap diperiksa karena respons bisa selesai tepat sebelum abort.
export function createLatestRead() {
  let active: AbortController | undefined;
  function cancel() {
    const previous = active;
    active = undefined;
    previous?.abort();
  }
  function start(timeoutMs?: number) {
    cancel();
    const controller = new AbortController();
    active = controller;
    const current = () => active === controller;
    // Timeout adalah kegagalan yang perlu ditampilkan, berbeda dari pembatalan.
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => controller.abort(), timeoutMs);
    controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    return {
      signal: controller.signal,
      current,
      finish() {
        clearTimeout(timer);
        if (current()) active = undefined;
      },
    };
  }
  return { start, cancel, pending: () => active !== undefined };
}
