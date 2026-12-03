export const SETTINGS_SLUG_TO_TAB: Record<string, string> = {
  "security": "profile",
  "profile": "profile",
  "business": "business",
  "appearance": "appearance",
  "theme": "appearance",
  "notifications": "notifications",
  "reminders": "notifications",
  "invoice-layout": "invoice-layout",
  "invoice_layout": "invoice-layout",
  "billing": "billing",
  "team": "team",
  "roles": "team",
  "audit-logs": "audit_logs",
  "audit_logs": "audit_logs",
  "export": "export",
  "danger": "danger",
  "preferences": "prefs",
  "prefs": "prefs",
  "integrations": "integrations",
  "woocommerce": "integrations",
};

export const SETTINGS_TAB_TO_SLUG: Record<string, string> = {
  "profile": "security",
  "business": "business",
  "appearance": "appearance",
  "notifications": "notifications",
  "invoice-layout": "invoice-layout",
  "billing": "billing",
  "team": "team",
  "audit_logs": "audit-logs",
  "export": "export",
  "danger": "danger",
  "prefs": "preferences",
  "integrations": "integrations",
};

export const SETTINGS_TAB_TITLES: Record<string, string> = {
  profile: "Security",
  business: "Business Profile",
  appearance: "Appearance",
  notifications: "Notifications",
  "invoice-layout": "Invoice Layouts",
  billing: "Billing & Plans",
  team: "Team & Permissions",
  audit_logs: "Audit Logs",
  export: "Data Export",
  danger: "Danger Zone",
  prefs: "Admin Preferences",
  integrations: "3rd Party Integrations",
};

/**
 * Validates whether a workspace user role is authorized to access a given settings section or tab.
 */
export function isSettingsSectionAllowed(
  sectionOrTab: string | null | undefined,
  role: string | null | undefined,
  options?: { hasPosAddon?: boolean }
): boolean {
  if (!sectionOrTab) return true; // Settings hub is accessible
  if (!role) return false;

  const r = role.toLowerCase().trim();
  const raw = sectionOrTab.toLowerCase().trim();
  const tab = SETTINGS_SLUG_TO_TAB[raw] || raw;

  // 3rd Party Integrations is only available when POS is activated
  if ((tab === "integrations" || tab === "woocommerce") && options?.hasPosAddon === false) {
    return false;
  }

  // Workspace Owner has full access to all sections
  if (r === "owner") return true;

  // Cashiers have NO access to any settings sections; restricted to /pos
  if (r === "cashier" || r.includes("cashier")) return false;

  // Super Admin has full access to all sections except export and integrations (which are owner-only)
  if (r === "super admin") {
    return tab !== "export" && tab !== "integrations" && tab !== "woocommerce";
  }

  // 3rd Party Integrations: Owner only
  if (tab === "integrations" || tab === "woocommerce") {
    return false;
  }

  // Profile, Theme, Invoice Layouts & Notifications are accessible to all workspace members
  if (tab === "profile" || tab === "appearance" || tab === "invoice-layout" || tab === "notifications") {
    return true;
  }

  // Business Profile: Admin (not Viewer, not Editor)
  if (tab === "business") {
    return r !== "viewer" && r !== "editor";
  }

  // Admin Preferences: Admin
  if (tab === "prefs") {
    return r === "admin";
  }

  // Billing, Team, Roles, Audit Logs, Export, Danger are forbidden for regular Admin, Editor, Viewer
  return false;
}

