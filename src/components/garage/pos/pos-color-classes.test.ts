import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Penjaga warna POS (U9, owner 25 Nov 2026 — "versi aman"): kelas warna hex lama (`bg-[#111116]`, `text-white`, …)
// dipetakan ulang oleh 3 lapis selector substring (preset OS, tema kasir lama, remap POS V6; lihat
// docs/pos-v6/WARNA-TEMA-3-LAPIS.md). Kelas hex BARU di file POS = warna salah di sebagian tema. Tes ini hanya
// mengunci: jumlah per file tidak boleh naik; file POS baru wajib 0 — kecuali file hasil pecah `pos-view.tsx` yang membawa
// kelas lama APA ADANYA (baseline-nya = jumlah yang dipindah, baseline asal turun sama banyak; `TOTAL_CAP` di bawah menjamin
// total tidak naik). Warna baru → token `--pos-*`
// (mis. `bg-[var(--pos-surface)]`, `text-[var(--pos-muted)]`). Angka turun = bagus: perbarui baseline di bawah.
const HEX_COLOR_CLASS = /\b(?:bg|text|border)-(?:\[#[0-9a-fA-F]{3,8}\]|(?:white|black)\b)/g;

const BASELINE: Record<string, number> = {
  "src/components/garage/pos-view.tsx": 866,
  "src/components/garage/pos/pos-checkout-panels.tsx": 201,
  "src/components/garage/pos/pos-dialogs.tsx": 247,
  "src/components/garage/pos/pos-event-bundles.tsx": 21,
  "src/components/garage/pos/pos-quick-retail.tsx": 16,
  "src/components/garage/pos/pos-receipt-panels.tsx": 76,
  "src/components/garage/pos/pos-status.ts": 171,
  "src/components/garage/pos/pos-table-detail-dialog.tsx": 79,
  "src/components/garage/pos/pos-ui-shared.tsx": 5,
  "src/components/garage/pos/pos-v6-module-sheet.tsx": 3,
  // Dipecah dari pos-view.tsx (Des 2026) — kelas dipindah apa adanya, total tidak bertambah (961 = 903 + 1 + 19 + 38).
  "src/components/garage/pos/pos-view-lazy.tsx": 1,
  "src/components/garage/pos/pos-view-parts.tsx": 19,
  "src/components/garage/pos/pos-v6-overlays.tsx": 38,
  // Tahap 2 pecah pos-view: panel QR Control/Follow-up dipindah apa adanya (903 = 866 + 37).
  "src/components/garage/pos/pos-qr-insight-panels.tsx": 37,
};

/** Batas total kelas hex di semua file POS: hanya boleh TURUN. File baru hasil pecah wajib mengurangi baseline asalnya. */
const TOTAL_CAP = 1780;

function posFiles() {
  const dir = "src/components/garage/pos";
  const files = readdirSync(path.join(process.cwd(), dir))
    .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
    .map((name) => `${dir}/${name}`);
  return ["src/components/garage/pos-view.tsx", ...files];
}

export function countHexColorClasses(source: string) {
  return source.match(HEX_COLOR_CLASS)?.length ?? 0;
}

describe("warna POS: tidak ada kelas warna hex baru", () => {
  it("pola mengenali kelas hex & putih/hitam, bukan token", () => {
    expect(countHexColorClasses('className="bg-[#111116] text-white border-[#34343c]/50 bg-[var(--pos-surface)]"')).toBe(3);
    expect(countHexColorClasses('className="text-[var(--pos-muted)] bg-white/[0.04] text-whitesmoke"')).toBe(1);
  });

  it("total baseline tidak melebihi TOTAL_CAP (memindah kode tidak boleh menambah kelas hex)", () => {
    const total = Object.values(BASELINE).reduce((sum, value) => sum + value, 0);
    expect(total, `jumlah BASELINE ${total} > TOTAL_CAP ${TOTAL_CAP}`).toBeLessThanOrEqual(TOTAL_CAP);
    const actual = posFiles().reduce((sum, file) => sum + countHexColorClasses(readFileSync(path.join(process.cwd(), file), "utf8")), 0);
    expect(actual).toBeLessThanOrEqual(TOTAL_CAP);
  });

  it("setiap token peran --pos-l-* yang dipakai file POS terdefinisi untuk tema gelap & terang", () => {
    const css = readFileSync(path.join(process.cwd(), "src/components/garage/pos/pos-v6.css"), "utf8");
    // `:root` ikut: dialog tanpa scope (Owner/Manajer di luar kiosk) tetap mendapat nilai gelap = hex asli.
    const dark = css.match(/^:root,\n\[data-cashier-theme-scope\] \{([^}]*)\}/m)?.[1] ?? "";
    const light = css.match(/^\[data-cashier-theme-scope\]:not\(\[data-cashier-theme-scope="garage-default"\]\) \{([^}]*)\}/m)?.[1] ?? "";
    const used = new Set(posFiles().flatMap((file) => readFileSync(path.join(process.cwd(), file), "utf8").match(/--pos-l-[a-z-]+/g) ?? []));
    expect(used.size).toBeGreaterThan(0);
    for (const token of used) {
      expect(dark, `${token} (gelap)`).toContain(`${token}:`);
      expect(light, `${token} (terang)`).toContain(`${token}:`);
    }
  });

  for (const file of posFiles()) {
    it(`${file} tidak menambah kelas warna hex`, () => {
      const count = countHexColorClasses(readFileSync(path.join(process.cwd(), file), "utf8"));
      const limit = BASELINE[file] ?? 0;
      expect(
        count,
        count > limit
          ? `${file}: ${count} kelas warna hex (batas ${limit}). Pakai token --pos-* (docs/pos-v6/WARNA-TEMA-3-LAPIS.md).`
          : `${file}: turun ke ${count} — perbarui BASELINE`,
      ).toBeLessThanOrEqual(limit);
    });
  }
});
