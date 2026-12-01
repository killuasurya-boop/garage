"use client";

// Buka sesi meja — menu digital V3 F2 (Owner 1 Des 2026). Kasir: pilih lantai (Bawah/Atas) → pilih meja kosong → kode
// 6 angka tampil besar untuk diberikan ke tamu. Reset kode = alasan wajib (audit). Tutup sesi = "Kosongkan/Bersihkan meja"
// yang sudah ada. Hanya tampilan + panggilan API; aturan ada di server (`openTableAccessSession`). Warna = token --pos-*.

import { useMemo, useState } from "react";
import { KeyRound, Printer, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { garageApi } from "@/lib/api-client";
import type { TableLiveRow } from "@/lib/garage-api-types";
import { defaultTableFloor } from "@/lib/garage-tables";
import { printDocument } from "@/lib/print-client";
import { buildTableAccessSlip } from "@/lib/table-access-slip";

type Opened = { tableNumber: string; tableLabel: string; floor: number | null; code: string; expiresAt: string };

const FLOORS = [
  { floor: 1, label: "Lantai Bawah" },
  { floor: 2, label: "Lantai Atas" },
] as const;

export function floorName(floor: number | null | undefined) {
  return FLOORS.find((entry) => entry.floor === floor)?.label ?? (floor ? `Lantai ${floor}` : "Lantai");
}

function rowFloor(row: TableLiveRow) {
  return row.floor ?? defaultTableFloor(row.tableNumber);
}

/** Meja yang bisa dibuka: kosong, tidak perlu dibersihkan, belum punya sesi. */
export function openableTables(rows: TableLiveRow[], floor: number) {
  return rows.filter(
    (row) =>
      row.active !== false &&
      rowFloor(row) === floor &&
      row.status === "empty" &&
      !row.needsCleaning &&
      !row.access,
  );
}

/** Cetak slip kode meja ke printer kasir (V3 F4). Mengembalikan pesan untuk kasir. */
async function printAccessSlip(opened: Opened) {
  try {
    const response = await printDocument((width) =>
      buildTableAccessSlip(
        { tableLabel: opened.tableLabel, floorLabel: floorName(opened.floor), code: opened.code, expiresAt: opened.expiresAt },
        { width },
      ),
    );
    return response.ok ? "Slip kode dicetak." : "Printer tidak merespons. Sebutkan kode secara langsung ke tamu.";
  } catch {
    return "Printer tidak merespons. Sebutkan kode secara langsung ke tamu.";
  }
}

function PrintCodeButton({ opened }: { opened: Opened }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  return (
    <div className="grid gap-1">
      <Button
        type="button"
        variant="outline"
        className="min-h-10 gap-2"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setNote(await printAccessSlip(opened));
          setBusy(false);
        }}
        data-testid="pos-table-access-print"
      >
        <Printer className="size-4" aria-hidden /> {busy ? "Mencetak…" : "Cetak kode"}
      </Button>
      {note ? (
        <p role="status" className="text-sm text-[var(--pos-muted)]">
          {note}
        </p>
      ) : null}
    </div>
  );
}

