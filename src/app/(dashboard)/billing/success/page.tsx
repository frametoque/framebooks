import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, ArrowRight, Wallet } from "lucide-react";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { getAccounts } from "@/app/(dashboard)/user/actions/accounts";
import { WalletExpensePrompt } from "./WalletExpensePrompt";

export const dynamic = "force-dynamic";

export default async function BillingSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{
    session_id?: string;
    sandbox_session?: string;
    reference?: string;
    tenant_id?: string;
    plan?: string;
    cycle?: string;
    amount?: string;
    provider?: string;
    type?: string;
  }>;
}) {
  const params = await searchParams;
  const { session, userId } = await auth();

  if (!userId && !session?.user?.email) {
    redirect("/login");
  }

  const email = session?.user?.email?.trim().toLowerCase() || "";
  const numId = Number(userId) || 0;

  let activatedPlan = "Pro";
  const isWalletTopup =
    params.type === "wallet_topup" ||
    (Boolean(params.reference) && (params.reference!.includes("WALLET") || params.reference!.includes("WalletRecharge"))) ||
    (Boolean(params.plan) && params.plan!.toLowerCase().includes("wallet"));

  let rechargeAmount = 0;
  let resolvedTenantId: number | null = null;
  let tenantName = "Workspace";
  let currentWalletBalance = 0;

  // Strictly read-only: resolve ONLY the authenticated caller's authorized tenant.
  // Payment/wallet credits are finalized exclusively by verified server-side webhooks or gateway callbacks.
  try {
    const requestedTenantId = params.tenant_id ? Number(params.tenant_id) : null;
    if (requestedTenantId && requestedTenantId > 0) {
      const ownedOrMember = await sql`
        SELECT t.id, t.name, t.plan, t.wallet_balance
        FROM tenants t
        WHERE t.id = ${requestedTenantId}
          AND (
            LOWER(t.owner_email) = ${email}
            OR EXISTS (
              SELECT 1 FROM users u
              WHERE u.tenant_id = t.id
                AND ((u.id = ${numId} AND ${numId} > 0) OR LOWER(u.email) = ${email})
                AND u.deleted_at IS NULL
                AND (u.is_banned IS NULL OR u.is_banned = false)
            )
          )
        LIMIT 1
      `;
      if (ownedOrMember.length > 0) {
        resolvedTenantId = ownedOrMember[0].id;
        tenantName = ownedOrMember[0].name;
        if (ownedOrMember[0].plan) activatedPlan = ownedOrMember[0].plan;
        currentWalletBalance = Number(ownedOrMember[0].wallet_balance || 0);
      }
    }

    if (!resolvedTenantId) {
      const userTenant = await sql`
        SELECT t.id, t.name, t.plan, t.wallet_balance
        FROM users u
        JOIN tenants t ON t.id = u.tenant_id
        WHERE ((u.id = ${numId} AND ${numId} > 0) OR (u.email IS NOT NULL AND LOWER(u.email) = ${email}))
          AND u.deleted_at IS NULL
          AND (u.is_banned IS NULL OR u.is_banned = false)
        LIMIT 1
      `;
      if (userTenant.length > 0) {
        resolvedTenantId = userTenant[0].id;
        tenantName = userTenant[0].name;
        if (userTenant[0].plan) activatedPlan = userTenant[0].plan;
        currentWalletBalance = Number(userTenant[0].wallet_balance || 0);
      } else if (email) {
        const rows = await sql`
          SELECT id, name, plan, wallet_balance FROM tenants WHERE LOWER(owner_email) = ${email} ORDER BY id DESC LIMIT 1
        `;
        if (rows.length > 0) {
          resolvedTenantId = rows[0].id;
          tenantName = rows[0].name;
          if (rows[0].plan) activatedPlan = rows[0].plan;
          currentWalletBalance = Number(rows[0].wallet_balance || 0);
        }
      }
    }
  } catch {}

  // Fetch business accounts so user can record expense
  const accounts = await getAccounts().catch(() => []);

  // Read verified wallet transaction amount from DB rather than untrusted URL parameters
  if (isWalletTopup && resolvedTenantId) {
    try {
      const lastTx = params.reference
        ? await sql`
            SELECT amount FROM workspace_wallet_transactions
            WHERE tenant_id = ${resolvedTenantId} AND type = 'topup' AND provider_reference = ${params.reference}
            ORDER BY id DESC LIMIT 1
          `
        : await sql`
            SELECT amount FROM workspace_wallet_transactions
            WHERE tenant_id = ${resolvedTenantId} AND type = 'topup'
            ORDER BY id DESC LIMIT 1
          `;
      if (lastTx.length > 0) {
        rechargeAmount = Math.abs(Number(lastTx[0].amount));
      }
    } catch {}
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-card border border-border rounded-3xl p-7 sm:p-9 shadow-2xl text-center space-y-6">
        
        {/* ICON */}
        <div className="w-16 h-16 rounded-3xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 flex items-center justify-center mx-auto shadow-xs">
          {isWalletTopup ? (
            <Wallet className="w-8 h-8" />
          ) : (
            <CheckCircle2 className="w-8 h-8" />
          )}
        </div>

        {/* HEADER TEXT */}
        {isWalletTopup ? (
          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">
              Wallet Recharged Successfully!
            </h1>
            <p className="text-muted-foreground text-xs sm:text-sm leading-relaxed max-w-md mx-auto">
              Your payment was received. <strong className="text-foreground">LKR {rechargeAmount.toLocaleString()}</strong> has been credited directly to your workspace prepaid wallet.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">
              Subscription Activated!
            </h1>
            <p className="text-muted-foreground text-xs sm:text-sm leading-relaxed max-w-md mx-auto">
              Your payment was processed successfully. <strong>{tenantName}</strong> is now upgraded to the{" "}
              <span className="font-bold text-foreground">{activatedPlan}</span> plan.
            </p>
          </div>
        )}

        {/* SUMMARY DETAILS CARD */}
        <div className="p-4 rounded-2xl bg-muted/30 border border-border text-left text-xs space-y-2.5">
          <div className="flex justify-between items-center text-muted-foreground">
            <span>Workspace:</span>
            <span className="font-semibold text-foreground">{tenantName}</span>
          </div>

          {isWalletTopup ? (
            <>
              <div className="flex justify-between items-center text-muted-foreground">
                <span>Amount Recharged:</span>
                <span className="font-black text-emerald-600 dark:text-emerald-400">
                  + LKR {rechargeAmount.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between items-center text-muted-foreground">
                <span>Updated Wallet Balance:</span>
                <span className="font-bold text-foreground">
                  LKR {currentWalletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="flex justify-between items-center text-muted-foreground">
                <span>Active Plan:</span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">{activatedPlan}</span>
              </div>
              <div className="flex justify-between items-center text-muted-foreground">
                <span>Access Status:</span>
                <span className="font-semibold text-foreground">
                  Full Access
                </span>
              </div>
            </>
          )}
        </div>

        {/* WALLET EXPENSE PROMPT (Only for wallet recharges) */}
        {isWalletTopup && (
          <WalletExpensePrompt
            amount={rechargeAmount}
            accounts={accounts}
            returnUrl="/settings/billing"
          />
        )}

        {/* NAVIGATION ACTIONS */}
        <div className="space-y-2 pt-1">
          <Link
            href="/settings/billing"
            className="w-full py-3.5 bg-brand-500 hover:bg-brand-400 text-brand-950 font-bold rounded-2xl transition-all flex items-center justify-center shadow-sm cursor-pointer text-xs sm:text-sm"
          >
            <span>Return to Billing Settings</span>
          </Link>

          {!isWalletTopup && (
            <Link
              href="/dashboard"
              className="w-full py-2.5 text-muted-foreground hover:text-foreground font-semibold rounded-2xl transition-all flex items-center justify-center gap-1.5 text-xs cursor-pointer"
            >
              <span>Open Dashboard</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
