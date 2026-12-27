"use client";

import { useLayoutEffect, useRef } from "react";

// Keep the shell entry intact. Only opaque markers, never product data, enter history.
export function useProductDialog(open: boolean, draft: string, photo: File | null, busy: boolean, close: () => void) {
  const entry = useRef("");
  const baseline = useRef<string | null>(null);
  const latest = useRef({ draft, photo, busy, close });
  useLayoutEffect(() => {
    latest.current = { draft, photo, busy, close };
    if (open && baseline.current === null) baseline.current = draft;
  });

  function begin() {
    if (entry.current) return;
    const key = crypto.randomUUID();
    const garageEntry = history.state?.garageEntry;
    history.replaceState({ garageEntry, productList: key }, "");
    history.pushState({ garageEntry, productEditor: key }, "");
    baseline.current = null;
    entry.current = key;
  }

  function finish() {
    const key = entry.current;
    entry.current = "";
    if (key && history.state?.productEditor === key) history.back();
    latest.current.close();
  }

  function canLeave() {
    const value = latest.current;
    if (value.busy) return false;
    return (!value.photo && value.draft === baseline.current) ||
      window.confirm("Tutup formulir dan buang perubahan yang belum disimpan? Foto yang dipilih juga akan hilang.");
  }

  useLayoutEffect(() => {
    if (!open) return;
    const url = location.href;
    function onBack(event: PopStateEvent) {
      const key = entry.current;
      if (!key || location.href !== url || event.state?.productList !== key) return;
      event.stopImmediatePropagation();
      if (!canLeave()) {
        history.pushState({ garageEntry: event.state.garageEntry, productEditor: key }, "");
        return;
      }
      entry.current = "";
      latest.current.close();
    }
    function warn(event: BeforeUnloadEvent) {
      const value = latest.current;
      if (!value.busy && !value.photo && value.draft === baseline.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("popstate", onBack, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("popstate", onBack, true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [open]);

  return {
    begin, finish,
    requestClose() { if (canLeave()) finish(); },
    markSaved() { baseline.current = latest.current.draft; },
  };
}
