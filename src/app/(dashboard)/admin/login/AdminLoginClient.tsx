"use client";

import React, { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { FcGoogle } from "react-icons/fc";

export default function AdminLoginClient() {
  const searchParams = useSearchParams();
  const rawCallback = searchParams.get("callbackUrl") || "/admin";
  const callbackUrl =
    !rawCallback ||
    rawCallback.includes("/admin/login") ||
    !rawCallback.startsWith("/admin") ||
    rawCallback.startsWith("//")
      ? "/admin"
      : rawCallback;

  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const errCode = searchParams.get("error");
    const gotEmail = searchParams.get("got");
    if (!errCode) return;

    if (errCode === "unauthorized_email") {
      setError(
        gotEmail
          ? `Access denied: ${gotEmail} is not an approved admin email.`
          : "Access denied: This Google account is not approved for admin access."
      );
    } else if (errCode === "session_expired" || errCode === "2fa_expired") {
      setError("Sign-in session expired. Please continue with Google again.");
    } else if (errCode === "google_required") {
      setError("Please sign in with an approved Google account to continue.");
    } else if (errCode === "account_disabled") {
      setError("This admin account has been deactivated or suspended.");
    }
  }, [searchParams]);

  const handleGoogleLogin = async () => {
    if (googleLoading) return;
    setGoogleLoading(true);
    setError(null);

    try {
      const startRes = await fetch("/api/admin/auth/google/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ callbackUrl }),
      });

      const startJson = await startRes
        .json()
        .catch(() => ({ success: false, error: "Failed to initiate Google sign-in." }));

      if (!startRes.ok || !startJson.success) {
        setError(startJson.error || "Failed to initiate Google sign-in.");
        setGoogleLoading(false);
        return;
      }

      await signIn(
        "google",
        { callbackUrl: "/api/admin/auth/google/callback" },
        { prompt: "select_account" }
      );
    } catch (err: any) {
      setError(err?.message || "Failed to start Google sign-in.");
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F9FAFB] dark:bg-background flex">
      {/* ── LEFT PANEL ── */}
      <div className="relative flex flex-col justify-center w-full lg:w-1/2 px-8 sm:px-16 py-16">
        <div className="relative z-10 max-w-sm w-full mx-auto">
          <Link href="/" className="inline-block mb-12">
            <span className="text-2xl font-black tracking-tight text-[#082830] dark:text-foreground">
              Framebooks
            </span>
          </Link>

          <h1 className="text-4xl sm:text-5xl font-black tracking-tight mb-8 text-[#082830] dark:text-foreground">
            Admin Portal<span className="text-[#00E35B]">.</span>
          </h1>

          {/* Error Message */}
          {error && (
            <div className="text-red-600 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 px-4 py-3 rounded-2xl text-sm mb-6 text-center">
              {error}
            </div>
          )}

          <div className="space-y-4">
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={googleLoading}
              className="w-full h-12 rounded-2xl bg-white dark:bg-card border border-[#E5E7EB] dark:border-border shadow-sm hover:bg-gray-50 dark:hover:bg-muted/50 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-3 transition-all text-[#082830] dark:text-foreground font-bold text-sm cursor-pointer"
            >
              {googleLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Connecting to Google...</span>
                </>
              ) : (
                <>
                  <FcGoogle className="w-5 h-5" />
                  <span>Continue with Google</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* ── RIGHT PANEL ── */}
      <div className="hidden lg:flex lg:w-1/2 relative bg-white dark:bg-card/50 border-l border-[#E5E7EB] dark:border-border items-center justify-center">
        <div className="max-w-md text-center p-12">
          <div className="w-16 h-16 bg-[#E6FDF0] dark:bg-brand-500/15 text-[#00C750] dark:text-brand-400 rounded-3xl flex items-center justify-center mx-auto mb-8 shadow-sm border border-brand-500/20">
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="text-3xl font-black text-[#082830] dark:text-foreground mb-4">
            Everything your finances need<span className="text-[#00E35B]">.</span>
          </h2>
          <p className="text-gray-500 dark:text-muted-foreground leading-relaxed">
            Manage invoices, expenses, quotations, and track your business growth all in one beautiful dashboard.
          </p>
        </div>
      </div>
    </div>
  );
}
