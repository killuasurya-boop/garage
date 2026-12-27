type Punch = {
  staffId: string;
  timestamp: string;
  action: "in" | "out";
  status?: string | null;
};

export function staffAttendanceSummary(logs: Punch[]) {
  const latest = new Map<string, Punch>();
  const late = new Set<string>();
  for (const log of logs) {
    const previous = latest.get(log.staffId);
    if (!previous || Date.parse(log.timestamp) > Date.parse(previous.timestamp)) latest.set(log.staffId, log);
    if (log.action === "in" && log.status === "late") late.add(log.staffId);
  }
  return {
    totalPunch: logs.length,
    present: latest.size,
    currentlyIn: [...latest.values()].filter(log => log.action === "in").length,
    late: late.size,
  };
}

export function validAttendanceLogs(value: unknown): value is Punch[] {
  return Array.isArray(value) && value.every(log =>
    typeof log?.staffId === "string" && log.staffId.length > 0 &&
    (log.action === "in" || log.action === "out") && Number.isFinite(Date.parse(log.timestamp))
  );
}
