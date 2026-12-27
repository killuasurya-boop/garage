import { createHash } from "node:crypto";
import type { GarageSession } from "@/lib/server-auth";

// Context for stale tabs only. Authentication and permission checks remain mandatory.
export function approvalView(session: GarageSession) {
  return createHash("sha256").update(JSON.stringify([
    session.user.id, session.profile.id, session.profile.role, session.profile.outlet.id,
  ])).digest("hex");
}

export function changedApprovalView(request: Request, session: GarageSession) {
  const expected = request.headers.get("x-approval-view");
  return expected !== null && expected !== approvalView(session);
}
