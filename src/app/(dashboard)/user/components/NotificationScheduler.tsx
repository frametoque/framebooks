// src/app/(dashboard)/user/components/NotificationScheduler.tsx
"use client";

import { useEffect, useRef } from "react";
import {
  checkAndTriggerReminders,
  notifyScheduledExpenses,
  checkAndTriggerAdminPushNotifications,
} from "@/lib/notifications/notificationManager";
import { checkAndProcessRecurringExpenses } from "@/app/(dashboard)/user/actions/actions";

/**
 * Lightweight client-side notification scheduler.
 * Runs in the user's browser while active - ZERO Vercel background tasks or CPU consumption.
 */
export function NotificationScheduler() {
  const processedRef = useRef(false);

  useEffect(() => {
    // 1. Ensure Service Worker is registered for Web Push and Click actions
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => {
          // Check for worker updates
          reg.update().catch(() => {});
        })
        .catch((err) => {
          console.warn("Service worker registration error:", err);
        });
    }

    // 2. Client-side reminder check
    const runReminderCheck = () => {
      checkAndTriggerReminders();
    };

    // 3. Check for newly logged recurring expenses once per browser session (30m cooldown)
    const runScheduledExpenseCheck = async () => {
      if (processedRef.current) return;
      processedRef.current = true;
      try {
        const lastRun = Number(sessionStorage.getItem("fb_recurring_checked_at") || "0");
        if (lastRun && Date.now() - lastRun < 30 * 60 * 1000) return;
        sessionStorage.setItem("fb_recurring_checked_at", String(Date.now()));
        const logged = await checkAndProcessRecurringExpenses();
        if (logged && logged.length > 0) {
          notifyScheduledExpenses(logged);
        }
      } catch (err) {
        console.warn("Error checking recurring expenses:", err);
      }
    };

    // 4. Check for newly published broadcast push notifications from admin (with 10m cooldown)
    const runAdminPushCheck = () => {
      try {
        const lastPushCheck = Number(sessionStorage.getItem("fb_push_checked_at") || "0");
        if (lastPushCheck && Date.now() - lastPushCheck < 10 * 60 * 1000) return;
        sessionStorage.setItem("fb_push_checked_at", String(Date.now()));
      } catch {}
      checkAndTriggerAdminPushNotifications().catch(() => {});
    };

    // Initial check on page load
    runReminderCheck();
    runScheduledExpenseCheck();
    runAdminPushCheck();

    // Local reminder check only on tab visibility change (zero server requests on tab switch)
    const handleVisibility = () => {
      if (!document.hidden) {
        runReminderCheck();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  return null;
}