function CodeDisplay({ opened }: { opened: Opened }) {
  return (
    <div className="grid gap-2 rounded-lg border border-[var(--pos-border)] bg-[var(--pos-surface-muted)] p-4 text-center" data-testid="pos-table-access-code">
      <p className="text-sm font-semibold text-[var(--pos-muted)]">
        {opened.tableLabel} · {floorName(opened.floor)}
      </p>
      <p className="font-mono text-4xl font-black tracking-[0.25em] text-[var(--pos-text)]" aria-label={`Kode meja ${opened.code.split("").join(" ")}`}>
        {opened.code}
      </p>
      <p className="text-sm text-[var(--pos-muted)]">
        Berikan kode ini ke tamu. Tamu scan QR, isi nomor meja + kode. Berlaku sampai meja dikosongkan (maks.{" "}
        {new Date(opened.expiresAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" })} WIB).
      </p>
    </div>
  );
}

export function PosV6TableAccessButton({ rows, onChanged }: { rows: TableLiveRow[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [floor, setFloor] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [opened, setOpened] = useState<Opened | null>(null);
  const tables = useMemo(() => (floor ? openableTables(rows, floor) : []), [rows, floor]);

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setFloor(null);
      setOpened(null);
      setError("");
    }
  }

  async function openTable(tableNumber: string) {
    if (!floor || busy) return;
    setBusy(tableNumber);
    setError("");
    try {
      const result = await garageApi.post<Opened>(`/api/tables/${encodeURIComponent(tableNumber)}/access`, { floor });
      setOpened(result);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Meja gagal dibuka.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Button type="button" className="min-h-10 gap-2" onClick={() => reset(true)} data-testid="pos-table-access-open">
        <KeyRound className="size-4" aria-hidden />
        Buka sesi meja
      </Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{opened ? "Meja dibuka" : "Buka sesi meja"}</DialogTitle>
            <DialogDescription>
              {opened
                ? "Satu meja = satu sesi. Teman semeja memakai kode yang sama."
                : floor
                  ? `${floorName(floor)}: pilih meja kosong untuk tamu.`
                  : "Tamu duduk di lantai mana?"}
            </DialogDescription>
          </DialogHeader>

          {opened ? (
            <div className="grid gap-3">
              <CodeDisplay opened={opened} />
              <PrintCodeButton opened={opened} />
              <Button type="button" className="min-h-11" onClick={() => reset(false)} data-testid="pos-table-access-done">
                Selesai
              </Button>
            </div>
          ) : !floor ? (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih lantai">
              {FLOORS.map((entry) => (
                <Button
                  key={entry.floor}
                  type="button"
                  variant="outline"
                  className="min-h-16 text-base font-bold"
                  onClick={() => setFloor(entry.floor)}
                  data-testid={`pos-table-access-floor-${entry.floor}`}
                >
                  {entry.label}
                  <span className="text-sm font-semibold text-[var(--pos-muted)]">
                    {openableTables(rows, entry.floor).length} kosong
                  </span>
                </Button>
              ))}
            </div>
          ) : (
            <div className="grid gap-3">
              {tables.length ? (
                <div className="garage-scroll grid max-h-[50vh] grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5" role="group" aria-label="Meja kosong">
                  {tables.map((row) => (
                    <Button
                      key={row.tableNumber}
                      type="button"
                      variant="outline"
                      className="min-h-12 font-mono text-base font-bold"
                      disabled={Boolean(busy)}
                      onClick={() => void openTable(row.tableNumber)}
                      data-testid={`pos-table-access-table-${row.tableNumber}`}
                      aria-label={`Buka ${row.tableLabel}`}
                    >
                      {busy === row.tableNumber ? <RefreshCw className="size-4 animate-spin" aria-hidden /> : row.tableNumber}
                    </Button>
                  ))}
                </div>
              ) : (
                <p className="rounded-md border border-[var(--pos-border)] p-3 text-sm text-[var(--pos-muted)]">
                  Tidak ada meja kosong di {floorName(floor)}. Kosongkan meja yang sudah selesai dulu.
                </p>
              )}
              <Button type="button" variant="ghost" className="min-h-10" onClick={() => setFloor(null)}>
                Ganti lantai
              </Button>
            </div>
          )}
          {error ? (
            <p role="alert" className="text-sm font-semibold text-[var(--pos-accent)]">
              {error}
            </p>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Kode sesi di detail meja + Reset kode (alasan wajib). */
export function PosV6TableAccessDetail({ row, onChanged }: { row: TableLiveRow; onChanged: () => void }) {
  const [code, setCode] = useState<Opened | null>(null);
  const [reason, setReason] = useState("");
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const access = row.access;
  if (!access?.code) return null;
  const current: Opened = code ?? {
    tableNumber: row.tableNumber,
    tableLabel: row.tableLabel,
    floor: access.floor,
    code: access.code,
    expiresAt: access.expiresAt ?? new Date().toISOString(),
  };

  async function resetCode() {
    if (busy) return;
    if (reason.trim().length < 3) return setError("Tulis alasan reset kode.");
    setBusy(true);
    setError("");
    try {
      const result = await garageApi.patch<Opened>(`/api/tables/${encodeURIComponent(row.tableNumber)}/access`, { reason: reason.trim() });
      setCode(result);
      setResetting(false);
      setReason("");
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Kode gagal direset.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2" data-testid="pos-table-access-detail">
      <CodeDisplay opened={current} />
      <PrintCodeButton opened={current} />
      {resetting ? (
        <div className="grid gap-2">
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Alasan reset (mis. kode tersebar)"
            className="min-h-10 rounded-md border border-[var(--pos-border)] bg-[var(--pos-surface)] px-3 text-sm text-[var(--pos-text)]"
            aria-label="Alasan reset kode"
          />
          <div className="flex gap-2">
            <Button type="button" className="min-h-10 flex-1" disabled={busy} onClick={() => void resetCode()}>
              {busy ? "Mereset…" : "Reset kode"}
            </Button>
            <Button type="button" variant="ghost" className="min-h-10" onClick={() => setResetting(false)}>
              Batal
            </Button>
          </div>
          <p className="text-sm text-[var(--pos-muted)]">HP tamu yang sudah masuk harus memasukkan kode baru.</p>
        </div>
      ) : (
        <Button type="button" variant="outline" className="min-h-10" onClick={() => setResetting(true)}>
          Reset kode
        </Button>
      )}
      {error ? (
        <p role="alert" className="text-sm font-semibold text-[var(--pos-accent)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
