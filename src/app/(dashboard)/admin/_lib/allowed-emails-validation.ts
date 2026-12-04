import { isStaffRole, type AdminRole } from "./permissions.ts";

export const DEFAULT_ADMIN_EMAIL = "frametoque@gmail.com";

export interface AdminAllowedEmailRecord {
  id: number;
  email: string;
  role: AdminRole;
  note: string | null;
  added_by: string | null;
  created_at: string;
  updated_at: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeAdminEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidAdminEmail(raw: string): boolean {
  const email = normalizeAdminEmail(raw);
  return email.length > 0 && email.length <= 320 && EMAIL_REGEX.test(email);
}

export function normalizeAllowedAdminRole(raw?: string | null): AdminRole {
  const role = (raw || "").trim().toLowerCase();
  if (isStaffRole(role)) {
    return role as AdminRole;
  }
  return "super_admin";
}
