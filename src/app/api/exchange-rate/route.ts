import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

async function fetchLkrToUsdRate(): Promise<number | null> {
  // Primary: open.er-api.com
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/LKR", {
      next: { revalidate: 900 },
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const data = await res.json();
      const rate = data?.rates?.USD;
      if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
        return rate;
      }
    }
  } catch {
    // Fall through to secondary provider
  }

  // Fallback: fawazahmed0 currency-api on jsDelivr
  try {
    const res = await fetch(
      "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/lkr.json",
      {
        next: { revalidate: 900 },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (res.ok) {
      const data = await res.json();
      const rate = data?.lkr?.usd;
      if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
        return rate;
      }
    }
  } catch {
    // Both providers failed
  }

  return null;
}

export async function GET() {
  const rate = await fetchLkrToUsdRate();
  if (rate === null) {
    return NextResponse.json(
      { base: "LKR", currency: "USD", rate: null, error: "Unable to fetch exchange rate" },
      { status: 502 }
    );
  }

  return NextResponse.json(
    { base: "LKR", currency: "USD", rate },
    {
      status: 200,
      headers: {
        "Cache-Control": "private, max-age=300",
      },
    }
  );
}
