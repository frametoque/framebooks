"use client";

import React, { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import Link from "next/link";
import { ArrowLeft, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { FcGoogle } from "react-icons/fc";

export default function AdminLoginClient({
  initialPendingEmail = null,
}: {
  initialPendingEmail?: string | null;
}) {
  const searchParams = useSearchParams();
  const rawCallback = searchParams.get("callbackUrl") || "/admin";
  const callbackUrl =
    !rawCallback ||
    rawCallback.includes("/admin/login") ||
    !rawCallback.startsWith("/admin") ||
    rawCallback.startsWith("//")
      ? "/admin"
      : rawCallback;

  const [email, setEmail] = useState(initialPendingEmail || "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string | null>(initialPendingEmail);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const errCode = searchParams.get("error");
    const gotEmail = searchParams.get("got");
    if (!errCode) return;

    if (errCode === "google_mismatch") {
      setError(
        gotEmail
          ? `Google account (${gotEmail}) does not match admin email (${pendingEmail || "entered email"}). Please sign in with your matching Google account.`
          : "Selected Google account does not match your admin email."
      );
    } else if (errCode === "2fa_expired") {
      setPendingEmail(null);
      setError("Two-factor verification expired. Please sign in with your email and password again.");
    } else if (errCode === "google_required") {
      setError("Please verify your identity with Google to continue.");
    } else if (errCode === "account_disabled") {
      setPendingEmail(null);
      setError("Account has been deactivated or suspended.");
    }
  }, [searchParams, pendingEmail]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setError("Please enter your email and password.");
      return;
    }

    setLoading(true);
    setError(null);

    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => {
      controller.abort();
      setLoading(false);
      setError("Request timed out. Please check your network and try again.");
    }, 12000);

    try {
      const response = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
          callbackUrl,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutTimer);

      const res = await response.json().catch(() => ({ success: false, error: "Invalid server response." }));

      if (!response.ok || !res.success) {
        setError(res.error || "Invalid email or password.");
        setLoading(false);
      } else if (res.requiresTwoFactor) {
        setPendingEmail(res.email || email.trim().toLowerCase());
        setPassword("");
        setLoading(false);
      } else {
        window.location.replace(callbackUrl);
      }
    } catch (err: any) {
      clearTimeout(timeoutTimer);
      if (err?.name !== "AbortError") {
        setError(err?.message || "An unexpected error occurred.");
      }
      setLoading(false);
    }
  };

  const handleGoogle2fa = async () => {
    if (!pendingEmail || googleLoading) return;
    setGoogleLoading(true);
    setError(null);
    try {
      await signIn(
        "google",
        { callbackUrl: "/api/admin/auth/2fa/verify" },
        { prompt: "select_account", login_hint: pendingEmail }
      );
    } catch (err: any) {
      setError(err?.message || "Failed to start Google verification.");
      setGoogleLoading(false);
    }
  };

  const handleResetStep = async () => {
    setError(null);
    setPendingEmail(null);
    setPassword("");
    try {
      await fetch("/api/admin/auth/2fa/cancel", { method: "POST", credentials: "include" });
    } catch {}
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

          <h1 className="text-4xl sm:text-5xl font-black tracking-tight mb-3 text-[#082830] dark:text-foreground">
            {pendingEmail ? (
              <>
                Verify Identity<span className="text-[#00E35B]">.</span>
              </>
            ) : (
              <>
                Welcome Back<span className="text-[#00E35B]">.</span>
              </>
            )}
          </h1>
          <p className="text-gray-600 dark:text-muted-foreground text-sm mb-8 leading-relaxed">
            {pendingEmail
              ? "Step 2 of 2: Sign in with your matching Google account to unlock the admin portal."
              : "Sign in to FrameBooks admin portal to continue."}
          </p>

          {/* Error Message */}
          {error && (
            <div className="text-red-600 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 px-4 py-3 rounded-2xl text-sm mb-6 text-center">
              {error}
            </div>
          )}

          {pendingEmail ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-white dark:bg-card border border-[#E5E7EB] dark:border-border flex items-center gap-3 shadow-xs">
                <div className="w-10 h-10 rounded-xl bg-[#E6FDF0] dark:bg-brand-500/15 text-[#00C750] dark:text-brand-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Admin Email
                  </p>
                  <p className="text-sm font-semibold text-foreground truncate">{pendingEmail}</p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleGoogle2fa}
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

              <button
                type="button"
                onClick={handleResetStep}
                disabled={googleLoading}
                className="w-full py-2.5 text-xs font-semibold text-gray-500 dark:text-gray-400 hover:text-foreground flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Use a different account</span>
              </button>
            </div>
          ) : (
            /* Form: Email & Password (Step 1) */
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoFocus
                  autoComplete="username"
                  className="w-full h-12 px-4 rounded-2xl bg-white dark:bg-card border border-[#E5E7EB] dark:border-border text-foreground text-sm outline-none focus:border-[#00E35B] focus:ring-1 focus:ring-[#00E35B] transition-all shadow-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    className="w-full h-12 px-4 pr-11 rounded-2xl bg-white dark:bg-card border border-[#E5E7EB] dark:border-border text-foreground text-sm outline-none focus:border-[#00E35B] focus:ring-1 focus:ring-[#00E35B] transition-all shadow-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-foreground transition-colors cursor-pointer"
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-12 !mt-6 rounded-2xl bg-[#00E35B] hover:bg-[#00c750] text-[#082830] font-black text-sm flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <span>Continue</span>
                )}
              </button>
            </form>
          )}

          <p className="mt-8 text-center text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
            Admin Portal &bull; 2FA Google Verification Enabled
          </p>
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
