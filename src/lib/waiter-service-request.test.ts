import { describe, expect, it } from "vitest";

import { serviceRequestWait } from "./waiter-service-request";

describe("serviceRequestWait", () => {
  const now = new Date("2026-12-06T10:10:00Z");
  it("baru / kuning ≥3 mnt / merah ≥5 mnt", () => {
    expect(serviceRequestWait("2026-12-06T10:09:30Z", now)).toEqual({ minutes: 0, level: "ok" });
    expect(serviceRequestWait("2026-12-06T10:07:00Z", now)).toEqual({ minutes: 3, level: "watch" });
    expect(serviceRequestWait("2026-12-06T10:05:00Z", now)).toEqual({ minutes: 5, level: "late" });
  });
  it("belum sinkron / tanggal rusak / jam perangkat mundur = 0", () => {
    expect(serviceRequestWait("2026-12-06T10:00:00Z", null).minutes).toBe(0);
    expect(serviceRequestWait("bukan-tanggal", now).minutes).toBe(0);
    expect(serviceRequestWait("2026-12-06T10:20:00Z", now).minutes).toBe(0);
  });
});
