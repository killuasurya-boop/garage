import { garageApi, GarageApiError } from "./api-client";
import type { GarageMe } from "./garage-api-types";
import { staffAccessTarget } from "./staff-page-failure";

export type ContextIssue = { message: string; target?: string; checking?: boolean };

export function contextIssue(error: unknown, path: string): ContextIssue {
  const status = error instanceof GarageApiError ? error.status : undefined;
  if (status === 401 || status === 403) {
    return {
      message: status === 401 ? "Sesi telah berakhir. Silakan masuk kembali." : "Akses staf dibatasi. Periksa izin akun Anda.",
      target: status === 401 && path.split("?")[0] === "/pos"
        ? "/pos-login"
        : staffAccessTarget(status, error instanceof GarageApiError ? error.code : undefined, path),
    };
  }
  return { message: status === 0
    ? "Koneksi terputus. Periksa WiFi, lalu coba lagi."
    : "Layanan belum dapat memeriksa akses. Silakan coba lagi." };
}

export function matchesContext(current: GarageMe, expected: GarageMe) {
  return !!current?.user?.id && !!current?.outlet?.id &&
    current.user.id === expected.user.id && current.outlet.id === expected.outlet.id &&
    current.role === expected.role && current.workstation === expected.workstation;
}

export async function checkStaffContext(expected: GarageMe, path: string, signal: AbortSignal) {
  try {
    const current = await garageApi.get<GarageMe>("/api/me", { cache: "no-store", signal });
    return matchesContext(current, expected) ? null : {
      message: "Akun, peran atau outlet berubah. Muat ulang sebelum melanjutkan.",
      target: path.split("?")[0] === "/pos" ? "/pos" : "/os",
    };
  } catch (error) {
    if (signal.aborted) throw error;
    return contextIssue(error, path);
  }
}

// Send an invalidation only. A message never grants access or identifies a user.
export function announceStaffChange() {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel("garage-staff-context");
    channel.postMessage("check");
    channel.close();
  } catch { /* Private browsing may disable channels. Recheck on visibility. */ }
}
