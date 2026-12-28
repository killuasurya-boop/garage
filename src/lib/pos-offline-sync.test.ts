import { afterEach, expect, it, vi } from "vitest";
import { setPosSyncListener, startSyncWorker, stopSyncWorker } from "./pos-offline-sync";

const queue = vi.hoisted(() => ({
  listQueue: vi.fn(), markSyncing: vi.fn(), markSynced: vi.fn(),
  markFailed: vi.fn(), resetStuckSyncing: vi.fn(),
}));
vi.mock("@/lib/pos-offline-queue", () => queue);

afterEach(() => {
  stopSyncWorker();
  setPosSyncListener(null);
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([false, true])("notifikasi hanya untuk klaim yang diselesaikan tab ini (klaim aktif %s)", async active => {
  vi.stubGlobal("window", { setInterval: () => 1, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { orderId: "id", orderNo: "POS-1" } })));
  queue.listQueue.mockResolvedValueOnce([{ id: "sale", context: "cashier", status: "pending", attempts: 1, payload: {} }])
    .mockResolvedValue([]);
  queue.markSyncing.mockResolvedValue(true);
  queue.markSynced.mockResolvedValue(active);
  const notify = vi.fn();
  setPosSyncListener(notify);
  startSyncWorker("cashier");
  await vi.waitFor(() => expect(queue.markSynced).toHaveBeenCalledWith("sale", 2));
  // Tunggu akhir putaran worker, termasuk callback sesudah update IndexedDB.
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(queue.markFailed).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledTimes(active ? 1 : 0);
  if (active) expect(notify).toHaveBeenCalledWith(1);
});
