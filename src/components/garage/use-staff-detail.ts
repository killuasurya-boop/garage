"use client";

import { restoreReportPosition } from "@/lib/pos-panel-navigation";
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
  const opened = useRef<{ key: string; id: string; top: number; left: number; panel: HTMLElement | null } | null>(null);
  useEffect(() => {
    if (location.pathname !== path) return () => cancelRestore.current?.();
    const onPop = () => {
      cancelRestore.current?.();
      const item = opened.current;
      if (!item || location.pathname !== path) return;
      if (history.state?.garageDetail === item.key) {
        select(item.id);
      } else {
        select(null);
        afterClose?.();
        cancelRestore.current = restoreReportPosition(null, item.top, item.left);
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
    const standalone = location.pathname === path;
    const panel = standalone ? null : document.querySelector<HTMLElement>("[data-pos-report-scroll]");
    const left = (panel ?? document).querySelector<HTMLElement>("[data-sales-scroll]")?.scrollLeft ?? 0;
    const key = standalone ? crypto.randomUUID() : "";
    opened.current = { key, id, top: panel?.scrollTop ?? window.scrollY, left, panel };
    if (standalone) history.pushState({ garageDetail: key }, "");
    if (panel) panel.scrollTop = 0;
    select(id);
  }

  function close() {
    if (opened.current?.key && history.state?.garageDetail === opened.current.key) {
      history.back();
    } else {
      select(null);
      afterClose?.();
      const item = opened.current;
      if (item?.panel) cancelRestore.current = restoreReportPosition(item.panel, item.top, item.left);
    }
  }
  return { open, close };
}
