import { NextResponse } from "next/server";
import { ADMIN_2FA_PENDING_COOKIE_NAME } from "@/app/(dashboard)/admin/_lib/session";

export const dynamic = "force-dynamic";

export async function POST() {
  const res = NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
  return res;
}
