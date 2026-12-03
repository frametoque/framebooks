import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import sql from "@/lib/db";
import { isStaffRole } from "@/app/(dashboard)/admin/_lib/permissions";
import {
  ADMIN_2FA_PENDING_COOKIE_NAME,
  ADMIN_COOKIE_NAME,
  createAdminToken,
  getAdminCookieOptions,
  isHttpsRequest,
  verifyAdmin2faPendingToken,
} from "@/app/(dashboard)/admin/_lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const loginBase = new URL("/admin/login", req.url);

  const pendingCookie = req.cookies.get(ADMIN_2FA_PENDING_COOKIE_NAME)?.value;
  if (!pendingCookie) {
    loginBase.searchParams.set("error", "2fa_expired");
    return NextResponse.redirect(loginBase);
  }

  const pending = verifyAdmin2faPendingToken(pendingCookie);
  if (!pending) {
    loginBase.searchParams.set("error", "2fa_expired");
    const res = NextResponse.redirect(loginBase);
    res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
    return res;
  }

  // Verify the Google-authenticated NextAuth JWT
  const nextAuthToken = await getToken({
    req,
    secret: process.env.NEXTAUTH_SECRET,
  }).catch(() => null);

  const authProvider = typeof nextAuthToken?.authProvider === "string" ? nextAuthToken.authProvider : "";
  const googleEmail =
    authProvider === "google" && typeof nextAuthToken?.email === "string"
      ? nextAuthToken.email.trim().toLowerCase()
      : "";

  if (!googleEmail) {
    loginBase.searchParams.set("error", "google_required");
    return NextResponse.redirect(loginBase);
  }

  if (googleEmail !== pending.email) {
    loginBase.searchParams.set("error", "google_mismatch");
    loginBase.searchParams.set("got", googleEmail);
    return NextResponse.redirect(loginBase);
  }

  // Re-verify platform admin account status before issuing session cookie
  const rows = await sql`
    SELECT id, email, system_role, is_banned, deleted_at
    FROM platform_admins
    WHERE id = ${pending.id} AND LOWER(email) = ${pending.email}
    LIMIT 1
  `;

  if (rows.length === 0) {
    loginBase.searchParams.set("error", "2fa_expired");
    const res = NextResponse.redirect(loginBase);
    res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
    return res;
  }

  const admin = rows[0];
  const systemRole = admin.system_role || "user";
  if (admin.is_banned || admin.deleted_at || !isStaffRole(systemRole)) {
    loginBase.searchParams.set("error", "account_disabled");
    const res = NextResponse.redirect(loginBase);
    res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
    return res;
  }

  await sql`UPDATE platform_admins SET last_login_at = NOW() WHERE id = ${admin.id}`;

  const sessionToken = createAdminToken({
    id: admin.id,
    email: admin.email,
    systemRole,
  });

  const safeCallback =
    pending.callbackUrl &&
    pending.callbackUrl.startsWith("/admin") &&
    !pending.callbackUrl.includes("/admin/login") &&
    !pending.callbackUrl.startsWith("//")
      ? pending.callbackUrl
      : "/admin";

  const secure = await isHttpsRequest(req.headers, req.nextUrl.protocol);
  const res = NextResponse.redirect(new URL(safeCallback, req.url));
  res.cookies.set(ADMIN_COOKIE_NAME, sessionToken, getAdminCookieOptions(secure));
  res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
  return res;
}
