import test from "node:test";
import assert from "node:assert/strict";
import { calculateDebtBalance, parseDebtArguments } from "../src/debt-calculator.js";
import { parseIncomingText } from "../src/commands.js";

test("aceita as variacoes informadas para /devedor", () => {
  for (const input of ["1.000,00 1,7 96", "R$ 1.000,00 1.7% 96x", "1000,00 0% 12X"]) {
    const parsed = parseDebtArguments(input);
    assert.ok(parsed, input);
  }
  assert.equal(parseDebtArguments("1.000,00 1,7% 96 parcelas"), undefined);
  assert.deepEqual(parseIncomingText("/devedor R$ 1.000,00 1,7% 96x"), {
    type: "debt", syntax: "slash", installment: 1000, monthlyRatePercent: 1.7, termMonths: 96,
  });
  assert.deepEqual(parseIncomingText("devedor 1.000,00 1.7% 96x"), {
    type: "debt", syntax: "bare", installment: 1000, monthlyRatePercent: 1.7, termMonths: 96,
  });
});

test("calcula o valor presente de prestacoes fixas", () => {
  const balance = calculateDebtBalance({ installment: 935, monthlyRatePercent: 1.99, termMonths: 24 });
  assert.ok(Math.abs(balance - 17_704.57) < 0.01);
  assert.equal(calculateDebtBalance({ installment: 1000, monthlyRatePercent: 0, termMonths: 12 }), 12_000);
});
