"use server";

import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { logSystemAction } from "@/lib/logger";
import { incrementLifetimeUsage } from "@/lib/plans";
import { getTenantId } from "./actions";
import { requirePermission } from "./rbac";
import { decryptField } from "@/lib/security/crypto";

export interface PendingBankAccount {
  id: number;
  name: string;
  bankName: string;
  accountNumber: string;
  bankCategory: "savings" | "current" | "fixed" | "money_market";
  fdFrequency?: "monthly" | "yearly" | null;
  fdRenewalMonth?: number | null;
  fdRenewalYear?: number | null;
}

export interface BankInterestPromptStatus {
  shouldPrompt: boolean;
  periodMonth: string;
  monthLabel: string;
  triggerDay: number;
  effectiveDay: number;
  accounts: PendingBankAccount[];
  currency: string;
}

function normalizeInterestDay(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 1;
  return Math.min(31, Math.max(1, Math.floor(num)));
}

function getLocalDateParts() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value || now.getFullYear());
  const month = Number(parts.find((p) => p.type === "month")?.value || now.getMonth() + 1);
  const day = Number(parts.find((p) => p.type === "day")?.value || now.getDate());
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  const periodMonth = `${year}-${mm}`;
  const dateStr = `${year}-${mm}-${dd}`;
  const prevMonthDate = new Date(year, month - 1, 0); // Last day of previous month
  const prevYear = prevMonthDate.getFullYear();
  const prevMonth = prevMonthDate.getMonth() + 1;
  const prevDaysInMonth = prevMonthDate.getDate();
  const interestDateStr = `${prevYear}-${String(prevMonth).padStart(2, "0")}-${String(prevDaysInMonth).padStart(2, "0")}`;
  const monthLabel = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
  }).format(new Date(prevYear, prevMonth - 1, 1));
  const daysInMonth = new Date(year, month, 0).getDate();

  return { year, month, day, periodMonth, dateStr, interestDateStr, monthLabel, daysInMonth };
}

async function ensureBankInterestSchema() {
  await sql`
    ALTER TABLE user_preferences
    ADD COLUMN IF NOT EXISTS bank_interest_day INTEGER DEFAULT 1
  `.catch(() => {});

  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS bank_category TEXT`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS fd_frequency TEXT`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS fd_renewal_month INTEGER`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS fd_renewal_year INTEGER`.catch(() => {});

  await sql`
    CREATE TABLE IF NOT EXISTS bank_interest_logs (
      id SERIAL PRIMARY KEY,
      tenant_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      period_month VARCHAR(7) NOT NULL,
      amount NUMERIC(15, 2) NOT NULL DEFAULT 0,
      income_id INTEGER,
      recorded_by TEXT,
      recorded_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (tenant_id, account_id, period_month)
    )
  `;
}

