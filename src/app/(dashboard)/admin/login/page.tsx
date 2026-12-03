import React, { Suspense } from "react";
import { Metadata } from "next";
import { cookies } from "next/headers";
import AdminLoginClient from "./AdminLoginClient";
import { Loader2 } from "lucide-react";
import {
  ADMIN_2FA_PENDING_COOKIE_NAME,
  verifyAdmin2faPendingToken,
} from "@/app/(dashboard)/admin/_lib/session";

export const metadata: Metadata = {
  title: "Admin Portal Sign In",
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = "force-dynamic";

export default async function AdminLoginPage() {
  const cookieStore = await cookies();
  const pendingToken = cookieStore.get(ADMIN_2FA_PENDING_COOKIE_NAME)?.value;
  const pending = pendingToken ? verifyAdmin2faPendingToken(pendingToken) : null;

  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full flex items-center justify-center bg-[#F9FAFB] dark:bg-background">
          <Loader2 className="w-8 h-8 animate-spin text-[#00E35B]" />
        </div>
      }
    >
      <AdminLoginClient initialPendingEmail={pending?.email || null} />
    </Suspense>
  );
}
