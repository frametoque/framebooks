import { NextResponse } from "next/server";
import { getLandingPlansFormatted } from "@/lib/plans-db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const plans = await getLandingPlansFormatted();
    return NextResponse.json(plans);
  } catch (error) {
    console.error("[/api/plans] Failed to fetch plans:", error);
    return NextResponse.json({ error: "Failed to fetch plans" }, { status: 500 });
  }
}