function normalizeBankCategory(cat?: string | null): "savings" | "current" | "fixed" | "money_market" {
  const c = String(cat || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (c === "current") return "current";
  if (c === "fixed" || c === "fd" || c === "fixed_deposit") return "fixed";
  if (c === "money_market") return "money_market";
  return "savings";
}

function isFixedDepositDue(
  year: number,
  month: number,
  day: number,
  effectiveDay: number,
  renewalMonth: number | null,
  renewalYear: number | null
): boolean {
  if (renewalYear != null && renewalMonth != null) {
    if (year > renewalYear || (year === renewalYear && month > renewalMonth)) {
      return true;
    }
    if (year === renewalYear && month === renewalMonth) {
      return day >= effectiveDay;
    }
    return false;
  }
  if (renewalMonth != null) {
    return month === renewalMonth && day >= effectiveDay;
  }
  if (renewalYear != null) {
    if (year > renewalYear) return true;
    if (year === renewalYear) return day >= effectiveDay;
    return false;
  }
  return false;
}

export async function getBankInterestPromptStatus(): Promise<BankInterestPromptStatus> {
  const empty: BankInterestPromptStatus = {
    shouldPrompt: false,
    periodMonth: "",
    monthLabel: "",
    triggerDay: 1,
    effectiveDay: 1,
    accounts: [],
    currency: "LKR",
  };

  try {
    const { userId } = await auth();
    if (!userId) return empty;

    const { error: rbacError } = await requirePermission("incomes", "insert");
    if (rbacError) return empty;

    const tenantId = await getTenantId();
    if (!tenantId) return empty;

    await ensureBankInterestSchema();

    const { year, month, day, periodMonth, monthLabel, daysInMonth } = getLocalDateParts();

    const prefRows = await sql`
      SELECT currency, bank_interest_day
      FROM user_preferences
      WHERE user_id = ${String(userId)}
      LIMIT 1
    `;
    const triggerDay = normalizeInterestDay(prefRows[0]?.bank_interest_day ?? 1);
    const currency = prefRows[0]?.currency || "LKR";
    const effectiveDay = Math.min(triggerDay, daysInMonth);

    const bankAccounts = await sql`
      SELECT id, name, bank_name, account_number, account_number_enc,
             bank_category, fd_frequency, fd_renewal_month, fd_renewal_year
      FROM accounts
      WHERE tenant_id = ${tenantId}
        AND is_hidden IS NOT TRUE
        AND (LOWER(type) = 'bank' OR LOWER(type) = 'bank account')
      ORDER BY created_at ASC
    `;

    if (bankAccounts.length === 0) {
      return {
        ...empty,
        periodMonth,
        monthLabel,
        triggerDay,
        effectiveDay,
        currency,
      };
    }

    const loggedRows = await sql`
      SELECT account_id
      FROM bank_interest_logs
      WHERE tenant_id = ${tenantId}
        AND period_month = ${periodMonth}
    `;
    const loggedSet = new Set(loggedRows.map((r: any) => Number(r.account_id)));

    const pendingAccounts: PendingBankAccount[] = bankAccounts
      .filter((acc: any) => {
        if (loggedSet.has(Number(acc.id))) return false;
        const category = normalizeBankCategory(acc.bank_category);
        if (category === "current") return false;
        if (category === "fixed") {
          const rMonth = acc.fd_renewal_month != null ? Number(acc.fd_renewal_month) : null;
          const rYear = acc.fd_renewal_year != null ? Number(acc.fd_renewal_year) : null;
          return isFixedDepositDue(year, month, day, effectiveDay, rMonth, rYear);
        }
        // savings and money_market prompt monthly starting on effectiveDay
        return day >= effectiveDay;
      })
      .map((acc: any) => {
        let resolvedNumber = acc.account_number || "";
        if (acc.account_number_enc) {
          try {
            resolvedNumber = decryptField(acc.account_number_enc, {
              tenantId: Number(tenantId) || 1,
              table: "accounts",
              column: "account_number",
              recordId: acc.id,
            });
          } catch {
            // Leave fallback value
          }
        }
        const category = normalizeBankCategory(acc.bank_category);
        return {
          id: Number(acc.id),
          name: acc.name || "Bank Account",
          bankName: acc.bank_name || "",
          accountNumber: resolvedNumber,
          bankCategory: category,
          fdFrequency: category === "fixed" ? (String(acc.fd_frequency || "").toLowerCase() === "yearly" ? "yearly" : "monthly") : null,
          fdRenewalMonth: acc.fd_renewal_month != null ? Number(acc.fd_renewal_month) : null,
          fdRenewalYear: acc.fd_renewal_year != null ? Number(acc.fd_renewal_year) : null,
        };
      });

    if (pendingAccounts.length === 0) {
      return {
        ...empty,
        periodMonth,
        monthLabel,
        triggerDay,
        effectiveDay,
        currency,
      };
    }

    return {
      shouldPrompt: true,
      periodMonth,
      monthLabel,
      triggerDay,
      effectiveDay,
      accounts: pendingAccounts,
      currency,
    };
  } catch (err) {
    console.error("getBankInterestPromptStatus error:", err);
    return empty;
  }
}

export async function recordBankInterests(
  entries: Array<{ accountId: number; amount: number }>
): Promise<{ success: boolean; recordedCount?: number; totalAmount?: number; error?: string }> {
  try {
    const { userId } = await auth();
    if (!userId) return { success: false, error: "Unauthorized" };

    const { error: rbacError } = await requirePermission("incomes", "insert");
    if (rbacError) return { success: false, error: rbacError };

    const tenantId = await getTenantId();
    if (!tenantId) return { success: false, error: "No active workspace" };

    if (!Array.isArray(entries) || entries.length === 0) {
      return { success: false, error: "No bank account interest entries provided" };
    }

    await ensureBankInterestSchema();

    const { year, month, periodMonth, interestDateStr, monthLabel } = getLocalDateParts();

    const accountIds = entries.map((e) => Number(e.accountId)).filter((id) => Number.isFinite(id) && id > 0);
    if (accountIds.length === 0) {
      return { success: false, error: "Invalid bank account IDs" };
    }

    const validAccounts = await sql`
      SELECT id, name, bank_category, fd_frequency, fd_renewal_month, fd_renewal_year
      FROM accounts
      WHERE tenant_id = ${tenantId}
        AND is_hidden IS NOT TRUE
        AND (LOWER(type) = 'bank' OR LOWER(type) = 'bank account')
        AND id = ANY(${accountIds}::int[])
    `;
    const accountMap = new Map<
      number,
      {
        name: string;
        bankCategory: "savings" | "current" | "fixed" | "money_market";
        fdFrequency: "monthly" | "yearly";
        fdRenewalMonth: number | null;
        fdRenewalYear: number | null;
      }
    >(
      validAccounts.map((a: any) => [
        Number(a.id),
        {
          name: String(a.name || "Bank Account"),
          bankCategory: normalizeBankCategory(a.bank_category),
          fdFrequency: String(a.fd_frequency || "").toLowerCase() === "yearly" ? "yearly" : "monthly",
          fdRenewalMonth: a.fd_renewal_month != null ? Number(a.fd_renewal_month) : null,
          fdRenewalYear: a.fd_renewal_year != null ? Number(a.fd_renewal_year) : null,
        },
      ])
    );

    let recordedCount = 0;
    let totalAmount = 0;

    for (const entry of entries) {
      const accountId = Number(entry.accountId);
      const accountInfo = accountMap.get(accountId);
      if (!accountInfo) continue;
      const accountName = accountInfo.name;

      const rawAmount = Number(entry.amount);
      if (!Number.isFinite(rawAmount) || rawAmount < 0) {
        return { success: false, error: `Invalid interest amount for ${accountName}` };
      }
      const amount = Math.round(rawAmount * 100) / 100;

      // Check if already recorded for this month
      const existing = await sql`
        SELECT id FROM bank_interest_logs
        WHERE tenant_id = ${tenantId}
          AND account_id = ${accountId}
          AND period_month = ${periodMonth}
        LIMIT 1
      `;
      if (existing.length > 0) continue;

      let incomeId: number | null = null;

      if (amount > 0) {
        const description = `Monthly Bank Interest - ${accountName} (${monthLabel})`;
        const insertedIncome = await sql`
          INSERT INTO incomes (date, amount, description, category, payment_method, account_id, tenant_id)
          VALUES (${interestDateStr}, ${amount}, ${description}, ${"Bank Interest"}, ${"Bank Transfer"}, ${accountId}, ${tenantId})
          RETURNING id
        `;
        incomeId = insertedIncome[0]?.id ? Number(insertedIncome[0].id) : null;
        await incrementLifetimeUsage(Number(tenantId), "incomes");
        totalAmount += amount;
      }

      await sql`
        INSERT INTO bank_interest_logs (tenant_id, account_id, period_month, amount, income_id, recorded_by)
        VALUES (${tenantId}, ${accountId}, ${periodMonth}, ${amount}, ${incomeId}, ${String(userId)})
        ON CONFLICT (tenant_id, account_id, period_month) DO NOTHING
      `;

      // Advance Fixed Deposit renewal date to the next cycle
      if (accountInfo.bankCategory === "fixed") {
        if (accountInfo.fdFrequency === "yearly") {
          const nextYear = Math.max(year + 1, (accountInfo.fdRenewalYear ?? year) + 1);
          const nextMonth = accountInfo.fdRenewalMonth ?? month;
          await sql`
            UPDATE accounts
            SET fd_renewal_year = ${nextYear}, fd_renewal_month = ${nextMonth}, updated_at = NOW()
            WHERE id = ${accountId} AND tenant_id = ${tenantId}
          `;
        } else {
          const nextMonth = month === 12 ? 1 : month + 1;
          const nextYear = month === 12 ? year + 1 : year;
          await sql`
            UPDATE accounts
            SET fd_renewal_year = ${nextYear}, fd_renewal_month = ${nextMonth}, updated_at = NOW()
            WHERE id = ${accountId} AND tenant_id = ${tenantId}
          `;
        }
      }

      recordedCount += 1;
    }

    if (recordedCount > 0) {
      await logSystemAction(
        `Recorded monthly bank interest (${monthLabel}) for ${recordedCount} bank account(s), total: ${totalAmount.toFixed(2)}`
      );
    }

    return { success: true, recordedCount, totalAmount };
  } catch (err: any) {
    console.error("recordBankInterests error:", err);
    return { success: false, error: err?.message || "Failed to record bank interest" };
  }
}
