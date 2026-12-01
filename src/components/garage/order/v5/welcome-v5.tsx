"use client";

// Welcome experience menu digital (master prompt §9).
// - Tampil sekali per sesi tab (sessionStorage), tidak untuk mode waiter (Pesankan).
// - Menu digital V3 F4 (Owner 30 Nov 2026): TANPA fitur Full Screen — satu tombol "Mulai" saja.
// - Suara AYA opsional: kalau dicentang, AYA menyapa satu kali (setelah klik = izin interaksi).
import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { Volume2 } from "lucide-react";

import { AyaStage3D } from "@/components/garage/aya/aya-stage-3d";
import { readAyaSound, speakAya, writeAyaSound } from "@/lib/aya-sound";

export const AYA_VOICE_GREETING =
  "Halo, selamat datang di Garage Coffee! Aku Aya, asisten digital kamu. Mau lihat menu, cari rekomendasi minuman, atau butuh bantuan? Tanya Aya aja, ya!";

const WELCOME_KEY = "garage:menu-welcome:v1";

export function welcomeSeen() {
  try {
    return window.sessionStorage.getItem(WELCOME_KEY) === "1";
  } catch {
    return false;
  }
}

function markWelcomeSeen() {
  try {
    window.sessionStorage.setItem(WELCOME_KEY, "1");
  } catch {
    /* abaikan */
  }
}

export function WelcomeV5({ tableLabel, onDone }: { tableLabel?: string | null; onDone: (result: { voice: boolean }) => void }) {
  const [voice, setVoice] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preferensi suara dibaca setelah mount (localStorage)
    setVoice(readAyaSound("customer").enabled);
  }, []);

  const finish = useCallback(() => {
    setBusy(true);
    markWelcomeSeen();
    const sound = readAyaSound("customer");
    if (voice !== sound.enabled) writeAyaSound("customer", { ...sound, enabled: voice });
    // Satu kali sapaan suara, hanya bila pelanggan mengaktifkannya (klik ini = gesture).
    if (voice) window.setTimeout(() => speakAya(AYA_VOICE_GREETING, "customer"), 150);
    onDone({ voice });
  }, [onDone, voice]);

  // Escape = lanjut.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finish]);

  const table = tableLabel && /\d/.test(tableLabel) ? tableLabel : null;

  return (
    <div className="gm5 gm5-welcome fixed inset-0 z-[110] flex min-h-[100dvh] items-center justify-center overflow-y-auto px-4 py-6 text-white" role="dialog" aria-modal="true" aria-labelledby="gm5-welcome-title" aria-describedby="gm5-welcome-desc">
      <div className="gm5-welcome-card flex w-full max-w-md flex-col items-center text-center md:max-w-xl">
        <Image src="/garage-brand/garage-coffee-logo.png" alt="Garage Coffee" width={1200} height={282} priority className="h-auto w-[170px] object-contain md:w-[220px]" />
        <div className="relative my-2 h-[min(34dvh,240px)] w-[min(34dvh,240px)] md:h-64 md:w-64">
          <AyaStage3D presence="greeting" className="h-full w-full" />
        </div>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#ff8a86]">Selamat datang di</p>
        <h2 id="gm5-welcome-title" className="gm5-display gm5-welcome-title mt-1 uppercase text-white">
          Garage Coffee
        </h2>
        <p id="gm5-welcome-desc" className="mt-2 max-w-sm text-base leading-relaxed text-[#e4e4e8]">
          Pesan & bayar langsung dari HP kamu.
          {table ? <span className="mt-1 block text-sm text-[#d4d4da]">Kamu sedang melihat menu untuk <strong className="text-white">{table}</strong>.</span> : null}
        </p>

        <div className="mt-6 flex w-full max-w-sm flex-col gap-2.5">
          <button type="button" className="gm5-btn-red min-h-12 w-full gap-2 px-5 text-base" disabled={busy} onClick={finish} autoFocus data-testid="welcome-start">
            Mulai lihat menu
          </button>
          <label className="mt-1 flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[color:var(--gm5-line)] bg-[#111216] px-4 text-left text-sm font-semibold">
            <span className="flex items-center gap-2">
              <Volume2 className="size-5 text-[var(--menu-red-bright)]" aria-hidden />
              <span>
                Aktifkan Suara AYA <span className="font-normal text-[#d4d4da]">(opsional)</span>
              </span>
            </span>
            <input type="checkbox" role="switch" className="gm5-switch" checked={voice} onChange={(event) => setVoice(event.target.checked)} />
          </label>
        </div>
      </div>
    </div>
  );
}
