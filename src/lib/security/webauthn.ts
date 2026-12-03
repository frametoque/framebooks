import crypto from "crypto";

/**
 * Resolves the trusted WebAuthn RP ID and Origin rather than blindly reflecting arbitrary Host headers.
 */
export function resolveTrustedWebAuthnOrigin(req: Request): { rpID: string; origin: string } {
  const reqUrl = new URL(req.url);
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL;
  const allowedOrigins = new Set<string>();

  if (configuredUrl) {
    try {
      allowedOrigins.add(new URL(configuredUrl).origin);
    } catch {}
  }
  if (process.env.VERCEL_URL) {
    allowedOrigins.add(`https://${process.env.VERCEL_URL}`);
  }
  allowedOrigins.add("https://books.frametoque.com");

  if (
    process.env.NODE_ENV !== "production" &&
    (reqUrl.hostname === "localhost" || reqUrl.hostname === "127.0.0.1")
  ) {
    return { rpID: reqUrl.hostname, origin: reqUrl.origin };
  }

  if (allowedOrigins.has(reqUrl.origin)) {
    return { rpID: reqUrl.hostname, origin: reqUrl.origin };
  }

  const fallback = configuredUrl ? new URL(configuredUrl) : new URL("https://books.frametoque.com");
  return { rpID: fallback.hostname, origin: fallback.origin };
}

function getDeviceSecret(): string {
  return process.env.NEXTAUTH_SECRET || process.env.APP_MASTER_KEY || "fb_device_id_dev_only";
}

export function createSignedDeviceId(): string {
  const raw = crypto.randomUUID();
  const sig = crypto.createHmac("sha256", getDeviceSecret()).update(raw).digest("base64url").slice(0, 16);
  return `${raw}.${sig}`;
}

export function extractVerifiedDeviceId(cookieVal?: string | null): string | null {
  if (!cookieVal) return null;
  const dot = cookieVal.indexOf(".");
  if (dot <= 0) return null;
  const raw = cookieVal.slice(0, dot);
  const sig = cookieVal.slice(dot + 1);
  const expected = crypto.createHmac("sha256", getDeviceSecret()).update(raw).digest("base64url").slice(0, 16);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return cookieVal;
}
