import { approvedPartnerBalance } from "@/lib/owner-partner-balance";
import { ok } from "@/lib/api-response";
import { getFinanceOverview, getFinanceSummary } from "@/lib/garage-service";
import { requirePermission } from "@/lib/server-auth";

export const runtime = "nodejs";

export async function GET() {
  const session = await requirePermission("finance:read");
  if (session.response) {
    return session.response;
  }

  const [overview, summary, partnerBalance] = await Promise.all([
    getFinanceOverview(),
    getFinanceSummary(),
    approvedPartnerBalance(session.data.profile.outlet.id).catch(() => null),
  ]);

  return ok({
    ...overview,
    partnerBalance,
    cashSession: summary.cashSession,
    paymentBreakdown: summary.paymentBreakdown,
  });
}
