import { hidesOpenShiftCash } from "@/lib/cash-blind";
import { fail } from "@/lib/api-response";
import { getCashSessionSummary } from "@/lib/garage-service";
import { canUseApi } from "@/lib/role-access";
import { canSeeProductHpp } from "@/lib/sales-hpp-summary";
import { requireAnyPermission } from "@/lib/server-auth";
import { loadShiftReportV10 } from "@/lib/shift-report-v10-data";
import { renderShiftReportV10Pdf } from "@/lib/shift-report-v10-pdf";

export const runtime = "nodejs";

/**
 * Laporan Pertanggungjawaban Kas Kasir format V13: satu PDF, satu sumber angka (buku kas laci).
 * Akses sama seperti sebelumnya: Kasir hanya shift miliknya dan baru setelah ditutup (blind count).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await requireAnyPermission(["finance:write", "shift:cash"]);
  if (session.response) {
    return session.response;
  }

  const { id } = await context.params;
  const allowAll = canUseApi(session.data.profile.role, "finance:read");
  // Cek kepemilikan (Kasir = shift sendiri) memakai ringkasan sesi yang sama dengan POS.
  const summary = await getCashSessionSummary(id, session.data.user.id, { allowAll,
    outletId: session.data.profile.role === "Owner" ? undefined : session.data.profile.outlet.id,
  });
  if (!summary) {
    return fail(
      404,
      "CASH_SESSION_NOT_FOUND",
      "Sesi tidak ditemukan atau bukan milik kasir ini.",
    );
  }

  // Blind count: PDF memuat kas seharusnya, jadi Kasir baru bisa mengunduhnya
  // setelah shift ditutup.
  if (hidesOpenShiftCash(session.data.profile.role) && summary.session.status === "open") {
    return fail(
      409,
      "CASH_SESSION_STILL_OPEN",
      "Laporan PDF shift tersedia setelah shift ditutup.",
    );
  }

  const report = await loadShiftReportV10(id, { showHpp: canSeeProductHpp(session.data.profile.role) });
  if (!report) {
    return fail(404, "CASH_SESSION_NOT_FOUND", "Sesi tidak ditemukan.");
  }
  const pdf = await renderShiftReportV10Pdf(report);
  const filename = `laporan-kas-${summary.session.code}-V13.pdf`;

  return new Response(new Uint8Array(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      // ?inline=1 = tampil di popup POS (tanpa tab baru), selain itu unduh.
      "Content-Disposition": `${new URL(request.url).searchParams.get("inline") === "1" ? "inline" : "attachment"}; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
