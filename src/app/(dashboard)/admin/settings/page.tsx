import React from "react";
import { Metadata } from "next";
import { SettingsClient } from "./SettingsClient";
import { getAdminAllowedEmails, getPlatformSettings } from "./actions";
import { requireAdmin } from "@/app/(dashboard)/admin/_lib/auth";

export const metadata: Metadata = {
  title: "Admin Settings",
};

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const admin = await requireAdmin("manage_settings");
  const [settings, allowedEmails] = await Promise.all([
    getPlatformSettings(),
    getAdminAllowedEmails(),
  ]);

  return (
    <div className="space-y-6">
      <SettingsClient
        initialSettings={settings}
        initialAllowedEmails={allowedEmails}
        currentAdminEmail={admin.email}
      />
    </div>
  );
}
