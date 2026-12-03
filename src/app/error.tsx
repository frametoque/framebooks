"use client";

import { useEffect, useState } from "react";
import { MaintenanceScreen } from "@/components/MaintenanceScreen";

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
    // Log unexpected client-side error digest without leaking PII
    if (process.env.NODE_ENV !== "production") {
      console.error(error);
    }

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
      <div className="flex items-center justify-center min-h-screen bg-[#071317] text-white">
        <div className="w-8 h-8 rounded-full border-2 border-white/20 border-t-[#00E35B] animate-spin" />
      </div>
    );
  }

  if (maintenance?.active && !maintenance.allowed) {
    return <MaintenanceScreen message={maintenance.message} onRetry={() => reset()} />;
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-[#071317] text-white px-6">
      <div className="flex flex-col items-center text-center max-w-md w-full bg-white/5 border border-white/10 backdrop-blur-xl rounded-3xl p-10 shadow-2xl">
        <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mb-6">
          <span className="text-2xl font-black text-rose-400">500</span>
        </div>
        <h1 className="text-2xl font-bold mb-2">Something went wrong</h1>
        <p className="text-gray-400 text-sm mb-8 leading-relaxed">
          An unexpected error occurred. Please try again or return to the dashboard.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 w-full">
          <button
            onClick={() => reset()}
            className="flex-1 px-5 py-3 bg-[#00E35B] hover:bg-[#00C750] text-[#041418] rounded-xl font-bold text-sm transition-all shadow-md cursor-pointer"
          >
            Try Again
          </button>
          <a
            href="/dashboard"
            className="flex-1 px-5 py-3 bg-white/10 hover:bg-white/15 text-white rounded-xl font-semibold text-sm transition-all border border-white/10 text-center"
          >
            Dashboard
          </a>
        </div>
      </div>
      <p className="mt-8 text-gray-500 text-xs">Framebooks</p>
    </div>
  );
}
