import { expect, it } from "vitest";
import { parsePoNumber, supplierPaymentAmount } from "./wms-master-form";

it("menerima rupiah bulat sesuai batas pembayaran supplier", () => {
  expect(supplierPaymentAmount("Rp 150.000")).toBe(150000);
  expect(supplierPaymentAmount("2000000000")).toBe(2000000000);
  for (const input of ["", "0", "-5000", "5.00", "1,2", "1e4", "2000000001", "1 000", "0.500"]) {
    expect(supplierPaymentAmount(input)).toBe(0);
  }
});

it("memisahkan desimal PO dan nominal pembayaran", () => {
  expect(parsePoNumber("0,0001")).toBe(0.0001);
  expect(parsePoNumber("1.500,25")).toBe(1500.25);
  expect(parsePoNumber("0")).toBe(0);
  for (const input of ["", "salah", "-2", "1e3", "12.34,5", "1,2,3"]) {
    expect(parsePoNumber(input)).toBeNaN();
  }
});
