// Only the browser's actual preceding entry can authorize back after a reload.
// Never use history.length or a free-form return URL as an authorization signal.
export function previousStaffEntry() {
  const nav = (window as unknown as { navigation?: {
    currentEntry: { index: number } | null;
    entries(): Array<{ index: number; url: string | null }>;
  } }).navigation;
  if (!nav?.currentEntry) return false;
  const previous = nav.currentEntry.index - 1;
  const raw = nav.entries().find((item) => item.index === previous)?.url;
  if (!raw) return false;
  const url = new URL(raw);
  if (url.pathname === location.pathname && url.pathname !== "/os") return false;
  return url.origin === location.origin &&
    ["/os", "/dashboard", "/pos", "/partners", "/shift", "/sales-history", "/warehouse"].includes(url.pathname);
}

export function shellTarget(pathname: string, search: string) {
  if (pathname === "/pos") return "pos";
  if (pathname === "/dashboard") return "dashboard";
  if (pathname !== "/os") return null;
  return new URLSearchParams(search).get("module") || "dashboard";
}

// Per workspace, in memory. No staff, orders, search text or session data in history.
export function createShellHistory() {
  const owned = new Set<string>();
  const positions = new Map<string, number>();
  const entry = () => typeof history.state?.garageEntry === "string" ? history.state.garageEntry : "";
  let current = typeof history === "undefined" ? "" : entry();
  function remember(top: number) {
    positions.set(current, top);
  }
  return {
    push(module: string, top: number) {
      remember(top);
      const key = crypto.randomUUID();
      history.pushState({ garageEntry: key }, "", "/os?module=" + encodeURIComponent(module));
      current = key;
      positions.set(key, 0);
      owned.add(key);
    },
    pop(top: number) {
      remember(top);
      current = entry();
      return positions.get(current) ?? 0;
    },
    back() {
      if ((!current || current !== entry() || !owned.has(current)) && !previousStaffEntry()) return false;
      history.back();
      return true;
    },
    clear() {
      owned.clear();
      positions.clear();
      current = "";
    },
  };
}

export function posExitMessage(busy: boolean, paymentOpen: boolean, lines: number) {
  if (busy) return "Tunggu sampai transaksi atau proses shift selesai.";
  if (paymentOpen) return "Tutup layar pembayaran sebelum kembali.";
  if (lines > 0) return "Selesaikan transaksi atau parkir keranjang sebelum kembali.";
  return null;
}
