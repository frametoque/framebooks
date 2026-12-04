import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  ADMIN_2FA_PENDING_COOKIE_NAME,
  createAdminGooglePendingToken,
  getAdmin2faCookieOptions,
  isHttpsRequest,
} from "@/app/(dashboard)/admin/_lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const forwarded = req.headers.get("x-forwarded-for");
    const ip = forwarded
      ? forwarded.split(",")[0].trim()
      : req.headers.get("x-real-ip") || "127.0.0.1";

    const ipRateCheck = checkRateLimit("admin-google-start-ip", ip, {
      windowMs: 15 * 60 * 1000,
      max: 20,
    });
    if (!ipRateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many login attempts from this network. Please wait ${Math.ceil(
            ipRateCheck.retryAfterSeconds / 60
          )} minute(s).`,
        },
        { status: 429, headers: { "Cache-Control": "no-store" } }
      );
    }

    const body = await req.json().catch(() => null);
    const callbackUrl = typeof body?.callbackUrl === "string" ? body.callbackUrl : "/admin";

    const pendingToken = createAdminGooglePendingToken(callbackUrl);
    const secure = await isHttpsRequest(req.headers, req.nextUrl.protocol);

    const res = NextResponse.json(
      { success: true },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
    res.cookies.set(
      ADMIN_2FA_PENDING_COOKIE_NAME,
      pendingToken,
      getAdmin2faCookieOptions(secure)
    );
    return res;
  } catch (err) {
    console.error("[Admin Google Start API] Error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to initiate Google sign-in." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
