// src/app/(dashboard)/layout.tsx
import React, { cache } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getAdminUser } from "@/app/(dashboard)/admin/_lib/auth";
import { redirect } from "next/navigation";

import sql from "@/lib/db";
import { generateTenantThemeCss, DEFAULT_ACCENT_HEX, resolvePaletteId } from "@/lib/theme/accent";
import { isCashierOnlyUser } from "@/app/(dashboard)/user/actions/rbac";
import { getMaintenanceAccessStatus } from "@/lib/maintenance";
import { MaintenanceScreen } from "@/components/MaintenanceScreen";

export const dynamic = "force-dynamic";

// Request-level memoized user + tenant lookup shared between generateMetadata and DashboardRootLayout
const getCachedDashboardUserTenant = cache(async (email: string) => {
  try {
    const rows = await sql`
      SELECT u.tenant_id, u.role, t.id as active_tenant_id, t.name as tenant_name, t.payment_status, t.accent_color
      FROM users u
      LEFT JOIN tenants t ON u.tenant_id = t.id
      WHERE LOWER(u.email) = ${email.toLowerCase()}
      LIMIT 1
    `;
    return rows[0] || null;
  } catch {
    return null;
  }
});

export async function generateMetadata(): Promise<Metadata> {
  const headersList = await headers();
  const pathname = headersList.get("x-pathname") || headersList.get("next-url") || "";
  if (pathname.startsWith("/admin")) {
    return {};
  }

  const { session } = await auth();
  let bizName = "";
  if (session?.user?.email) {
    const row = await getCachedDashboardUserTenant(session.user.email);
    bizName = row?.tenant_name?.trim() || "";
  }

  return {
    title: {
      template: bizName ? `%s - ${bizName} | Framebooks` : "%s | Framebooks",
      default: bizName ? `Dashboard - ${bizName} | Framebooks` : "Dashboard | Framebooks",
    },
  };
}

export default async function DashboardRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const headersList = await headers();
  const pathname = headersList.get("x-pathname") || headersList.get("next-url") || "";

  // The standalone admin login page is exempt from the dashboard layout auth check
  if (pathname.includes("/admin/login")) {
    return <>{children}</>;
  }

  // Base auth check: Admin vs User routes
  let userRow: any = null;
  if (pathname.startsWith("/admin")) {
    const admin = await getAdminUser();
    if (!admin) {
      redirect("/admin/login");
    }
  } else {
    const { session: userSession } = await auth();
    if (!userSession?.user) {
      redirect("/login");
    }

    // Gate non-allowlisted user workspaces before running tenant or page DB queries
    const maintenance = await getMaintenanceAccessStatus(userSession);
    if (maintenance.active && !maintenance.allowed) {
      return <MaintenanceScreen message={maintenance.message} />;
    }

    const email = userSession.user.email?.toLowerCase();
    userRow = email ? await getCachedDashboardUserTenant(email) : null;

    if (!userRow || !userRow.tenant_id || !userRow.active_tenant_id) {
      redirect("/onboarding");
    }

    if (userRow.payment_status === "pending_payment") {
      redirect("/onboarding");
    }

    // Cashiers are strictly restricted to /pos; block access to dashboard and ERP pages
    const userRole = userRow.role as string | null;
    const activeTenantId = Number(userRow.active_tenant_id);
    const isCashierOnly = await isCashierOnlyUser(userRole, activeTenantId);
    if (isCashierOnly) {
      redirect("/pos");
    }
  }

  // Resolve active workspace accent color for user dashboard (zero flash of unstyled theme)
  let accentCss = "";
  if (!pathname.startsWith("/admin") && userRow) {
    try {
      const resolvedColor = resolvePaletteId(userRow.accent_color) || DEFAULT_ACCENT_HEX;
      accentCss = generateTenantThemeCss(resolvedColor);
    } catch {
      accentCss = generateTenantThemeCss(DEFAULT_ACCENT_HEX);
    }
  }

  return (
    <>
      {accentCss ? (
        <style
          id="tenant-accent-theme-ssr"
          dangerouslySetInnerHTML={{ __html: accentCss }}
        />
      ) : null}
      {children}
    </>
  );
}
