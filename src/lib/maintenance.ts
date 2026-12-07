import { unstable_cache } from "next/cache";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { getAdminUser } from "@/app/(dashboard)/admin/_lib/auth";

export interface MaintenanceState {
  active: boolean;
  message: string;
  allowedTenants: string[];
}

export interface MaintenanceAccessStatus {
  active: boolean;
  message: string;
  allowed: boolean;
}

const DEFAULT_MAINTENANCE_MESSAGE =
  "We're performing scheduled maintenance. We'll be back shortly.";

declare global {
  // eslint-disable-next-line no-var
  var _maintenanceStateCache: (MaintenanceState & { updatedAt: number }) | undefined;
}

/**
 * Updates the in-memory maintenance cache so active maintenance remains visible
 * even if database tables are temporarily unavailable during DB maintenance.
 */
export function setCachedMaintenanceState(state: Partial<MaintenanceState>) {
  const prev = globalThis._maintenanceStateCache;
  const active = state.active !== undefined ? Boolean(state.active) : Boolean(prev?.active);
  const message =
    typeof state.message === "string" && state.message.trim()
      ? state.message
      : prev?.message || DEFAULT_MAINTENANCE_MESSAGE;
  const allowedTenants = Array.isArray(state.allowedTenants)
    ? state.allowedTenants.map(String)
    : prev?.allowedTenants || [];

  globalThis._maintenanceStateCache = {
    active,
    message,
    allowedTenants,
    updatedAt: Date.now(),
  };
}

const fetchMaintenanceStateCached = unstable_cache(
  async (): Promise<MaintenanceState> => {
    const rows = await sql`
      SELECT key, value FROM platform_settings
      WHERE key IN ('maintenance_mode', 'maintenance_message', 'maintenance_allowed_tenants')
    `;

    const map: Record<string, any> = {};
    rows.forEach((r) => {
      map[r.key] = r.value;
    });

    const active = Boolean(map.maintenance_mode);
    const message =
      typeof map.maintenance_message === "string" && map.maintenance_message.trim()
        ? map.maintenance_message
        : DEFAULT_MAINTENANCE_MESSAGE;
    const allowedTenants: string[] = Array.isArray(map.maintenance_allowed_tenants)
      ? map.maintenance_allowed_tenants.map(String)
      : [];

    return { active, message, allowedTenants };
  },
  ["maintenance-state"],
  { tags: ["maintenance-state"], revalidate: 60 }
);

/**
 * Reads global maintenance state from platform_settings (cached 60s + tagged), falling back to the
 * last known active state if the database is temporarily unreachable during maintenance.
 */
export async function getMaintenanceState(): Promise<MaintenanceState> {
  try {
    const state = await fetchMaintenanceStateCached();
    setCachedMaintenanceState(state);
    return state;
  } catch {
    const cached = globalThis._maintenanceStateCache;
    if (cached?.active) {
      return {
        active: true,
        message: cached.message,
        allowedTenants: cached.allowedTenants,
      };
    }
    return {
      active: false,
      message: "",
      allowedTenants: [],
    };
  }
}

/**
 * Determines whether maintenance mode is active and whether the current request
 * is allowed to bypass it (platform admins or allowlisted workspaces).
 */
export async function getMaintenanceAccessStatus(
  existingSession?: any
): Promise<MaintenanceAccessStatus> {
  const state = await getMaintenanceState();
  if (!state.active) {
    return { active: false, message: "", allowed: true };
  }

  // Platform admins always bypass maintenance mode
  try {
    const admin = await getAdminUser();
    if (admin) {
      return { active: true, message: state.message, allowed: true };
    }
  } catch {}

  try {
    const session = existingSession ?? (await auth()).session;
    if (!session?.user?.email) {
      return { active: true, message: state.message, allowed: false };
    }

    let tenantId = String((session.user as any)?.tenantId || "");
    if (!tenantId) {
      try {
        const email = session.user.email.toLowerCase();
        const userRow = await sql`
          SELECT tenant_id FROM users
          WHERE LOWER(email) = ${email}
          LIMIT 1
        `;
        tenantId = String(userRow[0]?.tenant_id || "");
      } catch {
        // Keep session tenantId fallback if users table is mid-maintenance
      }
    }

    const allowed = Boolean(tenantId && state.allowedTenants.includes(tenantId));
    return { active: true, message: state.message, allowed };
  } catch {
    return { active: true, message: state.message, allowed: false };
  }
}
