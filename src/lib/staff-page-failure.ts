import { safeReturnTo } from "./staff-return";

/** Called only after the server has denied access. Never render the protected page. */
export async function staffPageFailure(response: Response, target: string) {
  if (response.status === 401) {
    return "/login?next=" + encodeURIComponent(safeReturnTo(target)) + "&reason=SESSION_EXPIRED";
  }
  if (response.status !== 403) {
    throw new Error("Pemeriksaan akses sementara gagal. Silakan coba lagi.");
  }

  const body = await response.json().catch(() => null);
  const code = body?.error?.code;
  if (code === "PASSWORD_RESET_REQUIRED") return "/account/password?required=1";
  if (code === "TWO_FACTOR_REQUIRED") return "/control/2fa?enforced=1";
  if (code === "PANITIA_ONLY") return "/panitia";
  if (["ACCOUNT_SUSPENDED", "ACCOUNT_INACTIVE", "STAFF_PROFILE_MISSING"].includes(code)) {
    return "/login?reason=" + code;
  }
  return "/access-denied";
}
