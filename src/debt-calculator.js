function parseBrazilianNumber(value) {
  const compact = value.trim().replace(/\s/g, "");
  if (!compact) return undefined;

  // Comma means decimal separator; dots are therefore thousands separators.
  if (compact.includes(",")) {
    const normalized = compact.replace(/\./g, "").replace(",", ".");
    return /^\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : undefined;
  }

  // `1.000` is customary Brazilian thousands notation, while `1000.50` is
  // accepted as a decimal-dot value as well.
  if (/^\d{1,3}(?:\.\d{3})+$/.test(compact)) return Number(compact.replace(/\./g, ""));
  return /^\d+(?:\.\d+)?$/.test(compact) ? Number(compact) : undefined;
}

export function parseDebtArguments(argument) {
  if (typeof argument !== "string") return undefined;
  const match = argument.trim().match(/^(?:R\$\s*)?([\d.,]+)\s+([\d.,]+)\s*%?\s+(\d+)\s*[xX]?$/u);
  if (!match) return undefined;

  const installment = parseBrazilianNumber(match[1]);
  const monthlyRatePercent = parseBrazilianNumber(match[2]);
  const termMonths = Number(match[3]);
  if (!Number.isFinite(installment) || installment <= 0
    || !Number.isFinite(monthlyRatePercent) || monthlyRatePercent < 0
    || !Number.isSafeInteger(termMonths) || termMonths <= 0 || termMonths > 1_200) {
    return undefined;
  }
  return { installment, monthlyRatePercent, termMonths };
}

export function calculateDebtBalance({ installment, monthlyRatePercent, termMonths }) {
  const rate = monthlyRatePercent / 100;
  const balance = rate === 0
    ? installment * termMonths
    : installment * (1 - (1 + rate) ** -termMonths) / rate;
  if (!Number.isFinite(balance) || balance < 0) throw new RangeError("Nao foi possivel calcular o saldo devedor.");
  return balance;
}

export function formatBrazilianCurrency(value) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}
