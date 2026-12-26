"use client";

import { useEffect, useRef } from "react";

export function useStaffPageContext(path: string) {
  useEffect(() => {
    if (location.pathname !== path) return;
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pageshow", onShow);
    };
  }, [path]);
}

// Only standalone pages own browser history. Embedded panels (including POS)
// keep their existing local navigation. The real id never leaves this instance.
export function useStaffDetail(
  path: string,
  select: (id: string | null) => void,
  afterClose?: () => void,
) {
  useStaffPageContext(path);
  const cancelRestore = useRef<(() => void) | null>(null);
  const opened = useRef<{ key: string; id: string; top: number } | null>(null);
  useEffect(() => {
    if (location.pathname !== path) return;
    const onPop = () => {
      cancelRestore.current?.();
      const item = opened.current;
      if (!item || location.pathname !== path) return;
      if (history.state?.garageDetail === item.key) {
        select(item.id);
      } else {
        select(null);
        afterClose?.();
        const restore = () => {
          window.scrollTo(0, item.top);
          if (Math.abs(window.scrollY - item.top) < 1) observer.disconnect();
        };
        const observer = new MutationObserver(restore);
        observer.observe(document.body, { childList: true, subtree: true });
        const timer = window.setTimeout(() => observer.disconnect(), 2000);
        const frame = requestAnimationFrame(restore);
        cancelRestore.current = () => {
          cancelAnimationFrame(frame);
          observer.disconnect();
          window.clearTimeout(timer);
        };
      }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      cancelRestore.current?.();
      window.removeEventListener("popstate", onPop);
    };
  }, [afterClose, path, select]);

  function open(id: string) {
    cancelRestore.current?.();
    if (location.pathname === path) {
      const key = crypto.randomUUID();
      opened.current = { key, id, top: window.scrollY };
      history.pushState({ garageDetail: key }, "");
    }
    select(id);
  }

  function close() {
    if (opened.current && history.state?.garageDetail === opened.current.key) {
      history.back();
    } else {
      select(null);
      afterClose?.();
    }
  }
  return { open, close };
}
