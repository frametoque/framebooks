// src/lib/invoice-layout/currency.ts

export function formatInvoiceAmount(
  amount: number | string,
  currency = "LKR",
  showCurrency = true,
  showCents = true
): string {
  const num = typeof amount === "number" ? amount : parseFloat(amount || "0");
  const decimals = showCents ? 2 : 0;
  if (Number.isNaN(num)) {
    const zero = showCents ? "0.00" : "0";
    return showCurrency ? `${currency === "LKR" ? "Rs." : currency} ${zero}` : zero;
  }
  const formatted = new Intl.NumberFormat("en-LK", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
  if (!showCurrency) return formatted;
  return `${currency === "LKR" ? "Rs." : currency} ${formatted}`;
}

export function getInvoiceCurrencyParts(
  amount: number | string,
  currency = "LKR",
  showCurrency = true,
  showCents = true
): { symbol: string; formatted: string } {
  const num = typeof amount === "number" ? amount : parseFloat(amount || "0");
  const decimals = showCents ? 2 : 0;
  const formatted = Number.isNaN(num)
    ? (showCents ? "0.00" : "0")
    : new Intl.NumberFormat("en-LK", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(num);
  const symbol = showCurrency ? (currency === "LKR" ? "Rs." : currency) : "";
  return { symbol, formatted };
}

export function computeQuotationPdfAmounts(q: any): {
  subtotal: number;
  discount: number;
  advance: number;
  total: number;
  total_due: number;
} {
  const discount = Number(q?.discount || 0);
  const advance = Number(q?.advance || 0);
  const total = Number(q?.amount || 0);
  const items = Array.isArray(q?.items) ? q.items : [];
  const itemsSubtotal = items.reduce((sum: number, it: any) => {
    const qty = Number(it?.quantity ?? it?.qty ?? 1) || 0;
    const rate = Number(it?.rate ?? it?.price ?? 0) || 0;
    const lineTotal =
      it?.total !== undefined && it?.total !== null ? Number(it.total) : qty * rate;
    return sum + (Number.isFinite(lineTotal) ? lineTotal : 0);
  }, 0);
  const subtotal = itemsSubtotal > 0 ? itemsSubtotal : total + discount;
  const total_due =
    q?.total_due !== undefined && q?.total_due !== null
      ? Number(q.total_due)
      : Math.max(0, total - advance);

  return { subtotal, discount, advance, total, total_due };
}
