import { describe, expect, it } from "vitest";

import { isEwalletAccount, parseBankAccounts, splitPaymentAccounts } from "@/lib/bank-accounts";

describe("rekening & e-wallet menu digital (Owner 1 Des 2026)", () => {
  const text = "BNI | 2114194027 | Suryadi\nBANK JAGO | 507300982382 | Suryadi\nDANA | 081396186251 | Suryadi";

  it("DANA dipisah dari rekening bank", () => {
    const { banks, ewallets } = splitPaymentAccounts(parseBankAccounts(text));
    expect(banks.map((row) => row.bank)).toEqual(["BNI", "BANK JAGO"]);
    expect(ewallets).toEqual([expect.objectContaining({ bank: "DANA", number: "081396186251", holder: "Suryadi" })]);
  });

  it("nama e-wallet lain dikenali, bank biasa tidak", () => {
    expect(isEwalletAccount({ bank: "OVO" })).toBe(true);
    expect(isEwalletAccount({ bank: "gopay" })).toBe(true);
    expect(isEwalletAccount({ bank: "BCA" })).toBe(false);
    expect(isEwalletAccount({ bank: "DANAMON" })).toBe(false);
  });

  it("hanya DANA yang ditawarkan sebagai e-wallet; OVO tidak masuk Transfer bank maupun e-wallet", () => {
    const { banks, ewallets } = splitPaymentAccounts(parseBankAccounts(`${text}\nOVO | 0812000111 | Suryadi`));
    expect(ewallets.map((row) => row.bank)).toEqual(["DANA"]);
    expect(banks.map((row) => row.bank)).toEqual(["BNI", "BANK JAGO"]);
  });
});
