"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { staffAttendanceSummary, validAttendanceLogs } from "@/lib/staff-attendance-summary";
import Link from "next/link";
import {
  Clock,
  ExternalLink,
  LogIn,
  LogOut,
  RefreshCw,
  UserCheck,
} from "lucide-react";

type AttendanceLog = {
  staffId: string;
  id: string;
  action: "in" | "out";
  timestamp: string;
  name: string;
  role: string;
  status?: string | null;
};

const timeFmt = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
});

export function AttendanceTodayWidget({
  onOpenAdminLog,
}: {
  onOpenAdminLog?: () => void;
} = {}) {
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [busy, setBusy] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    const timer = window.setTimeout(() => request.abort(), 15000);
    try {
      const res = await fetch("/api/hr/attendance/logs?view=summary", { cache: "no-store", signal: request.signal });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        setLogs([]);
        return;
      }
      if (!res.ok) throw new Error();
      const json = (await res.json()) as { logs?: AttendanceLog[] };
      if (!validAttendanceLogs(json?.logs)) throw new Error();
      setLogs(json.logs);
      setForbidden(false);
      setFailed(false);
    } catch {
      setLogs([]);
      setFailed(true);
    } finally {
      window.clearTimeout(timer);
      active.current = null;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const id0 = window.setTimeout(() => void load(), 0);
    const id = window.setInterval(() => void load(), 60_000);
    return () => {
      window.clearTimeout(id0);
      window.clearInterval(id);
      active.current?.abort();
    };
  }, [load]);

  const stats = useMemo(() => staffAttendanceSummary(logs), [logs]);

  if (forbidden) return null;

  return (
    <div data-testid="attendance-today" className="rounded-lg border border-[#34343c] bg-[#111116] p-4">
      <div className="flex items-center justify-between">
        <p className="garage-mono text-[10px] uppercase tracking-wide text-[#8f8f99]">
          <UserCheck className="mr-1 inline-block size-3" />
          Kehadiran Hari Ini · WIB
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Muat ulang absensi" onClick={() => void load()}
            disabled={busy}
            className="rounded-md border border-[#34343c] bg-[#17171c] p-1 text-[#8f8f99] hover:text-white"
            title="Refresh"
          >
            <RefreshCw className={`size-3 ${busy ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {busy ? <p role="status">Memuat absensi…</p> : failed ? (
        <p role="alert" className="mt-3 text-sm text-[#ffd79a]">Absensi belum bisa dimuat. Coba muat ulang.</p>
      ) : <>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        <Stat label="Hadir" value={stats.present} tone="muted" />
        <Stat label="Sedang masuk" value={stats.currentlyIn} tone="good" />
        <Stat
          label="Telat"
          value={stats.late}
          tone={stats.late > 0 ? "amber" : "muted"}
        />
      </div>

      {/* Punch terbaru */}
      <div className="garage-scroll mt-3 max-h-32 space-y-1 overflow-y-auto">
        {logs.length === 0 && !busy && (
          <p className="py-3 text-center text-[11px] text-[#8f8f99]">
            Belum ada absensi hari ini
          </p>
        )}
        {logs.slice(0, 5).map((log) => (
          <div
            key={log.id}
            className="flex items-center justify-between gap-2 rounded-md border border-[#23232a] bg-[#17171c] px-2 py-1.5"
          >
            <div className="flex min-w-0 items-center gap-2">
              {log.action === "in" ? (
                <LogIn className="size-3 shrink-0 text-[#b7ceff]" />
              ) : (
                <LogOut className="size-3 shrink-0 text-orange-400" />
              )}
              <div className="min-w-0">
                <p className="truncate text-[11px] font-semibold text-white">
                  {log.name}
                </p>
                <p className="truncate font-mono text-[10px] text-[#8f8f99]">
                  {log.role}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-mono text-[11px] text-[#d6d6dc]">
                {timeFmt.format(new Date(log.timestamp))}
              </p>
              {log.status === "late" && (
                <p className="font-mono text-[9px] text-amber-400">telat</p>
              )}
            </div>
          </div>
        ))}
      </div>

      </>}
      {/* Action buttons */}
      <div className="mt-3 grid grid-cols-2 gap-1.5">
        <Link
          href="/attendance"
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-center gap-1 rounded-md border border-[#f5a742]/40 bg-[#f5a742]/10 px-2 py-1.5 text-[11px] font-semibold text-[#ffd79a] hover:bg-[#f5a742]/20"
        >
          <Clock className="size-3" />
          Terminal Kiosk
          <ExternalLink className="size-2.5 opacity-60" />
        </Link>
        {onOpenAdminLog ? (
          <button
            type="button"
            onClick={onOpenAdminLog}
            className="flex items-center justify-center gap-1 rounded-md border border-[#34343c] bg-[#17171c] px-2 py-1.5 text-[11px] font-semibold text-[#d6d6dc] hover:border-[#f5a742]/40 hover:text-white"
          >
            Log Lengkap
          </button>
        ) : (
          <span className="flex items-center justify-center gap-1 rounded-md border border-[#34343c] bg-[#17171c] px-2 py-1.5 text-[11px] text-[#8f8f99]">
            {logs.length} punch
          </span>
        )}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "good" | "amber" | "muted";
}) {
  const toneCls = {
    good: "border-[#739eff]/40 bg-[#739eff]/10 text-[#b7ceff]",
    amber: "border-[#f5a742]/40 bg-[#f5a742]/10 text-[#ffd79a]",
    muted: "border-[#34343c] bg-[#17171c] text-white",
  }[tone];
  return (
    <div className={`rounded-md border p-2 text-center ${toneCls}`}>
      <p className="garage-display text-base font-bold leading-none">{value}</p>
      <p className="mt-0.5 text-[9px] uppercase tracking-wide opacity-80">
        {label}
      </p>
    </div>
  );
}
