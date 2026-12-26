"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GarageMe } from "@/lib/garage-api-types";
import { checkStaffContext, type ContextIssue } from "@/lib/staff-context";

export function useStaffContextGuard(me?: GarageMe) {
  const [issue, setIssue] = useState<ContextIssue | null>(null);
  const request = useRef<AbortController | null>(null);
  const block = useCallback((problem: ContextIssue) => {
    request.current?.abort();
    setIssue(problem);
  }, []);
  // Bootstrap refreshes can replace the profile object mid-check. Only a
  // change of identity, outlet, role or workstation invalidates that check.
  const profile = useRef(me);
  useLayoutEffect(() => { profile.current = me; }, [me]);
  const verify = useCallback(() => {
    const me = profile.current;
    if (!me) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setIssue({ message: "Memeriksa akun dan outlet…", checking: true });
    const timeout = window.setTimeout(() => {
      controller.abort();
      if (request.current === controller) setIssue({ message: "Waktu pemeriksaan habis. Coba lagi." });
    }, 15000);
    controller.signal.addEventListener("abort", () => window.clearTimeout(timeout), { once: true });
    void checkStaffContext(me, location.pathname + location.search, controller.signal)
      .then((problem) => {
        if (!controller.signal.aborted) setIssue(problem);
      })
      .catch(() => {
        if (!controller.signal.aborted) setIssue({ message: "Pemeriksaan akses gagal." });
      })
      .finally(() => window.clearTimeout(timeout));
  }, []);

  const userId = me?.user.id;
  useEffect(() => {
    if (!userId) return;
    const onVisible = () => { if (!document.hidden) verify(); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) verify(); };
    let channel: BroadcastChannel | undefined;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel("garage-staff-context");
        channel.onmessage = verify;
      }
    } catch { /* Visibility checks remain active. */ }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onShow);
    return () => {
      request.current?.abort();
      channel?.close();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onShow);
    };
  }, [userId, me?.outlet.id, me?.role, me?.workstation, verify]);

  return { issue, block, verify };
}

// A modal keeps the existing POS instance mounted while access is uncertain.
// The browser makes the rest of the document inert, including portalled controls.
export function StaffContextGate({ issue, retry }: { issue: ContextIssue; retry: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} onCancel={(event) => event.preventDefault()} aria-labelledby="staff-access-title"
      className="m-auto w-[min(92vw,26rem)] rounded-2xl border border-zinc-700 bg-zinc-900 p-6 text-white backdrop:bg-zinc-950">
      <h2 id="staff-access-title" className="text-lg font-bold">Akses Garage OS</h2>
      <p role="status" className="mt-2 text-sm">{issue.message}</p>
      <p className="my-4 text-sm text-zinc-300">Jika pembayaran sedang diproses, cek statusnya sebelum mengulang.</p>
      <button type="button" disabled={issue.checking} className="min-h-11 rounded-lg bg-red-700 px-5 font-bold disabled:opacity-60"
        onClick={() => issue.target ? window.location.replace(issue.target) : retry()}>
        {issue.checking ? "Memeriksa…" : issue.target ? "Lanjutkan" : "Periksa lagi"}
      </button>
    </dialog>
  );
}
