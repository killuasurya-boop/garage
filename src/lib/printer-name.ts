// =============================================================================
// Resolusi nama printer yang AMAN untuk skrip PowerShell (audit Des 2026, F1).
//
// Nama printer masuk ke skrip PowerShell (`$printer = "..."`). String kutip-ganda
// PowerShell mengevaluasi `$(...)` & `$var`, dan JSON.stringify TIDAK meng-escape
// `` ` ``, `$`, `(`, `)` — jadi nama MENTAH dari klien bisa menyuntik perintah
// (RCE di host print/POS Windows). Aturan:
//  - nama yang BENAR-BENAR ada di printer terdeteksi = dari sistem (tepercaya),
//    dipakai apa adanya;
//  - nama lain (dari body/env) hanya dipakai bila lolos charset ketat;
//  - selain itu jatuh ke fallback.
// Fungsi murni → dites di printer-name.test.ts.
// =============================================================================

export const FALLBACK_PRINTER_NAME = "RPP02N_Thermal";

/** Charset aman untuk nama printer Windows (tanpa metakarakter shell/PowerShell). */
export const SAFE_PRINTER_NAME = /^[A-Za-z0-9 _.\-]{1,64}$/;

export function resolvePrinterName(requested: string | undefined | null, printers: string[]) {
  const requestedName = requested?.trim();
  if (requestedName && printers.includes(requestedName)) {
    return requestedName;
  }

  const thermal = printers.find((name) => /rpp02n|thermal/i.test(name));
  if (thermal) {
    return thermal;
  }

  if (requestedName && SAFE_PRINTER_NAME.test(requestedName)) {
    return requestedName;
  }

  return FALLBACK_PRINTER_NAME;
}
