import { requireMemberAuth } from "@/lib/member-auth";
import { getMemberProfile } from "@/lib/member-service";
import { memberRedeemEnabled } from "@/lib/garage-service";
import { errorJson } from "@/lib/member-types";
import { generateMembershipCardPdf } from "@/lib/membership-card-pdf";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const session = await requireMemberAuth(request);
  if (session.response) return session.response;

  const redeemEnabled = await memberRedeemEnabled();
  const member = await getMemberProfile(session.data.customer.id, { redeemEnabled });
  if (!member) return errorJson(404, "Member tidak ditemukan.");

  const pdf = await generateMembershipCardPdf({
    name: member.name,
    phone: member.phone,
    tier: member.cardTier ?? member.level,
    memberCode: member.memberCode,
    membershipSince: member.membershipSince,
    expiresAt: member.expiresAt ?? null,
    points: member.totalPoints,
    address: member.address ?? null,
    ultraCandidate: member.ultraCandidate,
    redeemEnabled,
  });

  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="garage-member-card-${member.memberCode ?? member.phone}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
