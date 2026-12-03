import { describe, expect, it } from "vitest";

import type { CustomerOrder } from "@/lib/garage-api-types";
import { canAcceptCustomerOrder, canFinalizeCustomerOrder, finalizeLabelFor } from "@/components/garage/garage-app-helpers";

const base = { status: "pending_cashier", fulfillment: "dine_in" } as unknown as CustomerOrder;

describe("Terima pesanan QR di kasir", () => {
  it("order dine-in biasa bisa diterima", () => {
    expect(canAcceptCustomerOrder(base)).toBe(true);
    expect(finalizeLabelFor(base, "Final Bayar")).toBe("Final Bayar");
  });
  it("order menu digital tidak menampilkan Terima (server menolak), diterima lewat Cek Bayar & Terima", () => {
    const order = { ...base, digitalMenu: true } as CustomerOrder;
    expect(canAcceptCustomerOrder(order)).toBe(false);
    expect(canFinalizeCustomerOrder(order)).toBe(true);
    expect(finalizeLabelFor(order, "Final Bayar")).toBe("Cek Bayar & Terima");
    expect(finalizeLabelFor({ ...order, status: "accepted" } as CustomerOrder, "Final Bayar")).toBe("Final Bayar");
  });
});
