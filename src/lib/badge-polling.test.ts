import { afterEach, expect, it, vi } from "vitest";
import { startBadgePolling } from "./badge-polling";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("tab tersembunyi menunda pembacaan dan hanya mengejar sekali saat dibuka", async () => {
  vi.useFakeTimers();
  const tab = Object.assign(new EventTarget(), { hidden: true });
  vi.stubGlobal("document", tab);
  vi.stubGlobal("window", globalThis);
  const read = vi.fn().mockResolvedValue(2);
  const update = vi.fn();
  const stop = startBadgePolling(15000, read, update);
  await vi.advanceTimersByTimeAsync(45000);
  expect(read).not.toHaveBeenCalled();
  tab.hidden = false;
  tab.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  tab.dispatchEvent(new Event("visibilitychange"));
  expect(read).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith(2);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

it("respons lambat tidak ditimpa polling atau diterapkan setelah keluar", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("window", globalThis);
  let release!: (count: number) => void;
  const read = vi.fn((_signal: AbortSignal) => new Promise<number>(resolve => { release = resolve; }));
  const update = vi.fn();
  const stop = startBadgePolling(15000, read, update);
  await vi.advanceTimersByTimeAsync(16000);
  expect(read).toHaveBeenCalledTimes(1);
  stop();
  expect(read.mock.calls[0][0].aborted).toBe(true);
  release(8);
  await vi.advanceTimersByTimeAsync(0);
  expect(update).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
