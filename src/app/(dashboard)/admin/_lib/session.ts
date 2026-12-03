// src/app/(dashboard)/admin/_lib/session.ts
import crypto from "crypto";
import { cookies, headers } from "next/headers";

export const ADMIN_COOKIE_NAME = "framebooks-admin-token";
export const ADMIN_2FA_PENDING_COOKIE_NAME = "framebooks-admin-2fa-pending";

export const ADMIN_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60; // 12 hours strict admin session
export const ADMIN_2FA_MAX_AGE_SECONDS = 10 * 60; // 10 minutes to complete Google 2FA

/**
 * Determines whether the incoming request arrived over HTTPS so the Secure
 * cookie flag is only set on actual HTTPS origins (avoiding cookie drops on HTTP hosts).
 */
export async function isHttpsRequest(reqHeaders?: Headers, fallbackProtocol?: string): Promise<boolean> {
  const hdrs = reqHeaders ?? (await headers());
  const forwardedProto = hdrs.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwardedProto === "https") return true;
  if (forwardedProto === "http") return false;

  if (hdrs.get("x-forwarded-ssl")?.trim().toLowerCase() === "on") return true;

  const origin = hdrs.get("origin") || "";
  if (origin.startsWith("https://")) return true;
  if (origin.startsWith("http://")) return false;

  const referer = hdrs.get("referer") || "";
  if (referer.startsWith("https://")) return true;
  if (referer.startsWith("http://")) return false;

  if (fallbackProtocol) {
    return fallbackProtocol.replace(":", "").toLowerCase() === "https";
  }

  return false;
}

export function getAdminCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge: ADMIN_SESSION_MAX_AGE_SECONDS,
  };
}

export function getAdmin2faCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge: ADMIN_2FA_MAX_AGE_SECONDS,
  };
}

function getSecret(): string {
  const secret = process.env.ADMIN_AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new Error("Missing required authentication secret (ADMIN_AUTH_SECRET or NEXTAUTH_SECRET)");
  }
  return secret;
}

export interface AdminTokenPayload {
  id: number;
  email: string;
  systemRole: string;
  purpose?: string;
  iat: number;
  exp: number;
}

export interface AdminPending2faPayload {
  id: number;
  email: string;
  systemRole: string;
  callbackUrl: string;
  purpose: "admin_2fa";
  iat: number;
  exp: number;
}

function signPayload(payloadObj: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", getSecret())
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function verifySignedPayload<T extends { exp?: number }>(token: string): T | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;

    const expectedSignature = crypto
      .createHmac("sha256", getSecret())
      .update(`${header}.${payload}`)
      .digest("base64url");

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSignature);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const data: T = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const now = Math.floor(Date.now() / 1000);
    if (!data.exp || data.exp <= now) {
      return null;
    }

    return data;
  } catch {
    return null;
  }
}

/**
 * Creates a signed JWT-like token using HMAC-SHA256.
 */
export function createAdminToken(user: { id: number; email: string; systemRole: string }): string {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ADMIN_SESSION_MAX_AGE_SECONDS;

  return signPayload({
    id: user.id,
    email: user.email.trim().toLowerCase(),
    systemRole: user.systemRole,
    purpose: "admin_session",
    iat,
    exp,
  });
}

/**
 * Verifies the admin session token signature and expiration.
 */
export function verifyAdminToken(token: string): AdminTokenPayload | null {
  const data = verifySignedPayload<AdminTokenPayload>(token);
  if (!data || data.purpose === "admin_2fa" || !data.id) {
    return null;
  }
  return data;
}

/**
 * Creates a short-lived signed token representing Factor 1 completion awaiting Google 2FA.
 */
export function createAdmin2faPendingToken(user: {
  id: number;
  email: string;
  systemRole: string;
  callbackUrl?: string;
}): string {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ADMIN_2FA_MAX_AGE_SECONDS;
  const rawCb = user.callbackUrl || "/admin";
  const safeCb =
    !rawCb || rawCb.includes("/admin/login") || !rawCb.startsWith("/admin") || rawCb.startsWith("//")
      ? "/admin"
      : rawCb;

  return signPayload({
    id: user.id,
    email: user.email.trim().toLowerCase(),
    systemRole: user.systemRole,
    callbackUrl: safeCb,
    purpose: "admin_2fa",
    iat,
    exp,
  });
}

/**
 * Verifies a pending 2FA token created after Factor 1 credential verification.
 */
export function verifyAdmin2faPendingToken(token: string): AdminPending2faPayload | null {
  const data = verifySignedPayload<AdminPending2faPayload>(token);
  if (!data || data.purpose !== "admin_2fa" || !data.id || !data.email) {
    return null;
  }
  return data;
}

/**
 * Sets the dedicated admin session cookie.
 */
export async function setAdminSessionCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  const secure = await isHttpsRequest();
  cookieStore.set(ADMIN_COOKIE_NAME, token, getAdminCookieOptions(secure));
}

/**
 * Clears the dedicated admin session cookie.
 */
export async function clearAdminSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_COOKIE_NAME);
  cookieStore.delete(ADMIN_2FA_PENDING_COOKIE_NAME);
}
