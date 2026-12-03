// src/app/api/maintenance-status/route.ts
import { NextResponse } from "next/server";
import { getMaintenanceAccessStatus } from "@/lib/maintenance";

export const dynamic = "force-dynamic";

export async function GET() {
  const status = await getMaintenanceAccessStatus();
  return NextResponse.json(status, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
