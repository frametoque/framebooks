// src/app/(dashboard)/admin/settings/actions.ts
"use server";

import sql from "@/lib/db";
import { requireAdmin, logAdminAction } from "@/app/(dashboard)/admin/_lib/auth";
import { setCachedMaintenanceState } from "@/lib/maintenance";
import { revalidatePath, revalidateTag } from "next/cache";
import {
  ensureAdminAllowedEmailsTable,
  listApprovedAdminEmails,
} from "@/app/(dashboard)/admin/_lib/allowed-emails";
import {
  isValidAdminEmail,
  normalizeAdminEmail,
  normalizeAllowedAdminRole,
} from "@/app/(dashboard)/admin/_lib/allowed-emails-validation";
import { createAdminToken, setAdminSessionCookie } from "@/app/(dashboard)/admin/_lib/session";

export async function getPlatformSettings() {
  await requireAdmin("manage_settings");

  const rows = await sql`SELECT key, value FROM platform_settings`;
  const settings: Record<string, any> = {
    grace_period_days: 7,
    default_currency: "LKR",
    support_email: "support@frametoque.com",
    maintenance_mode: false,
    maintenance_message: "We're performing scheduled maintenance. We'll be back shortly.",
    maintenance_allowed_tenants: [],
    signups_enabled: true,
  };

  rows.forEach((r) => {
    settings[r.key] = r.value;
  });

  return settings;
}

export async function savePlatformSettings(newSettings: Record<string, any>) {
  const actor = await requireAdmin("manage_settings");

  const before = await getPlatformSettings();

  for (const [key, val] of Object.entries(newSettings)) {
    await sql`
      INSERT INTO platform_settings (key, value, updated_at, updated_by)
      VALUES (${key}, ${sql.json(val)}, NOW(), ${actor.email})
      ON CONFLICT (key) DO UPDATE SET
        value = ${sql.json(val)},
        updated_at = NOW(),
        updated_by = ${actor.email}
    `;
  }

  await logAdminAction({
    actor,
    action: "UPDATE_PLATFORM_SETTINGS",
    targetType: "settings",
    targetId: "global",
    before,
    after: newSettings,
  });

  setCachedMaintenanceState({
    active: Boolean(newSettings.maintenance_mode),
    message:
      typeof newSettings.maintenance_message === "string"
        ? newSettings.maintenance_message
        : undefined,
    allowedTenants: Array.isArray(newSettings.maintenance_allowed_tenants)
      ? newSettings.maintenance_allowed_tenants
      : undefined,
  });

  revalidateTag("maintenance-state", { expire: 0 });
  revalidatePath("/admin/settings");
  return { success: true };
}

/** Fetch all tenants for the allowlist picker in SettingsClient */
export async function getTenantsForAllowlist() {
  await requireAdmin("manage_settings");
  const rows = await sql`
    SELECT id, name, plan, owner_email
    FROM tenants
    ORDER BY name ASC
  `;
  return rows.map((r) => ({
    id: String(r.id),
    name: r.name || "Unnamed Workspace",
    plan: r.plan || "Free",
    ownerEmail: r.owner_email || "",
  }));
}

export async function getAdminAllowedEmails() {
  await requireAdmin("manage_settings");
  return listApprovedAdminEmails();
}

export async function addAdminAllowedEmail({
  email,
  role = "super_admin",
  note = "",
}: {
  email: string;
  role?: string;
  note?: string;
}) {
  const actor = await requireAdmin("manage_settings");
  await ensureAdminAllowedEmailsTable();

  const cleanEmail = normalizeAdminEmail(email || "");
  if (!isValidAdminEmail(cleanEmail)) {
    throw new Error("Please enter a valid email address.");
  }

  const normalizedRole = normalizeAllowedAdminRole(role);
  const cleanNote = note?.trim() || null;

  const existing = await sql`
    SELECT id FROM admin_allowed_emails WHERE LOWER(email) = ${cleanEmail} LIMIT 1
  `;
  if (existing.length > 0) {
    throw new Error("This email is already approved for admin Google login.");
  }

  const inserted = await sql`
    INSERT INTO admin_allowed_emails (email, role, note, added_by)
    VALUES (${cleanEmail}, ${normalizedRole}, ${cleanNote}, ${actor.email})
    RETURNING id
  `;

  await logAdminAction({
    actor,
    action: "ADD_ADMIN_ALLOWED_EMAIL",
    targetType: "admin_allowed_email",
    targetId: inserted[0]?.id,
    after: { email: cleanEmail, role: normalizedRole, note: cleanNote },
  });

  revalidatePath("/admin/settings");
  return listApprovedAdminEmails();
}

