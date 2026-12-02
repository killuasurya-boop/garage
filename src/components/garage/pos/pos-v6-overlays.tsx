"use client";

// Dipecah dari pos-view.tsx (Des 2026, tahap 1 — tanpa perubahan perilaku/tampilan): layar penutup POS
// (shift basi > 20 jam, minta layar penuh, kunci kasir). Kondisi tampil & handler tetap di PosView.

import type { FormEvent } from "react";
import { AlertTriangle, LockKeyhole, LogOut, Square } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function PosStaleShiftOverlay({ shiftCode, onCloseShift }: { shiftCode: string; onCloseShift: () => void }) {
  return (
      <div className="fixed inset-0 z-[110] flex min-h-screen items-center justify-center bg-[#050506]/95 p-4">
        <div role="alertdialog" aria-labelledby="stale-shift-title" className="garage-panel w-full max-w-md rounded-md p-5">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-[#f5a742]/45 bg-[#f5a742]/14 text-[#ffe0ad]">
              <AlertTriangle className="size-5" />
            </div>
            <div>
              <h2 id="stale-shift-title" className="garage-display garage-chrome text-2xl">
                Shift belum ditutup
              </h2>
              <p className="mt-1 text-sm leading-6 text-[#d6d6dc]">
                Shift {shiftCode} sudah terbuka lebih dari 20 jam. Hitung uang laci lalu
                tutup shift dulu, kemudian buka shift baru untuk transaksi hari ini.
              </p>
            </div>
          </div>
          <Button
            type="button"
            className="garage-press mt-5 h-11 w-full bg-[#d11a2a] text-white hover:bg-[#ff2a3a]"
            onClick={onCloseShift}
          >
            Tutup shift sekarang
          </Button>
        </div>
      </div>
  );
}

export function PosFullscreenOverlay({
  started,
  error,
  actionLabel,
  onRequestFullscreen,
}: {
  started: boolean;
  error: string | null;
  actionLabel: string;
  onRequestFullscreen: () => void;
}) {
  return (
      <div className="fixed inset-0 z-[120] flex min-h-screen items-center justify-center bg-[#050506] p-4">
        <div className="garage-panel w-full max-w-md rounded-md p-5 shadow-[0_24px_90px_rgba(0,0,0,0.55)]">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-[#f5a742]/45 bg-[#f5a742]/14 text-[#ffe0ad]">
              <LockKeyhole className="size-5" />
            </div>
            <div>
              <h2 className="garage-display garage-chrome text-2xl">
                {started ? "Layar keluar fullscreen" : "Kunci fullscreen POS"}
              </h2>
              <p className="mt-1 text-sm leading-6 text-[#d6d6dc]">
                Mode layar penuh menjaga layar kasir tetap fokus saat transaksi berjalan.
                Cetak struk dilakukan manual setelah pembayaran selesai.
              </p>
            </div>
          </div>
          {error && (
            <Alert className="mt-4 border-[#d11a2a]/45 bg-[#d11a2a]/12 text-[#f4f4f5]">
              <AlertTriangle className="size-4" />
              <AlertTitle>Layar penuh gagal</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Button
            type="button"
            className="garage-press mt-5 h-11 w-full bg-[#d11a2a] text-white hover:bg-[#ff2a3a]"
            onClick={onRequestFullscreen}
          >
            <Square className="mr-2 size-4" />
            {actionLabel}
          </Button>
          <p className="mt-3 text-xs leading-5 text-[#9f9faa]">
            Gunakan tombol Cetak Struk di langkah Selesai. Browser akan membuka dialog print
            untuk memilih printer thermal 57/58 mm.
          </p>
        </div>
      </div>
  );
}

export function PosLockScreen({
  userName,
  fullscreenNeedsAttention,
  fullscreenActionLabel,
  onRequestFullscreen,
  password,
  onPasswordChange,
  onUnlock,
  error,
  showSignOut,
  signOutPending,
  onSignOut,
}: {
  userName: string;
  fullscreenNeedsAttention: boolean;
  fullscreenActionLabel: string;
  onRequestFullscreen: () => void;
  password: string;
  onPasswordChange: (value: string) => void;
  onUnlock: (event: FormEvent<HTMLFormElement>) => void;
  error: string | null;
  showSignOut: boolean;
  signOutPending: boolean;
  onSignOut: () => void;
}) {
  return (
      <div className="fixed inset-0 z-[120] flex min-h-screen items-center justify-center bg-[#050506] p-4">
        <div className="garage-panel w-full max-w-sm rounded-md p-5">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-[#d11a2a]/40 bg-[#d11a2a]/14 text-[#ffc2c8]">
              <LockKeyhole className="size-5" />
            </div>
            <div>
              <h2 className="garage-display garage-chrome text-2xl">Kasir terkunci</h2>
              <p className="mt-1 text-sm leading-6 text-[#d6d6dc]">
                Masukkan password akun {userName} untuk membuka kasir.
              </p>
            </div>
          </div>
          {fullscreenNeedsAttention && (
            <Alert className="mt-4 border-[#f5a742]/45 bg-[#f5a742]/12 text-[#f4f4f5]">
              <AlertTriangle className="size-4" />
              <AlertTitle>Layar keluar fullscreen</AlertTitle>
              <AlertDescription>
                Masuk fullscreen lagi sebelum melanjutkan POS.
              </AlertDescription>
              <Button
                type="button"
                className="garage-press mt-3 h-10 w-full bg-[#d11a2a] text-white hover:bg-[#ff2a3a]"
                onClick={onRequestFullscreen}
              >
                <Square className="mr-2 size-4" />
                {fullscreenActionLabel}
              </Button>
            </Alert>
          )}
          <form onSubmit={onUnlock} className="mt-5 space-y-3">
            <Input
              type="password"
              value={password}
              onChange={(event) => onPasswordChange(event.target.value)}
              className="h-11 border-[#34343c] bg-white/[0.06]"
              placeholder="Password akun"
              autoComplete="current-password"
            />
            {error && (
              <Alert className="border-[#d11a2a]/45 bg-[#d11a2a]/12 text-[#f4f4f5]">
                <AlertTriangle className="size-4" />
                <AlertTitle>Buka kunci gagal</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" className="garage-press h-11 w-full">
              Unlock POS
            </Button>
          </form>
          {showSignOut && (
            <Button
              type="button"
              variant="outline"
              className="garage-press mt-3 h-11 w-full border-[#4a4a54] bg-white/[0.06]"
              disabled={signOutPending}
              onClick={onSignOut}
            >
              <LogOut className="mr-2 size-4" />
              {signOutPending ? "Keluar..." : "Keluar"}
            </Button>
          )}
        </div>
      </div>
  );
}
