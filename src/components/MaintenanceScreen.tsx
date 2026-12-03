"use client";

import React from "react";
import { signOut } from "next-auth/react";
import { MdLogout, MdRefresh } from "react-icons/md";

export function MaintenanceScreen({
  message,
  showSignOut = true,
  onRetry,
}: {
  message?: string;
  showSignOut?: boolean;
  onRetry?: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[999] flex flex-col items-center justify-center bg-background text-foreground">
      <div className="flex flex-col items-center text-center px-6 max-w-lg">
        <div className="w-20 h-20 rounded-3xl bg-amber-500/10 flex items-center justify-center mb-8">
          <svg
            className="w-10 h-10 text-amber-500"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={1.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M11.42 15.17L17.25 21A2.652 2.652 0 0021 17.25l-5.877-5.877M11.42 15.17l2.496-3.03c.317-.384.74-.626 1.208-.766M11.42 15.17l-4.655 5.653a2.548 2.548 0 11-3.586-3.586l6.837-5.63m5.108-.233c.55-.164 1.163-.188 1.743-.14a4.5 4.5 0 004.486-6.336l-3.276 3.277a3.004 3.004 0 01-2.25-2.25l3.276-3.276a4.5 4.5 0 00-6.336 4.486c.091 1.076-.071 2.264-.904 2.95l-.102.085m-1.745 1.437L5.909 7.5H4.5L2.25 3.75l1.5-1.5L7.5 4.5v1.409l4.26 4.26m-1.745 1.437l1.745-1.437m6.615 8.206L15.75 15.75M4.867 19.125h.008v.008h-.008v-.008z"
            />
          </svg>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 text-xs font-semibold mb-5">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
          Scheduled Maintenance
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold text-foreground mb-4 tracking-tight">
          We&apos;ll be back soon
        </h1>
        <p className="text-muted-foreground leading-relaxed mb-8 text-sm sm:text-base">
          {message || "We're performing scheduled maintenance. We'll be back shortly."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => (onRetry ? onRetry() : window.location.reload())}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold transition-colors cursor-pointer"
          >
            <MdRefresh className="w-4 h-4" />
            Try again
          </button>
          {showSignOut && (
            <button
              type="button"
              onClick={() => signOut()}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl border border-border bg-card hover:bg-muted/60 text-sm font-medium text-foreground transition-colors cursor-pointer"
            >
              <MdLogout className="w-4 h-4" />
              Sign out
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