export async function updateAdminAllowedEmail({
  id,
  email,
  role = "super_admin",
  note = "",
}: {
  id: number;
  email: string;
  role?: string;
  note?: string;
}) {
  const actor = await requireAdmin("manage_settings");
  await ensureAdminAllowedEmailsTable();

  const cleanEmail = normalizeAdminEmail(email || "");
  if (!isValidAdminEmail(cleanEmail)) {
    throw new Error("Please enter a valid email address.");
  }

  const normalizedRole = normalizeAllowedAdminRole(role);
  const cleanNote = note?.trim() || null;

  const existingRows = await sql`
    SELECT id, email, role, note
    FROM admin_allowed_emails
    WHERE id = ${id}
    LIMIT 1
  `;
  if (existingRows.length === 0) {
    throw new Error("Approved email entry not found.");
  }
  const existing = existingRows[0];
  const prevEmail = normalizeAdminEmail(String(existing.email));

  if (prevEmail === normalizeAdminEmail(actor.email) && normalizedRole !== "super_admin") {
    throw new Error("You cannot remove Super Admin access from your own active account.");
  }

  const duplicate = await sql`
    SELECT id FROM admin_allowed_emails
    WHERE LOWER(email) = ${cleanEmail} AND id != ${id}
    LIMIT 1
  `;
  if (duplicate.length > 0) {
    throw new Error("Another approved entry already uses this email.");
  }

  await sql`
    UPDATE admin_allowed_emails
    SET email = ${cleanEmail},
        role = ${normalizedRole},
        note = ${cleanNote},
        updated_at = NOW()
    WHERE id = ${id}
  `;

  // Keep existing platform_admins record in sync if present
  const adminRows = await sql`
    SELECT id, email FROM platform_admins WHERE LOWER(email) = ${prevEmail} LIMIT 1
  `;
  if (adminRows.length > 0) {
    const adminRow = adminRows[0];
    if (cleanEmail !== prevEmail) {
      const targetCollision = await sql`
        SELECT id FROM platform_admins WHERE LOWER(email) = ${cleanEmail} AND id != ${adminRow.id} LIMIT 1
      `;
      if (targetCollision.length === 0) {
        await sql`
          UPDATE platform_admins
          SET email = ${cleanEmail}, system_role = ${normalizedRole}
          WHERE id = ${adminRow.id}
        `;
      }
    } else {
      await sql`
        UPDATE platform_admins
        SET system_role = ${normalizedRole}
        WHERE id = ${adminRow.id}
      `;
    }

    if (prevEmail === normalizeAdminEmail(actor.email) && cleanEmail !== prevEmail) {
      const refreshedToken = createAdminToken({
        id: Number(adminRow.id),
        email: cleanEmail,
        systemRole: normalizedRole,
      });
      await setAdminSessionCookie(refreshedToken);
    }
  }

  await logAdminAction({
    actor,
    action: "UPDATE_ADMIN_ALLOWED_EMAIL",
    targetType: "admin_allowed_email",
    targetId: id,
    before: { email: prevEmail, role: existing.role, note: existing.note },
    after: { email: cleanEmail, role: normalizedRole, note: cleanNote },
  });

  revalidatePath("/admin/settings");
  return listApprovedAdminEmails();
}

export async function removeAdminAllowedEmail(id: number) {
  const actor = await requireAdmin("manage_settings");
  await ensureAdminAllowedEmailsTable();

  const existingRows = await sql`
    SELECT id, email, role, note
    FROM admin_allowed_emails
    WHERE id = ${id}
    LIMIT 1
  `;
  if (existingRows.length === 0) {
    throw new Error("Approved email entry not found.");
  }
  const existing = existingRows[0];
  const targetEmail = normalizeAdminEmail(String(existing.email));

  if (targetEmail === normalizeAdminEmail(actor.email)) {
    throw new Error("You cannot remove the email you are currently signed in with.");
  }

  const countRows = await sql<{ count: number }[]>`
    SELECT COUNT(*)::int AS count FROM admin_allowed_emails
  `;
  if ((countRows[0]?.count ?? 0) <= 1) {
    throw new Error("At least one approved admin email must remain.");
  }

  await sql`DELETE FROM admin_allowed_emails WHERE id = ${id}`;

  await logAdminAction({
    actor,
    action: "REMOVE_ADMIN_ALLOWED_EMAIL",
    targetType: "admin_allowed_email",
    targetId: id,
    before: { email: targetEmail, role: existing.role, note: existing.note },
    after: null,
  });

  revalidatePath("/admin/settings");
  return listApprovedAdminEmails();
}
