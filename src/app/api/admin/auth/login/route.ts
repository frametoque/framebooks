import { NextRequest, NextResponse } from "next/server";
import { authenticateAdminLogin } from "@/app/(dashboard)/admin/_lib/login";
import {
  ADMIN_2FA_PENDING_COOKIE_NAME,
  createAdmin2faPendingToken,
  getAdmin2faCookieOptions,
  isHttpsRequest,
} from "@/app/(dashboard)/admin/_lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const email = typeof body?.email === "string" ? body.email : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const callbackUrl = typeof body?.callbackUrl === "string" ? body.callbackUrl : "/admin";

    const forwarded = req.headers.get("x-forwarded-for");
    const ip = forwarded ? forwarded.split(",")[0].trim() : req.headers.get("x-real-ip") || "127.0.0.1";

    const result = await authenticateAdminLogin({ email, password, ip });

    if (!result.success || !result.admin) {
      return NextResponse.json(
        { success: false, error: result.error || "Invalid admin email or password." },
        { status: result.status || 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const pendingToken = createAdmin2faPendingToken({
      id: result.admin.id,
      email: result.admin.email,
      systemRole: result.admin.systemRole,
      callbackUrl,
    });

    const secure = await isHttpsRequest(req.headers, req.nextUrl.protocol);
    const res = NextResponse.json(
      {
        success: true,
        requiresTwoFactor: true,
        email: result.admin.email,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
    res.cookies.set(ADMIN_2FA_PENDING_COOKIE_NAME, pendingToken, getAdmin2faCookieOptions(secure));
    return res;
  } catch (err: any) {
    console.error("[Admin Login API] Error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "An unexpected error occurred." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
