import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import sql from "@/lib/db";
import { getApprovedAdminEmail } from "@/app/(dashboard)/admin/_lib/allowed-emails";
import { isStaffRole } from "@/app/(dashboard)/admin/_lib/permissions";
import {
  ADMIN_2FA_PENDING_COOKIE_NAME,
  ADMIN_COOKIE_NAME,
  createAdminToken,
  getAdminCookieOptions,
  isHttpsRequest,
  verifyAdminGooglePendingToken,
} from "@/app/(dashboard)/admin/_lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const loginBase = new URL("/admin/login", req.url);

  const pendingCookie = req.cookies.get(ADMIN_2FA_PENDING_COOKIE_NAME)?.value;
  if (!pendingCookie) {
    loginBase.searchParams.set("error", "session_expired");
    return NextResponse.redirect(loginBase);
  }

  const pending = verifyAdminGooglePendingToken(pendingCookie);
  if (!pending) {
    loginBase.searchParams.set("error", "session_expired");
    const res = NextResponse.redirect(loginBase);
    res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
    return res;
  }

  const nextAuthToken = await getToken({
    req,
    secret: process.env.NEXTAUTH_SECRET,
  }).catch(() => null);

  const authProvider =
    typeof nextAuthToken?.authProvider === "string" ? nextAuthToken.authProvider : "";
  const googleEmail =
    authProvider === "google" && typeof nextAuthToken?.email === "string"
      ? nextAuthToken.email.trim().toLowerCase()
      : "";
  const googleName =
    typeof nextAuthToken?.name === "string" ? nextAuthToken.name.trim() : "";
  const googlePicture =
    typeof nextAuthToken?.picture === "string" ? nextAuthToken.picture.trim() : "";

  if (!googleEmail) {
    loginBase.searchParams.set("error", "google_required");
    const res = NextResponse.redirect(loginBase);
    res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
    return res;
  }

  const approved = await getApprovedAdminEmail(googleEmail);
  if (!approved) {
    loginBase.searchParams.set("error", "unauthorized_email");
    loginBase.searchParams.set("got", googleEmail);
    const res = NextResponse.redirect(loginBase);
    res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
    return res;
  }

  const effectiveRole = isStaffRole(approved.role) ? approved.role : "super_admin";

  const existingRows = await sql`
    SELECT id, email, system_role, is_banned, deleted_at
    FROM platform_admins
    WHERE LOWER(email) = ${googleEmail}
    LIMIT 1
  `;

  let adminId: number;
  let adminEmail: string;

  if (existingRows.length > 0) {
    const existing = existingRows[0];
    if (existing.is_banned || existing.deleted_at) {
      loginBase.searchParams.set("error", "account_disabled");
      const res = NextResponse.redirect(loginBase);
      res.cookies.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
      return res;
    }

    await sql`
      UPDATE platform_admins
      SET last_login_at = NOW(),
          system_role = ${effectiveRole},
          full_name = COALESCE(NULLIF(full_name, ''), ${googleName || googleEmail.split("@")[0]}),
          avatar_url = COALESCE(${googlePicture || null}, avatar_url)
      WHERE id = ${existing.id}
    `;

    adminId = Number(existing.id);
    adminEmail = String(existing.email).trim().toLowerCase();
  } else {
    const inserted = await sql`
      INSERT INTO platform_admins (
        email, password_hash, full_name, avatar_url, system_role, last_login_at
      )
      VALUES (
        ${googleEmail},
        'google_oauth_only',
        ${googleName || googleEmail.split("@")[0]},
        ${googlePicture || null},
        ${effectiveRole},
        NOW()
      )
      RETURNING id, email
    `;
    adminId = Number(inserted[0].id);
    adminEmail = String(inserted[0].email).trim().toLowerCase();
  }

  const sessionToken = createAdminToken({
    id: adminId,
    email: adminEmail,
    systemRole: effectiveRole,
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
