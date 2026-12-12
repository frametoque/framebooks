"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { MdClose, MdCheckCircle } from "react-icons/md";
import {
  getBankInterestPromptStatus,
  recordBankInterests,
  type BankInterestPromptStatus,
} from "../actions/bank-interest";
import { useAppLock } from "./AppLockProvider";
import { useRole } from "../context/RoleContext";

function isTargetRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  const cleanPath = pathname.replace(/^\/user/, "") || "/dashboard";
  return (
    cleanPath === "/dashboard" ||
    cleanPath === "/income" ||
    cleanPath.startsWith("/income/") ||
    cleanPath === "/accounts" ||
    cleanPath.startsWith("/accounts/")
  );
}

function formatDayOrdinal(day: number): string {
  const j = day % 10;
  const k = day % 100;
  if (j === 1 && k !== 11) return `${day}st`;
  if (j === 2 && k !== 12) return `${day}nd`;
  if (j === 3 && k !== 13) return `${day}rd`;
  return `${day}th`;
}

export function BankInterestModal({ disabled = false }: { disabled?: boolean }) {
  const pathname = usePathname();
  const { isLocked } = useAppLock();
  const { role, isReadOnly } = useRole();

  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<BankInterestPromptStatus | null>(null);
  const [values, setValues] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const onTargetRoute = isTargetRoute(pathname);
  const canRecord = !disabled && !isLocked && !isReadOnly && role !== "Viewer";

  useEffect(() => {
    if (!onTargetRoute || !canRecord) {
      setOpen(false);
      return;
    }

    const reqId = ++requestIdRef.current;

    getBankInterestPromptStatus()
      .then((res) => {
        if (requestIdRef.current !== reqId) return;
        if (res && res.shouldPrompt && res.accounts.length > 0) {
          setStatus(res);
          const initial: Record<number, string> = {};
          for (const acc of res.accounts) {
            initial[acc.id] = "";
          }
          setValues(initial);
          setError(null);
          setSuccessMsg(null);
          setOpen(true);
        } else {
          setOpen(false);
          setStatus(null);
        }
      })
      .catch((err) => {
        console.warn("Failed to check bank interest prompt:", err);
      });
  }, [pathname, onTargetRoute, canRecord]);

  const totalAmount = useMemo(() => {
    if (!status) return 0;
    return status.accounts.reduce((sum, acc) => {
      const num = parseFloat(values[acc.id] || "0");
      return sum + (Number.isFinite(num) && num > 0 ? num : 0);
    }, 0);
  }, [status, values]);

  const handleDismiss = () => {
    if (submitting) return;
    setOpen(false);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!status || submitting) return;

    const entries: Array<{ accountId: number; amount: number }> = [];
    for (const acc of status.accounts) {
      const raw = (values[acc.id] ?? "").trim();
      const parsed = raw === "" ? 0 : Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setError(`Please enter a valid non-negative amount for ${acc.name}.`);
        return;
      }
      entries.push({ accountId: acc.id, amount: parsed });
    }

    setSubmitting(true);
    setError(null);

    try {
      const result = await recordBankInterests(entries);
      if (!result.success) {
        setError(result.error || "Failed to record bank interest.");
        setSubmitting(false);
        return;
      }

      const total = result.totalAmount ?? 0;
      setSuccessMsg(
        total > 0
          ? `Recorded ${status.currency} ${total.toLocaleString("en-US", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} across ${result.recordedCount} bank account(s).`
          : `Marked ${status.monthLabel} interest check complete.`
      );

      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("bank-interest:recorded", {
            detail: { periodMonth: status.periodMonth, totalAmount: total },
          })
        );
      }

      setTimeout(() => {
        setOpen(false);
        setStatus(null);
        setSubmitting(false);
        setSuccessMsg(null);
      }, 1200);
    } catch (err: any) {
      setError(err?.message || "An error occurred while saving interest.");
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && status && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
          onClick={handleDismiss}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-card/85 backdrop-blur-xl border border-border/80 rounded-3xl shadow-2xl overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bank-interest-modal-title"
          >
            {/* Header */}
            <div className="px-6 pt-6 pb-4 border-b border-border/60 flex items-start justify-between gap-4">
              <div>
                <h2
                  id="bank-interest-modal-title"
                  className="text-lg font-bold text-foreground tracking-tight"
                >
                  Monthly Bank Interest
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Record interest earned for{" "}
                  <span className="font-semibold text-foreground">{status.monthLabel}</span>
                  . Leave blank or enter 0 if no interest was earned.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDismiss}
                disabled={submitting}
                aria-label="Dismiss"
                className="p-2 rounded-full text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
              >
                <MdClose className="w-5 h-5" />
              </button>
            </div>

            {successMsg ? (
              <div className="px-6 py-10 flex flex-col items-center text-center gap-3">
                <div className="w-14 h-14 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                  <MdCheckCircle className="w-8 h-8" />
                </div>
                <p className="text-base font-bold text-foreground">Interest Saved!</p>
                <p className="text-xs text-muted-foreground max-w-xs">{successMsg}</p>
              </div>
            ) : (
              <form onSubmit={handleSubmit}>
                <div className="px-6 py-4 max-h-[52vh] overflow-y-auto space-y-3">
                  {status.accounts.map((acc) => {
                    const categoryLabel =
                      acc.bankCategory === "money_market"
                        ? "Money Market"
                        : acc.bankCategory === "fixed"
                          ? `Fixed Deposit (${acc.fdFrequency === "yearly" ? "Yearly" : "Monthly"} Renewal)`
                          : "Savings";
                    return (
                      <div
                        key={acc.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl border border-border/70 bg-background/60"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-foreground truncate">
                            {acc.name}
                          </p>
                          <p className="text-[11px] text-muted-foreground truncate">
                            {categoryLabel}
                          </p>
                        </div>
                        <div className="relative w-full sm:w-40 shrink-0">
                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-muted-foreground select-none">
                            {status.currency}
                          </span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            inputMode="decimal"
                            placeholder="0.00"
                            value={values[acc.id] ?? ""}
                            onChange={(e) =>
                              setValues((prev) => ({
                                ...prev,
                                [acc.id]: e.target.value,
                              }))
                            }
                            className="w-full pl-12 pr-3.5 py-2.5 text-sm font-semibold text-right text-foreground bg-card/85 border border-border/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500 transition-all"
                          />
                        </div>
                      </div>
                    );
                  })}

                  {error && (
                    <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs font-medium">
                      {error}
                    </div>
                  )}
                </div>

                {/* Summary bar */}
                <div className="px-6 py-3 bg-black/[0.02] dark:bg-white/[0.02] border-t border-border/60 flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    Total interest to record
                  </span>
                  <span className="text-sm font-bold text-foreground tabular-nums">
                    {status.currency}{" "}
                    {totalAmount.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>

                {/* Footer */}
                <div className="px-6 py-4 border-t border-border/60 flex flex-col gap-3">
                  <div className="flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={handleDismiss}
                      disabled={submitting}
                      className="px-5 py-2.5 rounded-3xl border border-border/80 bg-card/85 hover:bg-black/5 dark:hover:bg-white/10 text-sm font-semibold text-foreground transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Dismiss
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-5 py-2.5 rounded-3xl bg-brand-500 hover:bg-brand-400 text-brand-950 text-sm font-bold transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
                    >
                      {submitting ? "Saving..." : "Record Interest"}
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1">
                    <span>
                      Scheduled for the {formatDayOrdinal(status.triggerDay)} of each month
                    </span>
                    <Link
                      href="/user/settings/prefs"
                      onClick={handleDismiss}
                      className="font-semibold text-brand-500 hover:underline"
                    >
                      Change in Settings
                    </Link>
                  </div>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
