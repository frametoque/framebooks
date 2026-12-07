"use client";

export interface DashboardBootstrapPayload {
  tenantInfo: any;
  exceededLimits: string[];
  maintenance: { active: boolean; message: string; allowed: boolean };
  hasPasskeys: boolean;
  pendingInvitesCount: number;
  announcements: any[];
  notifications: any[];
}

let cachedBootstrap: DashboardBootstrapPayload | null = null;
let cachedAt = 0;
let inFlight: Promise<DashboardBootstrapPayload | null> | null = null;
const BOOTSTRAP_TTL_MS = 60_000;

/**
 * Fetches the consolidated dashboard shell bootstrap payload once per mount window,
 * deduplicating concurrent requests from Layout, AppLockProvider, AnnouncementBanner,
 * NotificationBell, and BusinessSwitcher into a single HTTP request.
 */
export async function getDashboardBootstrap(force = false): Promise<DashboardBootstrapPayload | null> {
  const now = Date.now();
  if (!force && cachedBootstrap && now - cachedAt < BOOTSTRAP_TTL_MS) {
    return cachedBootstrap;
  }

  if (inFlight) {
    return inFlight;
  }

  inFlight = fetch("/api/user/bootstrap", { credentials: "same-origin" })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as DashboardBootstrapPayload;
      cachedBootstrap = data;
      cachedAt = Date.now();
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

export function getCachedBootstrapTenantInfo(): any | null {
  if (cachedBootstrap && Date.now() - cachedAt < BOOTSTRAP_TTL_MS) {
    return cachedBootstrap.tenantInfo || null;
  }
  return null;
}

export function invalidateDashboardBootstrap(): void {
  cachedBootstrap = null;
  cachedAt = 0;
}
