import { afterEach, expect, it, vi } from "vitest";
import { createLatestRead } from "./latest-read";

afterEach(() => { vi.useRealTimers(); });

it("late completion cannot clear a newer read", () => {
  const reads = createLatestRead();
  const old = reads.start();
  const next = reads.start();
  expect(old.signal.aborted).toBe(true);
  expect(old.current()).toBe(false);
  old.finish();
  expect(reads.pending()).toBe(true);
  expect(next.current()).toBe(true);
  reads.cancel();
  expect(next.current()).toBe(false);
  expect(next.signal.aborted).toBe(true);
  expect(reads.pending()).toBe(false);
});

it("timeout allows an error message and the next poll, without leaving timers", () => {
  vi.useFakeTimers();
  const reads = createLatestRead();
  const slow = reads.start(30_000);
  vi.advanceTimersByTime(9_000);
  expect(slow.signal.aborted).toBe(false);
  vi.advanceTimersByTime(21_000);
  expect(slow.signal.aborted).toBe(true);
  expect(slow.current()).toBe(true);
  slow.finish();
  expect(reads.pending()).toBe(false);
  reads.start(30_000).finish();
  reads.start(30_000);
  reads.cancel();
  expect(vi.getTimerCount()).toBe(0);
});
