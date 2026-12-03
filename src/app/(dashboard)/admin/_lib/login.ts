import sql from "@/lib/db";
import { verifyPassword } from "@/app/(dashboard)/admin/_lib/passwords";
import { isStaffRole } from "@/app/(dashboard)/admin/_lib/permissions";
import { checkRateLimit } from "@/lib/security/rate-limit";

export interface AdminAuthenticateResult {
  success: boolean;
  admin?: {
    id: number;
    email: string;
    systemRole: string;
  };
  error?: string;
  status?: number;
}

/**
 * Validates Factor 1 admin credentials and rate limits without issuing a full session yet.
 */
export async function authenticateAdminLogin({
  email,
  password,
  ip,
}: {
  email: string;
  password: string;
  ip: string;
}): Promise<AdminAuthenticateResult> {
  if (!email || !password) {
    return { success: false, error: "Email and password are required.", status: 400 };
  }

  const cleanEmail = email.trim().toLowerCase();

  // Global IP rate limit: max 20 attempts per 15 minutes per IP
  const ipRateCheck = checkRateLimit("admin-login-ip", ip, { windowMs: 15 * 60 * 1000, max: 20 });
  if (!ipRateCheck.allowed) {
    return {
      success: false,
      error: `Too many login attempts from this network. Please wait ${Math.ceil(ipRateCheck.retryAfterSeconds / 60)} minute(s).`,
      status: 429,
    };
  }

  // Account + IP rate limit: prevents third-party attacker from locking out admin
  const rateCheck = checkRateLimit("admin-login", `${ip}:${cleanEmail}`, { windowMs: 15 * 60 * 1000, max: 5 });
  if (!rateCheck.allowed) {
    return {
      success: false,
      error: `Too many failed login attempts for this account. Please wait ${Math.ceil(rateCheck.retryAfterSeconds / 60)} minute(s) before trying again.`,
      status: 429,
    };
  }

  const rows = await sql`
    SELECT id, email, password_hash, full_name, system_role, is_banned, deleted_at
    FROM platform_admins
    WHERE LOWER(email) = ${cleanEmail}
    LIMIT 1
  `;

  if (rows.length === 0) {
    return { success: false, error: "Invalid admin email or password.", status: 401 };
  }

  const user = rows[0];

  const systemRole = user.system_role || "user";
  if (!isStaffRole(systemRole)) {
    return { success: false, error: "Access denied: Not an administrative account.", status: 403 };
  }

  if (user.is_banned || user.deleted_at) {
    return { success: false, error: "Account has been deactivated or suspended.", status: 403 };
  }

  if (!user.password_hash) {
    return { success: false, error: "No password configured for this admin account.", status: 401 };
  }

  const isValid = verifyPassword(password, user.password_hash);
  if (!isValid) {
    return { success: false, error: "Invalid admin email or password.", status: 401 };
  }

  return {
    success: true,
    admin: {
      id: user.id,
      email: user.email.trim().toLowerCase(),
      systemRole,
    },
  };
}
