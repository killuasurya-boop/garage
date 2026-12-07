import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit waiter 6 Des 2026: Pesankan waiter memakai kunci anti-dobel DURABLE (disimpan di order),
// bukan hanya cache memori 60 dtk; error layanan tidak membocorkan teks SQL/internal.
const mocks = vi.hoisted(() => ({ session: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/server-auth", () => ({ requireGarageSession: mocks.session }));
vi.mock("@/lib/garage-service", () => ({ createCustomerOrder: mocks.create }));

const { POST } = await import("@/app/api/waiter/orders/route");

const body = { tableLabel: "07", items: [{ itemId: "itm-1", variantId: "reg", qty: 2 }] };
function post(key?: string) {
  return new Request("http://localhost/api/waiter/orders", {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "x-idempotency-key": key } : {}) },
    body: JSON.stringify(body),
  });
}

describe("POST /api/waiter/orders", () => {
  beforeEach(() => {
    mocks.session.mockReset();
    mocks.create.mockReset();
    mocks.session.mockResolvedValue({
      data: { user: { id: "waiter-1", name: "Andi" }, profile: { outlet: { id: "outlet-1" } } },
      response: null,
    });
  });

  it("kunci klien diteruskan ke order (di-scope per akun waiter), outlet dari akun", async () => {
    mocks.create.mockResolvedValue({ order: { id: "o1", orderNo: "ORD-1" } });
    const res = await POST(post("waiter-abcdef12"));
    expect(res.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        clientRequestKey: "waiter:waiter-1:waiter-abcdef12",
        staffOrder: true,
        outletId: "outlet-1",
        tableLabel: "Meja 07",
        guestName: "Meja 07 · Andi",
      }),
    );
  });

  it("kunci sama isi beda dalam jendela cache → tidak memakai hasil cache, cek durable yang menjawab", async () => {
    mocks.create.mockResolvedValueOnce({ order: { id: "o3", orderNo: "ORD-3" } });
    expect((await POST(post("waiter-cache-0001"))).status).toBe(201);
    const changed = new Request("http://localhost/api/waiter/orders", {
      method: "POST",
      headers: { "content-type": "application/json", "x-idempotency-key": "waiter-cache-0001" },
      body: JSON.stringify({ ...body, items: [{ itemId: "itm-1", variantId: "reg", qty: 5 }] }),
    });
    mocks.create.mockRejectedValueOnce(Object.assign(new Error("Kunci checkout sudah digunakan untuk pesanan berbeda."), { code: "IDEMPOTENCY_MISMATCH" }));
    expect((await POST(changed)).status).toBe(409);
    expect(mocks.create).toHaveBeenCalledTimes(2);
    // Isi sama → hasil cache (tanpa panggilan layanan baru).
    expect((await POST(post("waiter-cache-0001"))).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it("tanpa kunci tetap bisa (klien lama), tanpa kunci durable", async () => {
    mocks.create.mockResolvedValue({ order: { id: "o2", orderNo: "ORD-2" } });
    expect((await POST(post())).status).toBe(201);
    expect(mocks.create.mock.calls[0][0].clientRequestKey).toBeUndefined();
  });

  it("kunci sama isi beda → 409 IDEMPOTENCY_MISMATCH; error DB tidak bocor", async () => {
    mocks.create.mockRejectedValueOnce(Object.assign(new Error("Kunci checkout sudah digunakan untuk pesanan berbeda. Muat ulang keranjang."), { code: "IDEMPOTENCY_MISMATCH" }));
    const mismatch = await POST(post("waiter-mismatch1"));
    expect(mismatch.status).toBe(409);
    expect((await mismatch.json()).error.code).toBe("IDEMPOTENCY_MISMATCH");

    mocks.create.mockRejectedValueOnce(new Error('Failed query: insert into "orders" values ($1)'));
    const leaked = await POST(post("waiter-dbfail001"));
    const json = await leaked.json();
    expect(json.error.code).toBe("WAITER_ORDER_FAILED");
    expect(json.error.message).not.toMatch(/insert|Failed query/i);
  });
});
