import sql from "@/lib/db";
import {
  AdminAllowedEmailRecord,
  DEFAULT_ADMIN_EMAIL,
  isValidAdminEmail,
  normalizeAdminEmail,
  normalizeAllowedAdminRole,
} from "./allowed-emails-validation";

export {
  DEFAULT_ADMIN_EMAIL,
  isValidAdminEmail,
  normalizeAdminEmail,
  normalizeAllowedAdminRole,
};
export type { AdminAllowedEmailRecord };

let initPromise: Promise<void> | null = null;

/**
 * Ensures the `admin_allowed_emails` table exists and seeds the initial
 * approved admin email when the table is empty.
 */
export async function ensureAdminAllowedEmailsTable(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS admin_allowed_emails (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL DEFAULT 'super_admin',
          note TEXT,
          added_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      const countRows = await sql<{ count: number }[]>`
        SELECT COUNT(*)::int AS count FROM admin_allowed_emails
      `;
      if ((countRows[0]?.count ?? 0) === 0) {
        await sql`
          INSERT INTO admin_allowed_emails (email, role, note, added_by)
          VALUES (${DEFAULT_ADMIN_EMAIL}, 'super_admin', 'Primary admin', 'system')
          ON CONFLICT (email) DO NOTHING
        `;
      }
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }

  return initPromise;
}

export async function getApprovedAdminEmail(email: string) {
  const cleanEmail = normalizeAdminEmail(email);
  if (!cleanEmail) return null;

  await ensureAdminAllowedEmailsTable();

  const rows = await sql`
    SELECT id, email, role, note
    FROM admin_allowed_emails
    WHERE LOWER(email) = ${cleanEmail}
    LIMIT 1
  `;

  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    id: Number(row.id),
    email: normalizeAdminEmail(String(row.email)),
    role: normalizeAllowedAdminRole(row.role),
    note: row.note ?? null,
  };
}

export async function listApprovedAdminEmails(): Promise<AdminAllowedEmailRecord[]> {
  await ensureAdminAllowedEmailsTable();

  const rows = await sql`
    SELECT id, email, role, note, added_by, created_at, updated_at
    FROM admin_allowed_emails
    ORDER BY created_at ASC, id ASC
  `;

  return rows.map((row: any) => ({
    id: Number(row.id),
    email: normalizeAdminEmail(String(row.email)),
    role: normalizeAllowedAdminRole(row.role),
    note: row.note ?? null,
    added_by: row.added_by ?? null,
    created_at: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  }));
}
