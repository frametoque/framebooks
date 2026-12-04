// src/app/(dashboard)/admin/settings/SettingsClient.tsx
"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Loader2,
  AlertTriangle,
  Search,
  X,
  Building2,
  ChevronDown,
  Plus,
  Pencil,
  Trash2,
  Check,
} from "lucide-react";
import {
  savePlatformSettings,
  getTenantsForAllowlist,
  addAdminAllowedEmail,
  updateAdminAllowedEmail,
  removeAdminAllowedEmail,
} from "./actions";
import type { AdminAllowedEmailRecord } from "@/app/(dashboard)/admin/_lib/allowed-emails-validation";
import { ConfirmModal } from "@/app/(dashboard)/admin/_components/ConfirmModal";

type Tenant = { id: string; name: string; plan: string; ownerEmail: string };

const ADMIN_ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  support: "Support",
};

export function SettingsClient({
  initialSettings,
  initialAllowedEmails = [],
  currentAdminEmail = "",
}: {
  initialSettings: Record<string, any>;
  initialAllowedEmails?: AdminAllowedEmailRecord[];
  currentAdminEmail?: string;
}) {
  const router = useRouter();
  const [settings, setSettings] = useState(initialSettings);
  const [submitting, setSubmitting] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Workspace allowlist state
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [tenantsLoading, setTenantsLoading] = useState(false);
  const [allowlistSearch, setAllowlistSearch] = useState("");
  const [allowlistOpen, setAllowlistOpen] = useState(false);
  const allowlistRef = useRef<HTMLDivElement>(null);

  // Approved admin emails state
  const [allowedEmails, setAllowedEmails] = useState<AdminAllowedEmailRecord[]>(initialAllowedEmails);
  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [newAdminRole, setNewAdminRole] = useState("super_admin");
  const [newAdminNote, setNewAdminNote] = useState("");
  const [addingEmail, setAddingEmail] = useState(false);
  const [emailStatusMsg, setEmailStatusMsg] = useState("");
  const [emailErrorMsg, setEmailErrorMsg] = useState("");

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editEmailValue, setEditEmailValue] = useState("");
  const [editRoleValue, setEditRoleValue] = useState("super_admin");
  const [editNoteValue, setEditNoteValue] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<AdminAllowedEmailRecord | null>(null);

  const normalizedCurrentAdminEmail = currentAdminEmail.trim().toLowerCase();

  const showEmailSuccess = (msg: string) => {
    setEmailErrorMsg("");
    setEmailStatusMsg(msg);
    setTimeout(() => setEmailStatusMsg(""), 3000);
  };

  const handleAddAllowedEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminEmail.trim()) return;
    setAddingEmail(true);
    setEmailErrorMsg("");
    try {
      const updated = await addAdminAllowedEmail({
        email: newAdminEmail,
        role: newAdminRole,
        note: newAdminNote,
      });
      setAllowedEmails(updated);
      setNewAdminEmail("");
      setNewAdminRole("super_admin");
      setNewAdminNote("");
      showEmailSuccess("Approved admin email added");
      router.refresh();
    } catch (err: any) {
      setEmailErrorMsg(err?.message || "Failed to add approved email.");
    } finally {
      setAddingEmail(false);
    }
  };

  const startEditAllowedEmail = (item: AdminAllowedEmailRecord) => {
    setEmailErrorMsg("");
    setEditingId(item.id);
    setEditEmailValue(item.email);
    setEditRoleValue(item.role || "super_admin");
    setEditNoteValue(item.note || "");
  };

  const cancelEditAllowedEmail = () => {
    setEditingId(null);
    setEditEmailValue("");
    setEditRoleValue("super_admin");
    setEditNoteValue("");
  };

  const handleSaveEditAllowedEmail = async (id: number) => {
    if (!editEmailValue.trim()) return;
    setSavingEdit(true);
    setEmailErrorMsg("");
    try {
      const updated = await updateAdminAllowedEmail({
        id,
        email: editEmailValue,
        role: editRoleValue,
        note: editNoteValue,
      });
      setAllowedEmails(updated);
      cancelEditAllowedEmail();
      showEmailSuccess("Approved admin email updated");
      router.refresh();
    } catch (err: any) {
      setEmailErrorMsg(err?.message || "Failed to update approved email.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmRemoveAllowedEmail = async () => {
    if (!removeTarget) return;
    setEmailErrorMsg("");
    try {
      const updated = await removeAdminAllowedEmail(removeTarget.id);
      setAllowedEmails(updated);
      showEmailSuccess(`Removed ${removeTarget.email}`);
      router.refresh();
    } catch (err: any) {
      setEmailErrorMsg(err?.message || "Failed to remove approved email.");
    }
  };

  const allowedTenants: string[] = Array.isArray(settings.maintenance_allowed_tenants)
    ? settings.maintenance_allowed_tenants
    : [];

  // Load tenants when maintenance mode section is expanded
  useEffect(() => {
    if (settings.maintenance_mode && tenants.length === 0 && !tenantsLoading) {
      setTenantsLoading(true);
      getTenantsForAllowlist()
        .then(setTenants)
        .finally(() => setTenantsLoading(false));
    }
  }, [settings.maintenance_mode]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (allowlistRef.current && !allowlistRef.current.contains(e.target as Node)) {
        setAllowlistOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const toggleAllowedTenant = (id: string) => {
    const next = allowedTenants.includes(id)
      ? allowedTenants.filter((t) => t !== id)
      : [...allowedTenants, id];
    setSettings({ ...settings, maintenance_allowed_tenants: next });
  };

  const removeAllowedTenant = (id: string) => {
    setSettings({
      ...settings,
      maintenance_allowed_tenants: allowedTenants.filter((t) => t !== id),
    });
  };

  const filteredTenants = tenants.filter(
    (t) =>
      !allowedTenants.includes(t.id) &&
      (t.name.toLowerCase().includes(allowlistSearch.toLowerCase()) ||
        t.ownerEmail.toLowerCase().includes(allowlistSearch.toLowerCase()))
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSavedSuccess(false);
    setErrorMsg("");
    try {
      await savePlatformSettings(settings);
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
      router.refresh();
    } catch {
      setErrorMsg("Couldn't save. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <form onSubmit={handleSubmit} className="space-y-6">
      {savedSuccess && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-sm font-semibold flex items-center gap-2 animate-in fade-in duration-200">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <span>Settings saved</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-400 text-sm font-semibold">
          {errorMsg}
        </div>
      )}

      {/* Billing */}
      <div className="bg-card border border-border rounded-3xl p-6 sm:p-7 shadow-xs space-y-5">
        <h3 className="text-base font-bold text-foreground">Billing</h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
              Grace period (days)
            </label>
            <input
              type="number"
              min={0}
              value={settings.grace_period_days || 7}
              onChange={(e) => setSettings({ ...settings, grace_period_days: Number(e.target.value) })}
              className="w-full px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm font-medium text-foreground outline-none focus:border-brand-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
              Default currency
            </label>
            <input
              type="text"
              value={settings.default_currency || "LKR"}
              onChange={(e) => setSettings({ ...settings, default_currency: e.target.value })}
              className="w-full px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm font-medium text-foreground outline-none font-mono focus:border-brand-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
            Support email
          </label>
          <input
            type="email"
            value={settings.support_email || "support@frametoque.com"}
            onChange={(e) => setSettings({ ...settings, support_email: e.target.value })}
            className="w-full px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm text-foreground outline-none focus:border-brand-500"
          />
        </div>
      </div>

      {/* Access & Maintenance */}
      <div className="bg-card border border-border rounded-3xl p-6 sm:p-7 shadow-xs space-y-5">
        <h3 className="text-base font-bold text-foreground">Access</h3>

        <div className="space-y-4">
          {/* New Signups */}
          <div className="flex items-center justify-between p-4 rounded-2xl bg-muted/40 border border-border">
            <div>
              <div className="text-sm font-semibold text-foreground">New signups</div>
              <p className="text-xs text-muted-foreground mt-0.5">Allow public registration</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.signups_enabled !== false}
              onClick={() => setSettings({ ...settings, signups_enabled: !settings.signups_enabled })}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${
                settings.signups_enabled !== false ? "bg-brand-500" : "bg-muted"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-lg ring-0 transition-transform duration-200 ${
                  settings.signups_enabled !== false ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {/* Maintenance Mode */}
          <div
            className={`rounded-2xl border transition-colors duration-300 ${
              settings.maintenance_mode
                ? "bg-amber-500/5 border-amber-500/30"
                : "bg-muted/40 border-border"
            }`}
          >
            {/* Header row */}
            <div className="flex items-center justify-between p-4">
              <div className="flex items-center gap-3">
                {settings.maintenance_mode && (
                  <div className="w-8 h-8 rounded-xl bg-amber-500/15 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                  </div>
                )}
                <div>
                  <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                    Maintenance mode
                    {settings.maintenance_mode && (
                      <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-600 dark:text-amber-400 rounded-full animate-pulse">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {settings.maintenance_mode
                      ? "All non-allowed workspaces see a maintenance notice"
                      : "Pause customer access for planned maintenance"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!settings.maintenance_mode}
                onClick={() => setSettings({ ...settings, maintenance_mode: !settings.maintenance_mode })}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${
                  settings.maintenance_mode ? "bg-amber-500" : "bg-muted"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-lg ring-0 transition-transform duration-200 ${
                    settings.maintenance_mode ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            {/* Expanded panel when maintenance is ON */}
            {settings.maintenance_mode && (
              <div className="px-4 pb-5 space-y-5 border-t border-amber-500/15 pt-4">
                {/* Message editor */}
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                    Maintenance notice message
                  </label>
                  <textarea
                    rows={2}
                    value={settings.maintenance_message || "We're performing scheduled maintenance. We'll be back shortly."}
                    onChange={(e) => setSettings({ ...settings, maintenance_message: e.target.value })}
                    placeholder="Message shown to users during maintenance..."
                    className="w-full px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm text-foreground outline-none focus:border-amber-500 resize-none"
                  />
                </div>

                {/* Allowed workspaces */}
                <div>
                  <label className="block text-xs font-semibold text-muted-foreground mb-1.5">
                    Allowed workspaces
                    <span className="ml-1.5 text-muted-foreground/60 font-normal">(bypass maintenance)</span>
                  </label>

                  {/* Selected chips */}
                  {allowedTenants.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {allowedTenants.map((tid) => {
                        const t = tenants.find((x) => x.id === tid);
                        return (
                          <span
                            key={tid}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/25 text-xs font-medium text-amber-700 dark:text-amber-300"
                          >
                            <Building2 className="w-3 h-3 shrink-0" />
                            {t?.name || tid}
                            <button
                              type="button"
                              onClick={() => removeAllowedTenant(tid)}
                              className="ml-0.5 text-amber-500 hover:text-amber-700 transition-colors"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* Dropdown picker */}
                  <div className="relative" ref={allowlistRef}>
                    <button
                      type="button"
                      onClick={() => {
                        setAllowlistOpen((o) => !o);
                        if (tenants.length === 0 && !tenantsLoading) {
                          setTenantsLoading(true);
                          getTenantsForAllowlist()
                            .then(setTenants)
                            .finally(() => setTenantsLoading(false));
                        }
                      }}
                      className="w-full flex items-center justify-between px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm text-muted-foreground outline-none hover:border-amber-500 focus:border-amber-500 transition-colors"
                    >
                      <span>
                        {tenantsLoading
                          ? "Loading workspaces..."
                          : `Add workspaces to allowlist…`}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${allowlistOpen ? "rotate-180" : ""}`}
                      />
                    </button>

                    {allowlistOpen && (
                      <div className="absolute z-50 top-full mt-1.5 left-0 right-0 bg-card border border-border rounded-2xl shadow-xl overflow-hidden">
                        <div className="p-2 border-b border-border">
                          <div className="flex items-center gap-2 px-2 py-1.5 bg-muted/40 rounded-xl">
                            <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                            <input
                              autoFocus
                              type="text"
                              value={allowlistSearch}
                              onChange={(e) => setAllowlistSearch(e.target.value)}
                              placeholder="Search workspaces…"
                              className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                            />
                          </div>
                        </div>
                        <div className="max-h-56 overflow-y-auto py-1">
                          {tenantsLoading ? (
                            <div className="flex items-center justify-center py-6 gap-2 text-xs text-muted-foreground">
                              <Loader2 className="w-4 h-4 animate-spin" />
                              Loading…
                            </div>
                          ) : filteredTenants.length === 0 ? (
                            <div className="py-6 text-center text-xs text-muted-foreground">
                              {allowlistSearch ? "No results" : "All workspaces already added"}
                            </div>
                          ) : (
                            filteredTenants.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => {
                                  toggleAllowedTenant(t.id);
                                  setAllowlistSearch("");
                                }}
                                className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-muted/60 transition-colors text-left"
                              >
                                <div className="w-7 h-7 rounded-lg bg-brand-500/10 flex items-center justify-center shrink-0">
                                  <Building2 className="w-3.5 h-3.5 text-brand-500" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-medium text-foreground truncate">{t.name}</p>
                                  <p className="text-xs text-muted-foreground truncate">{t.ownerEmail}</p>
                                </div>
                                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground font-mono shrink-0">
                                  {t.plan}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <p className="mt-2 text-xs text-muted-foreground">
                    Workspaces in this list will see the normal dashboard while maintenance is active. Admins always bypass.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex justify-end pt-2">
        <button
          type="submit"
          disabled={submitting}
          className="flex items-center gap-2 px-6 py-2.5 bg-brand-500 hover:bg-brand-400 text-brand-950 font-bold rounded-full text-sm transition-colors shadow-xs cursor-pointer disabled:opacity-50"
        >
          {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{submitting ? "Saving..." : "Save settings"}</span>
        </button>
      </div>
      </form>

      {/* Approved Admin Emails for Google Login */}
      <div className="bg-card border border-border rounded-3xl p-6 sm:p-7 shadow-xs space-y-5">
        <div className="flex items-center justify-between gap-4">
          <h3 className="text-base font-bold text-foreground">
            Approved Admin Emails (Google Login)
          </h3>
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-muted text-muted-foreground border border-border shrink-0">
            {allowedEmails.length} {allowedEmails.length === 1 ? "email" : "emails"}
          </span>
        </div>

        {emailStatusMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-xs sm:text-sm font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{emailStatusMsg}</span>
          </div>
        )}

        {emailErrorMsg && (
          <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-400 text-xs sm:text-sm font-semibold">
            {emailErrorMsg}
          </div>
        )}

        {/* Approved Emails List */}
        <div className="space-y-2.5">
          {allowedEmails.map((item) => {
            const isEditing = editingId === item.id;
            const isSelf = item.email === normalizedCurrentAdminEmail;
            const isOnlyOne = allowedEmails.length <= 1;

            if (isEditing) {
              return (
                <div
                  key={item.id}
                  className="p-4 rounded-2xl bg-muted/40 border border-brand-500/40 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Google Email *
                      </label>
                      <input
                        type="email"
                        required
                        value={editEmailValue}
                        onChange={(e) => setEditEmailValue(e.target.value)}
                        className="w-full px-3 py-2 bg-background border border-border rounded-xl text-xs sm:text-sm text-foreground outline-none focus:border-brand-500"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Role
                      </label>
                      <select
                        value={editRoleValue}
                        onChange={(e) => setEditRoleValue(e.target.value)}
                        disabled={isSelf}
                        title={isSelf ? "Cannot change role of your active session" : undefined}
                        className="w-full px-3 py-2 bg-background border border-border rounded-xl text-xs sm:text-sm font-medium text-foreground outline-none focus:border-brand-500 disabled:opacity-60 cursor-pointer"
                      >
                        <option value="super_admin">Super Admin</option>
                        <option value="admin">Admin</option>
                        <option value="support">Support</option>
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                        Note
                      </label>
                      <input
                        type="text"
                        value={editNoteValue}
                        onChange={(e) => setEditNoteValue(e.target.value)}
                        placeholder="Optional label"
                        className="w-full px-3 py-2 bg-background border border-border rounded-xl text-xs sm:text-sm text-foreground outline-none focus:border-brand-500"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={cancelEditAllowedEmail}
                      disabled={savingEdit}
                      className="px-3.5 py-1.5 rounded-full text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveEditAllowedEmail(item.id)}
                      disabled={savingEdit || !editEmailValue.trim()}
                      className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-brand-500 hover:bg-brand-400 text-brand-950 font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {savingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 sm:px-4 rounded-2xl bg-muted/30 border border-border"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-foreground truncate">
                      {item.email}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-background border border-border text-muted-foreground">
                      {ADMIN_ROLE_LABELS[item.role] || item.role}
                    </span>
                    {isSelf && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                        You
                      </span>
                    )}
                  </div>
                  {item.note && (
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      {item.note}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 justify-end">
                  <button
                    type="button"
                    onClick={() => startEditAllowedEmail(item)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-background hover:bg-muted border border-border text-foreground transition-colors cursor-pointer"
                    title="Edit approved email"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoveTarget(item)}
                    disabled={isSelf || isOnlyOne}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-background hover:bg-rose-500/10 border border-border hover:border-rose-500/30 text-rose-600 dark:text-rose-400 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    title={
                      isSelf
                        ? "Cannot remove your active sign-in email"
                        : isOnlyOne
                        ? "At least one approved email is required"
                        : "Remove approved email"
                    }
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Add New Approved Email */}
        <form onSubmit={handleAddAllowedEmail} className="pt-4 border-t border-border space-y-3">
          <div className="text-xs font-semibold text-muted-foreground">
            Add approved Google account
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5">
              <input
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="name@gmail.com"
                className="w-full px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm text-foreground outline-none focus:border-brand-500"
              />
            </div>
            <div className="sm:col-span-3">
              <select
                value={newAdminRole}
                onChange={(e) => setNewAdminRole(e.target.value)}
                className="w-full px-3 py-2.5 bg-background border border-border rounded-xl text-sm font-medium text-foreground outline-none focus:border-brand-500 cursor-pointer"
              >
                <option value="super_admin">Super Admin</option>
                <option value="admin">Admin</option>
                <option value="support">Support</option>
              </select>
            </div>
            <div className="sm:col-span-4">
              <input
                type="text"
                value={newAdminNote}
                onChange={(e) => setNewAdminNote(e.target.value)}
                placeholder="Note (optional)"
                className="w-full px-3.5 py-2.5 bg-background border border-border rounded-xl text-sm text-foreground outline-none focus:border-brand-500"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={addingEmail || !newAdminEmail.trim()}
              className="flex items-center gap-1.5 px-5 py-2 bg-brand-500 hover:bg-brand-400 text-brand-950 font-bold rounded-full text-xs sm:text-sm transition-colors shadow-xs cursor-pointer disabled:opacity-50"
            >
              {addingEmail ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>{addingEmail ? "Adding..." : "Add approved email"}</span>
            </button>
          </div>
        </form>
      </div>

      {removeTarget && (
        <ConfirmModal
          isOpen={true}
          onClose={() => setRemoveTarget(null)}
          onConfirm={handleConfirmRemoveAllowedEmail}
          title="Remove Approved Admin Email?"
          description={`"${removeTarget.email}" will immediately lose Google sign-in access to the Framebooks Admin Portal.`}
          confirmText="Remove Email"
          isDestructive={true}
        />
      )}
    </div>
  );
}
