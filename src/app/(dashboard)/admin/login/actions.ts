// src/app/(dashboard)/admin/login/actions.ts
"use server";

import { authenticateAdminLogin } from "@/app/(dashboard)/admin/_lib/login";
import {
  ADMIN_2FA_PENDING_COOKIE_NAME,
  clearAdminSessionCookie,
  createAdmin2faPendingToken,
  getAdmin2faCookieOptions,
  isHttpsRequest,
} from "@/app/(dashboard)/admin/_lib/session";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";

export async function adminLoginAction({
  email,
  password,
}: {
  email: string;
  password: string;
}): Promise<{ success: boolean; requiresTwoFactor?: boolean; email?: string; error?: string }> {
  const headerStore = await headers();
  const forwarded = headerStore.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : headerStore.get("x-real-ip") || "127.0.0.1";

  const result = await authenticateAdminLogin({ email, password, ip });
  if (!result.success || !result.admin) {
    return { success: false, error: result.error || "Invalid admin email or password." };
  }

  const pendingToken = createAdmin2faPendingToken({
    id: result.admin.id,
    email: result.admin.email,
    systemRole: result.admin.systemRole,
  });
  const secure = await isHttpsRequest(headerStore);
  const cookieStore = await cookies();
  cookieStore.set(ADMIN_2FA_PENDING_COOKIE_NAME, pendingToken, getAdmin2faCookieOptions(secure));

  return { success: true, requiresTwoFactor: true, email: result.admin.email };
}

export async function adminLogoutAction() {
  await clearAdminSessionCookie();
  redirect("/admin/login");
}
