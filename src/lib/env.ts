/**
 * Safe server environment variable validation for production readiness.
 * Validates presence of critical environment variables without throwing
 * during static page generation / build phases.
 */

const REQUIRED_SERVER_VARS = [
  "DATABASE_URL",
  "NEXTAUTH_SECRET",
  "NEXTAUTH_URL",
] as const;

const OPTIONAL_SERVER_VARS = [
  "APP_MASTER_KEY",
  "CRON_SECRET",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
  "R2_PUBLIC_URL",
  "PAYMENTS_LK_SECRET_KEY",
  "PAYMENTS_LK_PUBLIC_KEY",
  "PAYMENTS_LK_WEBHOOK_SECRET",
  "STRIPE_SECRET_KEY",
  "STRIPE_PUBLISHABLE_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "PAYHERE_MERCHANT_ID",
  "PAYHERE_MERCHANT_SECRET",
  "PAYMENTS_LK_ENV",
  "BLIND_INDEX_KEY",
  "R2_S3_API",
] as const;

export function validateServerEnv(): { valid: boolean; missing: string[] } {
  if (typeof window !== "undefined") {
    // Client context - do not validate server environment
    return { valid: true, missing: [] };
  }

  const missing: string[] = [];

  for (const varName of REQUIRED_SERVER_VARS) {
    if (!process.env[varName]) {
      missing.push(varName);
    }
  }

  if (!process.env.APP_MASTER_KEY && !process.env.APP_SECRET_KEY) {
    missing.push("APP_MASTER_KEY");
  }

  if (missing.length > 0 && process.env.NODE_ENV === "production") {
    // Skip runtime logs during Next.js static build / typegen phases
    const isBuildPhase =
      process.env.NEXT_PHASE === "phase-production-build" ||
      process.env.npm_lifecycle_event === "build";

    if (!isBuildPhase) {
      // Log clearly instead of throwing at top-level module import so DB-backed routes
      // (e.g., NextAuth handlers, health/status endpoints) do not crash before handling requests.
      console.warn(
        `[Environment Warning] Missing server environment variables: ${missing.join(", ")}`
      );
    }
  }

  return {
    valid: missing.length === 0,
    missing,
  };
}
