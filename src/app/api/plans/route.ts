import { NextResponse } from "next/server";
import { getLandingPlansFormatted } from "@/lib/plans-db";

export const revalidate = 3600;

export async function GET() {
  try {
    const plans = await getLandingPlansFormatted();
    return NextResponse.json(plans, {
      headers: {
        "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    });
  } catch (error) {
    console.error("[/api/plans] Failed to fetch plans:", error);
    return NextResponse.json({ error: "Failed to fetch plans" }, { status: 500 });
  }
}
