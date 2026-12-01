"use client";

// Masuk meja — menu digital V3 F2 (Owner 1 Des 2026). Satu QR umum: tamu mengisi nomor meja + kode 6 angka yang
// diberikan kasir. Server memvalidasi & memasang cookie httpOnly (token tidak pernah disimpan di JS). Teman semeja
// memakai kode yang sama. Pesan error lugas: kode salah / meja belum dibuka kasir / terlalu banyak percobaan.

import { useState, type FormEvent } from "react";
import { KeyRound, X } from "lucide-react";

import { CrystalButton } from "@/components/crystal/crystal";

import type { TableHoldState } from "./customer-table-picker";

type AccessResult = { tableNumber: string; tableLabel: string; floor: number; expiresAt: string };

export async function readTableAccessStatus(): Promise<AccessResult | null> {
  try {
    const response = await fetch("/api/customer/tables/access", { credentials: "include", cache: "no-store" });
    const json = (await response.json()) as { data?: AccessResult | null };
    return json.data ?? null;
  } catch {
    return null;
  }
}

export async function leaveTableAccess() {
  try {
    await fetch("/api/customer/tables/access", { method: "DELETE", credentials: "include" });
  } catch {
    /* tetap lanjut: cookie kedaluwarsa sendiri */
  }
}

export function accessHold(result: AccessResult): TableHoldState {
  return {
    tableNumber: result.tableNumber,
    tableLabel: result.tableLabel,
    mode: "access",
    token: null,
    joinCode: null,
    expiresAt: result.expiresAt,
  };
}

export function floorText(floor: number) {
  return floor === 1 ? "Lantai Bawah" : floor === 2 ? "Lantai Atas" : `Lantai ${floor}`;
}

export function TableAccessEntry({
  outletId,
  presetTable,
  onEntered,
  onClose,
}: {
  outletId?: string;
  /** QR meja lama: nomor terisi, tetap wajib kode. */
  presetTable?: string | null;
  onEntered: (hold: TableHoldState, floor: number) => void;
  onClose?: () => void;
}) {
  const [table, setTable] = useState(presetTable ? String(Number(presetTable)) : "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const digits = code.replace(/\D/g, "");
    if (!table.trim()) return setError("Isi nomor meja.");
    if (digits.length !== 6) return setError("Kode meja 6 angka dari kasir.");
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/customer/tables/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ table: table.trim(), code: digits, ...(outletId ? { outletId } : {}) }),
      });
      const json = (await response.json()) as { data?: AccessResult; error?: { code?: string; message?: string } };
      if (!response.ok || !json.data) {
        setError(
          response.status === 429
            ? "Terlalu banyak percobaan. Tunggu beberapa menit atau minta bantuan kasir."
            : json.error?.message ?? "Gagal masuk meja. Coba lagi.",
        );
        return;
      }
      onEntered(accessHold(json.data), json.data.floor);
    } catch {
      setError("Koneksi terputus. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="gc-root fixed inset-0 z-[70] flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-labelledby="table-access-title"
      data-testid="table-access-entry"
    >
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-4 pb-6 pt-[calc(14px+env(safe-area-inset-top))]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="gc-eyebrow text-[var(--gc-amber)]">Dine-in</p>
            <h2 id="table-access-title" className="mt-1 text-[28px] font-extrabold leading-tight text-white">
              Masuk meja
            </h2>
            <p className="mt-1 text-sm leading-6 text-[var(--gc-text-2)]">
              Isi nomor meja dan <strong className="text-white">kode 6 angka dari kasir</strong>. Teman semeja pakai kode
              yang sama.
            </p>
          </div>
          {onClose ? (
            <CrystalButton tone="icon" onClick={onClose} aria-label="Tutup masuk meja">
              <X className="size-5" />
            </CrystalButton>
          ) : null}
        </div>

        <form onSubmit={submit} className="mt-6 grid gap-4" noValidate>
          <label className="grid gap-1.5">
            <span className="text-sm font-bold text-[var(--gc-text-2)]">Nomor meja</span>
            <input
              value={table}
              onChange={(event) => setTable(event.target.value.replace(/\D/g, "").slice(0, 2))}
              inputMode="numeric"
              autoComplete="off"
              placeholder="mis. 7"
              data-testid="table-access-table"
              className="h-14 rounded-xl border border-[var(--gc-edge-strong)] bg-[var(--gc-surface-2)] px-4 text-2xl font-bold text-white outline-none focus-visible:border-[var(--gc-laser-bright)]"
            />
          </label>
          <label className="grid gap-1.5">
            <span className="text-sm font-bold text-[var(--gc-text-2)]">Kode meja dari kasir</span>
            <input
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="6 angka"
              data-testid="table-access-code"
              className="h-14 rounded-xl border border-[var(--gc-edge-strong)] bg-[var(--gc-surface-2)] px-4 font-mono text-2xl font-bold tracking-[0.3em] text-white outline-none focus-visible:border-[var(--gc-laser-bright)]"
            />
          </label>
          {error ? (
            <p role="alert" className="rounded-lg border border-[var(--gc-edge-laser)] bg-[var(--gc-surface)] px-3 py-2 text-sm font-semibold text-white">
              {error}
            </p>
          ) : null}
          <CrystalButton tone="primary" type="submit" loading={busy} icon={<KeyRound className="size-5" />} data-testid="table-access-submit">
            Masuk meja
          </CrystalButton>
          <p className="text-sm leading-6 text-[var(--gc-text-2)]">
            Belum punya kode? Minta ke kasir saat kamu duduk. Kode berlaku sampai meja dikosongkan.
          </p>
        </form>
      </div>
    </div>
  );
}
