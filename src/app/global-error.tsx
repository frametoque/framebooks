"use client";

import React, { useEffect, useState } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [checking, setChecking] = useState(true);
  const [maintenance, setMaintenance] = useState<{
    active: boolean;
    message: string;
    allowed: boolean;
  } | null>(null);

  useEffect(() => {
    // Log unexpected layout failure without leaking sensitive data
    console.error("Global Layout Error:", error?.message || "An unexpected error occurred");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);

    fetch("/api/maintenance-status", { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.active === "boolean") {
          setMaintenance(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        setChecking(false);
      });

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [error]);

  if (checking) {
    return (
      <html lang="en">
        <body className="bg-[#0B0F14] text-[#E2E8F0] min-h-screen flex items-center justify-center p-6 font-sans">
          <div className="w-8 h-8 rounded-full border-2 border-white/20 border-t-[#00E35B] animate-spin" />
        </body>
      </html>
    );
  }

  if (maintenance?.active && !maintenance.allowed) {
    return (
      <html lang="en">
        <body className="bg-[#0B0F14] text-[#E2E8F0] min-h-screen flex items-center justify-center p-6 font-sans">
          <div className="max-w-md w-full text-center space-y-5 bg-[#141A21] border border-[#1E293B] rounded-2xl p-8 shadow-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs font-semibold">
              Scheduled Maintenance
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-bold tracking-tight text-white">We&apos;ll be back soon</h1>
              <p className="text-sm text-[#94A3B8] leading-relaxed">
                {maintenance.message || "We're performing scheduled maintenance. We'll be back shortly."}
              </p>
            </div>
            <button
              onClick={() => reset()}
              className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 text-[#041418] font-semibold text-sm rounded-xl transition duration-150 cursor-pointer"
            >
              Try Again
            </button>
          </div>
        </body>
      </html>
    );
  }

  return (
    <html lang="en">
      <body className="bg-[#0B0F14] text-[#E2E8F0] min-h-screen flex items-center justify-center p-6 font-sans">
        <div className="max-w-md w-full text-center space-y-5 bg-[#141A21] border border-[#1E293B] rounded-2xl p-8 shadow-2xl">
          <div className="w-12 h-12 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center mx-auto text-red-400 font-bold text-xl">
            !
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold tracking-tight text-white">Something went wrong</h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              An unexpected application error occurred. Please try reloading the page.
            </p>
          </div>
          <button
            onClick={() => reset()}
            className="w-full py-2.5 px-4 bg-[#00E35B] hover:bg-[#00c950] text-[#041418] font-semibold text-sm rounded-xl transition duration-150 cursor-pointer"
          >
            Try Again
          </button>
        </div>
      </body>
    </html>
  );
}

