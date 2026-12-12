"use server";
import { cache } from "react";
import { checkLimit, incrementLifetimeUsage } from "@/lib/plans";
import { requirePermission, checkTenantReadOnly, getUserContext, isCashierOnlyUser } from "./rbac";

import sql from "@/lib/db";
import { auth } from '@/lib/auth';
import { getTenantPlan } from "./plan";
import { logSystemAction } from "@/lib/logger";
import { getGravatarUrl } from "@/lib/gravatar";
import { encryptField, decryptField, blindIndex } from "@/lib/security/crypto";

export const getTenantId = cache(async function getTenantId() {
  const { userId, session } = await auth();
  if (!userId && !session?.user?.email) throw new Error("Unauthorized");
  
  const email = session?.user?.email?.trim().toLowerCase();
  const numId = Number(userId) || 0;
  const safeId = (numId > 0 && numId < 2147483647) ? numId : 0;

  // Query active tenant_id directly from users so workspace switching reflects immediately
  const userRows = safeId > 0
    ? await sql`SELECT tenant_id, is_banned, deleted_at FROM users WHERE id = ${safeId} LIMIT 1`
    : await sql`SELECT tenant_id, is_banned, deleted_at FROM users WHERE email IS NOT NULL AND LOWER(email) = ${email || ''} LIMIT 1`;

  if (userRows && userRows.length > 0) {
    if (userRows[0].is_banned || userRows[0].deleted_at) {
      return null;
    }
    if (userRows[0].tenant_id) {
      return String(userRows[0].tenant_id);
    }
  }

  if ((session?.user as any)?.tenantId) {
    return String((session.user as any).tenantId);
  }

  return null;
});

export async function uploadReceipt(formData: FormData, type: 'income' | 'expenses'): Promise<string> {
  const tenantId = await getTenantId();
  if (tenantId && await checkTenantReadOnly(tenantId)) {
    throw new Error("Your subscription and grace period have expired. Workspace is in read-only mode.");
  }

  const file = formData.get('file') as File;
  if (!file) {
    await logSystemAction(`Upload Error: No file provided for ${type} receipt`);
    throw new Error("No file uploaded");
  }

  // File size validation (Max 10MB)
  const MAX_FILE_SIZE = 10 * 1024 * 1024;
  if (file.size > MAX_FILE_SIZE) {
    throw new Error("File size exceeds 10MB limit. Please upload a smaller receipt.");
  }

  // Allowed MIME types and magic bytes for financial receipts
  const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
  if (!ALLOWED_MIME_TYPES.includes(file.type)) {
    throw new Error("Invalid file type. Only JPG, PNG, WebP, and PDF documents are allowed.");
  }

  try {
    const { detectSafeFileMagic } = await import("@/lib/security/upload");
    const buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectSafeFileMagic(buffer, { allowPdf: true });
    if (!detected) {
      throw new Error("Invalid file contents. Only authentic JPG, PNG, WebP, or PDF files are allowed.");
    }

    const { uploadToR2 } = await import('@/lib/r2');
    const randomSuffix = crypto.randomUUID().slice(0, 12);
    const cleanFileName = `${tenantId ? `tenant-${tenantId}-` : ''}${Date.now()}-${randomSuffix}.${detected.ext}`;
    const result = await uploadToR2({
      file: buffer,
      fileName: cleanFileName,
      folder: `receipts/${type}`,
      contentType: detected.mime,
    });
    
    await logSystemAction(`Uploaded ${type} receipt: "${file.name}"`);
    return result.url;
  } catch (err: any) {
    await logSystemAction(`Upload Error: Failed to upload ${type} receipt: "${file.name}" - ${err.message || String(err)}`);
    throw err;
  }
}

import { revalidatePath, revalidateTag } from 'next/cache';
import { withDevTiming } from '@/lib/perf';

export async function getDashboardData(startDate?: string, endDate?: string) {
  const currentYear = new Date().getFullYear();
  const start = startDate || `${currentYear}-01-01`;
  const end = endDate || `${currentYear}-12-31`;
  const tenantId = await getTenantId();
  if (!tenantId) return null;

  const { role } = await getUserContext();
  if (role && (role.toLowerCase() === 'cashier' || await isCashierOnlyUser(role, Number(tenantId)))) {
    return { _redirectTo: "/pos" } as any;
  }

  return await withDevTiming("getDashboardData", () => _getDashboardData(tenantId, start, end));
}

async function _getDashboardData(tenantId: string, start: string, end: string) {
  const [result] = await sql`
    WITH
    range_inc AS (
      SELECT COALESCE(SUM(amount), 0) as total
      FROM incomes
      WHERE tenant_id = ${tenantId}
        AND date >= ${start}::date AND date <= ${end}::date
    ),
    range_exp AS (
      SELECT COALESCE(SUM(amount), 0) as total
      FROM expenses
      WHERE tenant_id = ${tenantId}
        AND date >= ${start}::date AND date <= ${end}::date
    ),
    inc_sum AS (
      SELECT
        COALESCE(SUM(amount), 0) as total,
        COALESCE(SUM(CASE WHEN date >= date_trunc('month', current_date) AND date < date_trunc('month', current_date) + interval '1 month' THEN amount ELSE 0 END), 0) as this_month,
        COALESCE(SUM(CASE WHEN date >= date_trunc('month', current_date - interval '1 month') AND date < date_trunc('month', current_date) THEN amount ELSE 0 END), 0) as last_month,
        COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM date) = EXTRACT(YEAR FROM current_date) THEN amount ELSE 0 END), 0) as current_year,
        COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM date) = EXTRACT(YEAR FROM current_date) - 1 THEN amount ELSE 0 END), 0) as previous_year
      FROM incomes
      WHERE tenant_id = ${tenantId}
    ),
    exp_sum AS (
      SELECT
        COALESCE(SUM(amount), 0) as total,
        COALESCE(SUM(CASE WHEN date >= date_trunc('month', current_date) AND date < date_trunc('month', current_date) + interval '1 month' THEN amount ELSE 0 END), 0) as this_month,
        COALESCE(SUM(CASE WHEN date >= date_trunc('month', current_date - interval '1 month') AND date < date_trunc('month', current_date) THEN amount ELSE 0 END), 0) as last_month,
        COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM date) = EXTRACT(YEAR FROM current_date) THEN amount ELSE 0 END), 0) as current_year,
        COALESCE(SUM(CASE WHEN EXTRACT(YEAR FROM date) = EXTRACT(YEAR FROM current_date) - 1 THEN amount ELSE 0 END), 0) as previous_year
      FROM expenses
      WHERE tenant_id = ${tenantId}
    ),
    inv_aging AS (
      SELECT 
        LOWER(payment_status) as status,
        SUM(COALESCE(total_due, total)) as amount_sum,
        COUNT(*) as count
      FROM invoices
      WHERE tenant_id = ${tenantId}
      GROUP BY LOWER(payment_status)
    ),
    chart_data AS (
      SELECT 
        TO_CHAR(date, 'Mon') as name,
        EXTRACT(MONTH FROM date) as month_num,
        EXTRACT(YEAR FROM date) as year_num,
        SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END) as income,
        SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END) as expenses
      FROM (
        SELECT date, amount, 'income' as type FROM incomes WHERE tenant_id = ${tenantId}
        UNION ALL
        SELECT date, amount, 'expense' as type FROM expenses WHERE tenant_id = ${tenantId}
      ) as combined
      GROUP BY TO_CHAR(date, 'Mon'), EXTRACT(MONTH FROM date), EXTRACT(YEAR FROM date)
      ORDER BY EXTRACT(YEAR FROM date), EXTRACT(MONTH FROM date)
    ),
    recent_inv AS (
      SELECT 
        i.invoice_id as id, 
        COALESCE(c.full_name, ce.full_name, i.user_email, 'Client') as client, 
        COALESCE(NULLIF(i.project_name, ''), i.invoice_id, 'Invoice') as service,
        i.total as amount, 
        i.payment_status as status
      FROM (
        SELECT invoice_id, client_id, user_email, project_name, total, payment_status, date, created_at, tenant_id
        FROM invoices
        WHERE tenant_id = ${tenantId}
        ORDER BY date DESC, created_at DESC
        LIMIT 4
      ) i
      LEFT JOIN clients c ON c.id = i.client_id AND c.tenant_id = ${tenantId}
      LEFT JOIN clients ce ON i.client_id IS NULL AND i.user_email IS NOT NULL AND LOWER(ce.email) = LOWER(i.user_email) AND ce.tenant_id = ${tenantId}
    ),
    recent_quot AS (
      SELECT q.id, COALESCE(q.description, 'Untitled') as project, COALESCE(c.full_name, 'Unknown') as client, q.amount as amount, q.status
      FROM quotations q
      LEFT JOIN clients c ON q.client_id = c.id AND c.tenant_id = ${tenantId}
      WHERE q.tenant_id = ${tenantId}
      ORDER BY q.date DESC, q.created_at DESC
      LIMIT 4
    ),
    recent_tx AS (
      SELECT * FROM (
        (
          SELECT 
            inc.id::text as id, 
            'income' as type, 
            inc.description as name, 
            inc.date, 
            inc.created_at, 
            inc.amount,
            false as is_pos,
            null as pos_order_number,
            null as pos_status,
            false as is_negative
          FROM incomes inc
          WHERE inc.tenant_id = ${tenantId}
            AND inc.category != 'POS' 
            AND inc.description NOT ILIKE 'POS Sale%'
            AND NOT EXISTS (
              SELECT 1 FROM pos_orders po 
              WHERE po.tenant_id = ${tenantId} AND (po.invoice_id = inc.invoice_id OR inc.description = 'POS Sale #' || po.order_number)
            )
          ORDER BY inc.date DESC, inc.created_at DESC 
          LIMIT 8
        )
        UNION ALL
        (
          SELECT 
            exp.id::text as id, 
            'expense' as type, 
            exp.description as name, 
            exp.date, 
            exp.created_at, 
            exp.amount,
            false as is_pos,
            null as pos_order_number,
            null as pos_status,
            true as is_negative
          FROM expenses exp
          WHERE exp.tenant_id = ${tenantId}
          ORDER BY exp.date DESC, exp.created_at DESC 
          LIMIT 8
        )
        UNION ALL
        (
          SELECT 
            ('pos-sale-' || po.id)::text as id,
            'pos' as type,
            'POS Sale #' || po.order_number || COALESCE(' (' || NULLIF(po.customer_name, '') || ')', '') as name,
            po.created_at::date as date,
            po.created_at,
            po.total_amount as amount,
            true as is_pos,
            po.order_number as pos_order_number,
            'completed' as pos_status,
            false as is_negative
          FROM pos_orders po
          WHERE po.tenant_id = ${tenantId}
          ORDER BY po.created_at DESC
          LIMIT 8
        )
        UNION ALL
        (
          SELECT 
            ('pos-reversal-' || po.id)::text as id,
            po.status as type,
            CASE WHEN po.status = 'refunded' THEN 'POS Refund #' ELSE 'POS Void #' END || po.order_number || COALESCE(' (' || NULLIF(po.customer_name, '') || ')', '') as name,
            COALESCE(po.updated_at, po.created_at)::date as date,
            COALESCE(po.updated_at, po.created_at) as created_at,
            po.total_amount as amount,
            true as is_pos,
            po.order_number as pos_order_number,
            po.status as pos_status,
            true as is_negative
          FROM pos_orders po
          WHERE po.tenant_id = ${tenantId} AND po.status IN ('refunded', 'voided')
          ORDER BY COALESCE(po.updated_at, po.created_at) DESC
          LIMIT 8
        )
      ) all_tx
      ORDER BY date DESC, created_at DESC
      LIMIT 6
    ),
    exp_cat AS (
      SELECT 
        COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other') as name, 
        SUM(amount) as value
      FROM expenses
      WHERE tenant_id = ${tenantId} AND date >= ${start}::date AND date <= ${end}::date
      GROUP BY COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other')
      ORDER BY value DESC
    ),
    inc_cat AS (
      SELECT 
        COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other') as name, 
        SUM(amount) as value
      FROM incomes
      WHERE tenant_id = ${tenantId} AND date >= ${start}::date AND date <= ${end}::date
      GROUP BY COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other')
      ORDER BY value DESC
    ),
    clients_cnt AS (
      SELECT COUNT(*) as count FROM clients WHERE tenant_id = ${tenantId}
    ),
    unpaid_clients AS (
      SELECT 
        COALESCE(c.full_name, ce.full_name, i.user_email, 'Client') as client_name,
        SUM(COALESCE(i.total_due, i.total)) as amount
      FROM invoices i
      LEFT JOIN clients c ON c.id = i.client_id AND c.tenant_id = ${tenantId}
      LEFT JOIN clients ce ON i.client_id IS NULL AND i.user_email IS NOT NULL AND LOWER(ce.email) = LOWER(i.user_email) AND ce.tenant_id = ${tenantId}
      WHERE i.tenant_id = ${tenantId} AND LOWER(i.payment_status) IN ('unpaid', 'pending', 'partially paid')
      GROUP BY COALESCE(c.full_name, ce.full_name, i.user_email, 'Client')
      ORDER BY amount DESC
    ),
    acc_summary AS (
      SELECT 
        a.id,
        COALESCE(a.initial_balance, 0) as initial_balance,
        COALESCE(inc.total, 0) as total_inc,
        COALESCE(exp.total, 0) as total_exp,
        COALESCE(tr_in.total, 0) as total_tr_in,
        COALESCE(tr_out.total, 0) as total_tr_out
      FROM accounts a
      LEFT JOIN (
        SELECT account_id, SUM(amount) as total 
        FROM incomes 
        WHERE tenant_id = ${tenantId} AND account_id IS NOT NULL
        GROUP BY account_id
      ) inc ON inc.account_id = a.id
      LEFT JOIN (
        SELECT account_id, SUM(amount) as total 
        FROM expenses 
        WHERE tenant_id = ${tenantId} AND account_id IS NOT NULL
        GROUP BY account_id
      ) exp ON exp.account_id = a.id
      LEFT JOIN (
        SELECT destination_account_id as account_id, SUM(amount) as total 
        FROM transfers 
        WHERE tenant_id = ${tenantId} AND destination_account_id IS NOT NULL
        GROUP BY destination_account_id
      ) tr_in ON tr_in.account_id = a.id
      LEFT JOIN (
        SELECT source_account_id as account_id, SUM(amount) as total 
        FROM transfers 
        WHERE tenant_id = ${tenantId} AND source_account_id IS NOT NULL
        GROUP BY source_account_id
      ) tr_out ON tr_out.account_id = a.id
      WHERE a.is_hidden IS NOT TRUE AND a.tenant_id = ${tenantId}
    ),
    top_clients AS (
      SELECT 
        COALESCE(c.full_name, inv_c.full_name) as name,
        SUM(i.amount) as value
      FROM incomes i
      LEFT JOIN clients c ON i.client_id = c.id AND c.tenant_id = ${tenantId}
      LEFT JOIN invoices inv ON i.invoice_id = inv.invoice_id AND inv.tenant_id = ${tenantId}
      LEFT JOIN clients inv_c ON inv_c.id = inv.client_id AND inv_c.tenant_id = ${tenantId}
      WHERE i.tenant_id = ${tenantId}
        AND COALESCE(c.full_name, inv_c.full_name) IS NOT NULL
      GROUP BY COALESCE(c.full_name, inv_c.full_name)
      ORDER BY value DESC
      LIMIT 6
    ),
    asset_summary AS (
      SELECT COALESCE(SUM(COALESCE(purchase_price, 0)), 0) as total_value
      FROM inventory
      WHERE tenant_id = ${tenantId}
        AND is_asset = TRUE
        AND LOWER(COALESCE(status, '')) NOT IN ('disposed', 'sold', 'not available')
    )
    SELECT
      (SELECT row_to_json(range_inc) FROM range_inc) as range_income,
      (SELECT row_to_json(range_exp) FROM range_exp) as range_expense,
      (SELECT row_to_json(inc_sum) FROM inc_sum) as income_summary,
      (SELECT row_to_json(exp_sum) FROM exp_sum) as expense_summary,
      (SELECT COALESCE(json_agg(inv_aging), '[]'::json) FROM inv_aging) as invoice_aging,
      (SELECT COALESCE(json_agg(chart_data), '[]'::json) FROM chart_data) as chart_data,
      (SELECT COALESCE(json_agg(recent_inv), '[]'::json) FROM recent_inv) as recent_invoices,
      (SELECT COALESCE(json_agg(recent_quot), '[]'::json) FROM recent_quot) as recent_quotations,
      (SELECT COALESCE(json_agg(recent_tx), '[]'::json) FROM recent_tx) as recent_transactions,
      (SELECT COALESCE(json_agg(exp_cat), '[]'::json) FROM exp_cat) as expense_breakdown,
      (SELECT COALESCE(json_agg(inc_cat), '[]'::json) FROM inc_cat) as income_breakdown,
      (SELECT count FROM clients_cnt) as clients_count,
      (SELECT COALESCE(json_agg(unpaid_clients), '[]'::json) FROM unpaid_clients) as unpaid_clients,
      (SELECT COALESCE(SUM(initial_balance + total_inc + total_tr_in - total_exp - total_tr_out), 0) FROM acc_summary) as total_assets,
      (SELECT total_value FROM asset_summary) as total_asset_value,
      (SELECT COUNT(*) FROM accounts WHERE tenant_id = ${tenantId} AND is_hidden IS NOT TRUE) as accounts_count,
      (SELECT COALESCE(json_agg(top_clients), '[]'::json) FROM top_clients) as top_clients
  `;

  const totalAssets = parseFloat(result?.total_assets || 0);
  const totalAssetValue = parseFloat(result?.total_asset_value || 0);
  const netWorth = totalAssets + totalAssetValue;
  const totalAfterDebts = totalAssets;
  const totalCapital = 0;

  const incSum = result?.income_summary || {};
  const expSum = result?.expense_summary || {};
  const rangeInc = result?.range_income || {};
  const rangeExp = result?.range_expense || {};

  const lifetimeIncome = parseFloat(incSum.total || 0);
  const lifetimeExpenses = parseFloat(expSum.total || 0);
  const lifetimeNetProfit = lifetimeIncome - lifetimeExpenses;

  // The primary financial dashboard cards display the selected date range
  const totalIncome = parseFloat(rangeInc.total ?? 0);
  const totalExpenses = parseFloat(rangeExp.total ?? 0);
  const netProfit = totalIncome - totalExpenses;

  const currentIncome = parseFloat(incSum.current_year || 0);
  const previousIncome = parseFloat(incSum.previous_year || 0);

  const currentExpense = parseFloat(expSum.current_year || 0);
  const previousExpense = parseFloat(expSum.previous_year || 0);

  const previousNet = previousIncome - previousExpense;
  const currentNet = currentIncome - currentExpense;

  const expenseBreakdownRange = result?.expense_breakdown || [];
  const incomeBreakdownRange = result?.income_breakdown || [];

  const totalExpenseRange = expenseBreakdownRange.reduce((sum: number, r: any) => sum + parseFloat(r.value || 0), 0);
  const totalIncomeRange = incomeBreakdownRange.reduce((sum: number, r: any) => sum + parseFloat(r.value || 0), 0);

  const expenseBreakdown = expenseBreakdownRange.map((r: any) => {
    const val = parseFloat(r.value || 0);
    return {
      name: r.name || 'Other',
      value: val,
      percentage: totalExpenseRange > 0 ? parseFloat(((val / totalExpenseRange) * 100).toFixed(1)) : 0
    };
  });

  const incomeBreakdown = incomeBreakdownRange.map((r: any) => {
    const val = parseFloat(r.value || 0);
    return {
      name: r.name || 'Other',
      value: val,
      percentage: totalIncomeRange > 0 ? parseFloat(((val / totalIncomeRange) * 100).toFixed(1)) : 0
    };
  });

  const invoiceAgingRows = result?.invoice_aging || [];
  const unpaidRows = invoiceAgingRows.filter((r: any) => ['unpaid', 'pending', 'partially paid'].includes(r.status));
  const unpaidCount = unpaidRows.reduce((sum: number, r: any) => sum + parseInt(r.count || 0, 10), 0);
  const unpaidAmount = unpaidRows.reduce((sum: number, r: any) => sum + parseFloat(r.amount_sum || 0), 0);

  const unpaidClients = (result?.unpaid_clients || []).map((r: any) => ({
    name: r.client_name,
    amount: parseFloat(r.amount || 0)
  }));

  const topClients = (result?.top_clients || []).map((r: any) => ({
    name: r.name,
    value: parseFloat(r.value || 0)
  }));

  const chartData = (result?.chart_data || []).map((row: any) => ({
    name: row.name,
    income: parseFloat(row.income || 0),
    expenses: parseFloat(row.expenses || 0),
    year: parseInt(row.year_num, 10)
  }));

  const recentInvoices = (result?.recent_invoices || []).map((row: any) => ({
    id: row.id,
    service: row.service,
    client: row.client,
    amount: parseFloat(row.amount || 0),
    status: row.status,
  }));

  const recentQuotations = (result?.recent_quotations || []).map((row: any) => ({
    id: row.id,
    project: row.project,
    client: row.client,
    amount: parseFloat(row.amount || 0),
    status: row.status,
  }));

  const recentTransactions = (result?.recent_transactions || []).map((row: any, index: number) => ({
    id: row.id || index,
    type: row.type,
    name: row.name,
    date: row.date ? new Date(row.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Recent',
    amount: parseFloat(row.amount || 0),
    isPos: Boolean(row.is_pos),
    posOrderNumber: row.pos_order_number || null,
    posStatus: row.pos_status || null,
    isNegative: Boolean(row.is_negative),
  }));

  const currentMonthStats = {
    income: parseFloat(incSum.this_month || 0),
    expenses: parseFloat(expSum.this_month || 0),
    lastMonthIncome: parseFloat(incSum.last_month || 0),
    lastMonthExpenses: parseFloat(expSum.last_month || 0),
  };

  const invoiceAging = invoiceAgingRows.map((row: any) => ({
    status: row.status,
    amount: parseFloat(row.amount_sum || 0),
    count: parseInt(row.count || 0, 10)
  }));

  const netIncomeComparison = {
    previousIncome,
    currentIncome,
    previousExpense,
    currentExpense,
    previousNet,
    currentNet
  };

  const totalClients = parseInt(result?.clients_count || 0, 10);

  return {
    tenantId: tenantId ? Number(tenantId) : null,
    totalIncome,
    totalExpenses,
    totalAssets,
    totalAssetValue,
    netWorth,
    accountsCount: parseInt(result?.accounts_count || 0, 10),
    totalAfterDebts,
    totalCapital,
    netProfit,
    lifetimeIncome,
    lifetimeExpenses,
    lifetimeNetProfit,
    incomeBreakdown,
    totalClients,
    unpaidCount,
    unpaidAmount,
    unpaidClients,
    currentMonthStats,
    invoiceAging,
    chartData,
    recentInvoices,
    recentQuotations,
    recentTransactions,
    netIncomeComparison,
    expenseBreakdown,
    topClients
  };
}

function getCutoffDate(range: string) {
  const d = new Date();
  if (range === 'this year') return new Date(d.getFullYear(), 0, 1).toISOString();
  if (range === '6 months') { d.setMonth(d.getMonth() - 6); return d.toISOString(); }
  if (range === 'three months') { d.setMonth(d.getMonth() - 3); return d.toISOString(); }
  if (range === 'one month') { d.setMonth(d.getMonth() - 1); return d.toISOString(); }
  return new Date(0).toISOString();
}

// -- INCOMES --
export async function getIncomes(startDate?: string, endDate?: string) {
  const start = startDate || '1970-01-01';
  const end = endDate || '2099-12-31';

  const tenantId = await getTenantId();
  const { role } = await getUserContext();
  if (role && (role.toLowerCase() === 'cashier' || await isCashierOnlyUser(role, Number(tenantId)))) {
    return [];
  }
  const [statsThisMonth, statsLastMonth, statsYtd, totalCountRows, rows] = await Promise.all([
    sql`SELECT SUM(amount) as total FROM incomes WHERE date_trunc('month', date) = date_trunc('month', current_date) AND tenant_id = ${tenantId}`,
    sql`SELECT SUM(amount) as total FROM incomes WHERE date_trunc('month', date) = date_trunc('month', current_date - interval '1 month') AND tenant_id = ${tenantId}`,
    sql`SELECT SUM(amount) as total FROM incomes WHERE date_trunc('year', date) = date_trunc('year', current_date) AND tenant_id = ${tenantId}`,
    sql`SELECT COUNT(*)::int as count FROM incomes WHERE tenant_id = ${tenantId}`,
    sql`
      SELECT 
        i.id, i.date, TO_CHAR(i.date, 'YYYY-MM-DD') as "rawDate", i.amount, c.full_name as client, i.client_id as "clientId", 
        i.description as desc, i.category, i.invoice_id as invoice, i.account_id as "accountId", i.payment_method as "paymentMethod",
        COALESCE(
          i.receipt_url,
          (SELECT slip_url FROM invoice_payment_slips ips WHERE ips.invoice_id = i.invoice_id ORDER BY ips.id DESC LIMIT 1),
          inv.bank_slip
        ) as "receiptUrl",
        CASE WHEN inv.invoice_id IS NOT NULL THEN true ELSE false END as "hasValidInvoice",
        i.created_at
      FROM incomes i
      LEFT JOIN clients c ON i.client_id = c.id AND c.tenant_id = ${tenantId}
      LEFT JOIN invoices inv ON i.invoice_id = inv.invoice_id AND inv.tenant_id = ${tenantId}
      WHERE i.date >= ${start}::timestamp AND i.date <= (${end} || ' 23:59:59.999')::timestamp AND i.tenant_id = ${tenantId}
      ORDER BY i.date DESC, i.created_at DESC, i.id DESC
    `
  ]);

  return {
    thisMonth: parseFloat(statsThisMonth[0]?.total || 0),
    lastMonth: parseFloat(statsLastMonth[0]?.total || 0),
    ytd: parseFloat(statsYtd[0]?.total || 0),
    totalCount: parseInt(totalCountRows[0]?.count || 0, 10),
    items: rows.map(r => ({
      ...r,
      rawDate: r.rawDate,
      created_at: r.created_at,
      date: new Date(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      amount: parseFloat(r.amount)
    }))
  };
}

export async function createIncome(data: any) {
  const { error: rbacError } = await requirePermission('incomes', 'insert');
  if (rbacError) throw new Error(rbacError);

  const limitCheck = await checkLimit('incomes');
  // Limit check removed
  if (!limitCheck.allowed) return { error: limitCheck.error };

  const tenantId = await getTenantId();
  // If payment method is bank transfer and no account_id is provided, try to fetch the invoice's bank account
  let accountId = data.accountId || null;
  if (!accountId && data.paymentMethod === 'Bank Transfer') {
    const def = await sql`SELECT id FROM accounts WHERE (LOWER(type) = 'bank' OR LOWER(type) = 'bank account') AND tenant_id = ${tenantId} LIMIT 1`;
    if (def.length > 0) accountId = def[0].id;
  }

  await sql`
    INSERT INTO incomes (date, amount, description, category, payment_method, invoice_id, client_id, receipt_url, account_id, tenant_id)
    VALUES (${data.date}, ${data.amount}, ${data.description}, ${data.category}, ${data.paymentMethod}, ${data.invoiceId || null}, ${data.clientId || null}, ${data.receiptUrl || null}, ${accountId}, ${tenantId})
  `;

  await incrementLifetimeUsage(Number(tenantId), 'incomes');

  if (data.invoiceId) {
    if (data.receiptUrl) {
      try {
        const existing = await sql`SELECT id FROM invoice_payment_slips WHERE invoice_id = ${data.invoiceId} AND slip_url = ${data.receiptUrl}`;
        if (existing.length === 0) {
          await sql`
            INSERT INTO invoice_payment_slips (invoice_id, slip_url, amount, status, reviewed_at, review_note)
            VALUES (${data.invoiceId}, ${data.receiptUrl}, ${data.amount}, 'approved', CURRENT_TIMESTAMP, ${data.description || 'Income Receipt'})
          `;
        }
      } catch (err) {
        console.warn("Failed to sync slip to invoice_payment_slips:", err);
      }
    }

    try {
      const invRows = await sql`SELECT total, advance, total_due, payment_status FROM invoices WHERE invoice_id = ${data.invoiceId} AND tenant_id = ${tenantId}`;
      if (invRows.length > 0) {
        const inv = invRows[0];
        const currentDue = parseFloat(inv.total_due != null ? inv.total_due : inv.total);
        const paidAmt = parseFloat(data.amount || '0');
        const newDue = Math.max(0, currentDue - paidAmt);
        const newStatus = newDue < 0.01 ? 'fully paid' : 'partially paid';
        await sql`
          UPDATE invoices
          SET payment_status = ${newStatus},
              total_due = ${newDue}
          WHERE invoice_id = ${data.invoiceId} AND tenant_id = ${tenantId}
        `;
      }
    } catch (err) {
      console.warn("Failed to update invoice status on income creation:", err);
    }
  }

  await logSystemAction(`Created income: Recorded LKR ${data.amount} for "${data.description}"`);
}

export async function createClient(data: { name: string; email: string; company?: string | null; phone?: string | null; address?: string | null; billing_address?: string | null; tax_id?: string | null; legal_name?: string | null }): Promise<any> {
  const { error: rbacError } = await requirePermission('clients', 'insert');
  if (rbacError) throw new Error(rbacError);

  const limitCheck = await checkLimit('clients');
  if (!limitCheck.allowed) return { error: limitCheck.error };

  const tenantId = await getTenantId();
  const clientId = 'C-' + Date.now();

  const encPhone = data.phone ? encryptField(data.phone, { tenantId: tenantId || 1, table: "clients", column: "phone", recordId: clientId }) : null;
  const bidxPhone = data.phone ? blindIndex(data.phone, tenantId || 1) : null;
  const encAddress = data.address ? encryptField(data.address, { tenantId: tenantId || 1, table: "clients", column: "address", recordId: clientId }) : null;
  const encBilling = data.billing_address ? encryptField(data.billing_address, { tenantId: tenantId || 1, table: "clients", column: "billing_address", recordId: clientId }) : null;
  const encTax = data.tax_id ? encryptField(data.tax_id, { tenantId: tenantId || 1, table: "clients", column: "tax_id", recordId: clientId }) : null;
  const bidxTax = data.tax_id ? blindIndex(data.tax_id, tenantId || 1) : null;

  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS phone_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS phone_bidx VARCHAR(64)`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS address_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS billing_address_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS tax_id_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS tax_id_bidx VARCHAR(64)`.catch(() => {});

  await sql`
    INSERT INTO clients (
      id, full_name, email, company, phone, phone_enc, phone_bidx,
      address, address_enc, billing_address, billing_address_enc,
      tax_id, tax_id_enc, tax_id_bidx, active, legal_name, tenant_id
    )
    VALUES (
      ${clientId}, ${data.name}, ${data.email}, ${data.company || null},
      ${data.phone || null}, ${encPhone}, ${bidxPhone},
      ${data.address || null}, ${encAddress}, ${data.billing_address || null}, ${encBilling},
      ${data.tax_id || null}, ${encTax}, ${bidxTax}, true, ${data.legal_name || null}, ${tenantId}
    )
  `;
  await incrementLifetimeUsage(Number(tenantId), 'clients');
  await logSystemAction(`Created client: "${data.name}" (${data.email})`);
  return clientId;
}

export async function updateClient(clientId: string, data: { name?: string; email?: string; company?: string | null; phone?: string | null; address?: string | null; billing_address?: string | null; tax_id?: string | null; legal_name?: string | null }) {
  const { error: rbacError } = await requirePermission('clients', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  // Fetch current email first so we can cascade if it changes
  const existing = await sql`SELECT email, full_name FROM clients WHERE id = ${clientId} AND tenant_id = ${tenantId}`;
  if (existing.length === 0) throw new Error("Client not found");
  const oldEmail = (existing[0].email as string | null) || null;
  const clientName = existing[0].full_name || clientId;
  const newEmail = data.email !== undefined ? (data.email?.trim() || null) : oldEmail;
  const emailChanged = Boolean(
    oldEmail &&
    newEmail &&
    oldEmail.toLowerCase() !== newEmail.toLowerCase()
  );

  const encPhone = data.phone !== undefined ? (data.phone ? encryptField(data.phone, { tenantId: tenantId || 1, table: "clients", column: "phone", recordId: clientId }) : null) : undefined;
  const bidxPhone = data.phone !== undefined ? (data.phone ? blindIndex(data.phone, tenantId || 1) : null) : undefined;
  const encAddress = data.address !== undefined ? (data.address ? encryptField(data.address, { tenantId: tenantId || 1, table: "clients", column: "address", recordId: clientId }) : null) : undefined;
  const encBilling = data.billing_address !== undefined ? (data.billing_address ? encryptField(data.billing_address, { tenantId: tenantId || 1, table: "clients", column: "billing_address", recordId: clientId }) : null) : undefined;
  const encTax = data.tax_id !== undefined ? (data.tax_id ? encryptField(data.tax_id, { tenantId: tenantId || 1, table: "clients", column: "tax_id", recordId: clientId }) : null) : undefined;
  const bidxTax = data.tax_id !== undefined ? (data.tax_id ? blindIndex(data.tax_id, tenantId || 1) : null) : undefined;

  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS phone_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS phone_bidx VARCHAR(64)`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS address_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS billing_address_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS tax_id_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS tax_id_bidx VARCHAR(64)`.catch(() => {});

  // Update clients row
  await sql`
    UPDATE clients
    SET 
      full_name = COALESCE(${data.name  || null}, full_name),
      email   = ${newEmail},
      company = ${data.company ?? null},
      phone   = ${data.phone   ?? null},
      phone_enc = COALESCE(${encPhone ?? null}, phone_enc),
      phone_bidx = COALESCE(${bidxPhone ?? null}, phone_bidx),
      address = ${data.address ?? null},
      address_enc = COALESCE(${encAddress ?? null}, address_enc),
      billing_address = ${data.billing_address ?? null},
      billing_address_enc = COALESCE(${encBilling ?? null}, billing_address_enc),
      tax_id = ${data.tax_id ?? null},
      tax_id_enc = COALESCE(${encTax ?? null}, tax_id_enc),
      tax_id_bidx = COALESCE(${bidxTax ?? null}, tax_id_bidx),
      legal_name = ${data.legal_name ?? null}
    WHERE id = ${clientId} AND tenant_id = ${tenantId}
  `;

  // Cascade email change to every table that stores user_email
  if (emailChanged && oldEmail && newEmail) {
    await sql`UPDATE invoices SET user_email = ${newEmail} WHERE LOWER(user_email) = LOWER(${oldEmail}) AND tenant_id = ${tenantId}`;
  }
  await logSystemAction(`Updated client details for "${clientName}" (${clientId})`);
}

export async function deleteClient(clientId: string) {
  const { error: rbacError } = await requirePermission('clients', 'delete');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  const existing = await sql`SELECT full_name FROM clients WHERE id = ${clientId} AND tenant_id = ${tenantId}`;
  const clientName = existing[0]?.full_name || clientId;
  await sql`DELETE FROM clients WHERE id = ${clientId} AND tenant_id = ${tenantId}`;
  await logSystemAction(`Deleted client: "${clientName}" (${clientId})`);
}

export async function updateIncome(id: number, data: any) {
  const { error: rbacError } = await requirePermission('incomes', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  let accountId = data.accountId || null;
  if (!accountId && data.paymentMethod === 'Bank Transfer') {
    const def = await sql`SELECT id FROM accounts WHERE (LOWER(type) = 'bank' OR LOWER(type) = 'bank account') AND tenant_id = ${tenantId} LIMIT 1`;
    if (def.length > 0) accountId = def[0].id;
  }

  await sql`
    UPDATE incomes 
    SET date = ${data.date}, amount = ${data.amount}, description = ${data.description}, category = ${data.category}, payment_method = ${data.paymentMethod}, invoice_id = ${data.invoiceId || null}, client_id = ${data.clientId || null}, receipt_url = ${data.receiptUrl || null}, account_id = ${accountId}
    WHERE id = ${id} AND tenant_id = ${tenantId}
  `;

  if (data.invoiceId && data.receiptUrl) {
    try {
      const existingSlip = await sql`SELECT id FROM invoice_payment_slips WHERE invoice_id = ${data.invoiceId} AND slip_url = ${data.receiptUrl}`;
      if (existingSlip.length === 0) {
        await sql`
          INSERT INTO invoice_payment_slips (invoice_id, slip_url, amount, status, reviewed_at, review_note)
          VALUES (${data.invoiceId}, ${data.receiptUrl}, ${data.amount}, 'approved', CURRENT_TIMESTAMP, ${data.description || 'Income Receipt'})
        `;
      }
    } catch (err) {
      console.warn("Failed to sync slip on updateIncome:", err);
    }
  }

  await logSystemAction(`Updated income ID ${id}: recorded LKR ${data.amount} for "${data.description}"`);
}

export async function deleteIncome(id: number) {
  const { error: rbacError } = await requirePermission('incomes', 'delete');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  let incomeDesc = "";
  let incomeAmount = 0;
  try {
    // 1. Fetch the income record details before deleting
    const incomeRows = await sql`
      SELECT invoice_id, amount, description
      FROM incomes
      WHERE id = ${id} AND tenant_id = ${tenantId}
    `;
    
    if (incomeRows.length > 0) {
      incomeDesc = incomeRows[0].description || "";
      incomeAmount = parseFloat(incomeRows[0].amount || "0");
    }

    if (incomeRows.length > 0 && incomeRows[0].invoice_id) {
      const income = incomeRows[0];
      const invoiceId = income.invoice_id;
      const deletedAmount = parseFloat(income.amount);
      const isAdvance = income.description?.toLowerCase().includes("advance");

      // 2. Fetch the corresponding invoice
      const invoiceRows = await sql`
        SELECT total, advance, total_due
        FROM invoices
        WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
      `;

      if (invoiceRows.length > 0) {
        const invoice = invoiceRows[0];
        const totalAmount = parseFloat(invoice.total);
        const currentAdvance = parseFloat(invoice.advance || '0');
        const currentTotalDue = parseFloat(invoice.total_due != null ? invoice.total_due : invoice.total);

        let newAdvance = currentAdvance;
        let newTotalDue = currentTotalDue;

        if (isAdvance) {
          newAdvance = Math.max(0, currentAdvance - deletedAmount);
          newTotalDue = Math.max(0, totalAmount - newAdvance);
        } else {
          newTotalDue = Math.min(totalAmount, currentTotalDue + deletedAmount);
        }

        // Determine new status
        let newStatus = 'unpaid';
        if (newTotalDue < 0.01) {
          newStatus = 'fully paid';
        } else if (newTotalDue < totalAmount) {
          if (newAdvance > 0) {
            newStatus = 'advance-paid';
          } else {
            newStatus = 'partially paid';
          }
        }

        // Update invoice fields
        await sql`
          UPDATE invoices
          SET payment_status = ${newStatus},
              advance = ${newAdvance},
              total_due = ${newTotalDue}
          WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
        `;
      }
    }
  } catch (e) {
    console.error("Failed to update invoice balance upon income deletion:", e);
  }

  // 3. Delete the income record
  await sql`DELETE FROM incomes WHERE id = ${id} AND tenant_id = ${tenantId}`;
  await logSystemAction(`Deleted income record: "LKR ${incomeAmount}" for "${incomeDesc}" (ID: ${id})`);
}

// -- EXPENSES --
export async function getExpenses(startDate?: string, endDate?: string) {
  await processRecurringExpenses();
  const start = startDate || '1970-01-01';
  const end = endDate || '2099-12-31';

  const tenantId = await getTenantId();
  if (!tenantId) {
    return {
      thisMonth: 0,
      lastMonth: 0,
      ytd: 0,
      items: []
    };
  }

  const { role } = await getUserContext();
  if (role && (role.toLowerCase() === 'cashier' || await isCashierOnlyUser(role, Number(tenantId)))) {
    return {
      thisMonth: 0,
      lastMonth: 0,
      ytd: 0,
      items: []
    };
  }

  const [statsThisMonth, statsLastMonth, statsYtd, totalCountRows, rows] = await Promise.all([
    sql`SELECT SUM(amount) as total FROM expenses WHERE tenant_id = ${tenantId} AND date_trunc('month', date) = date_trunc('month', current_date)`,
    sql`SELECT SUM(amount) as total FROM expenses WHERE tenant_id = ${tenantId} AND date_trunc('month', date) = date_trunc('month', current_date - interval '1 month')`,
    sql`SELECT SUM(amount) as total FROM expenses WHERE tenant_id = ${tenantId} AND date_trunc('year', date) = date_trunc('year', current_date)`,
    sql`SELECT COUNT(*)::int as count FROM expenses WHERE tenant_id = ${tenantId}`,
    sql`
      SELECT id, date, TO_CHAR(date, 'YYYY-MM-DD') as "rawDate", amount, description as desc, category, payment_method as "paidVia", receipt_url as "receiptUrl", account_id as "accountId", created_at
      FROM expenses
      WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp
      ORDER BY date DESC, created_at DESC, id DESC
    `
  ]);

  return {
    thisMonth: parseFloat(statsThisMonth[0]?.total || 0),
    lastMonth: parseFloat(statsLastMonth[0]?.total || 0),
    ytd: parseFloat(statsYtd[0]?.total || 0),
    totalCount: parseInt(totalCountRows[0]?.count || 0, 10),
    items: rows.map(r => ({
      ...r,
      rawDate: r.rawDate,
      created_at: r.created_at,
      date: new Date(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      amount: parseFloat(r.amount)
    }))
  };
}

export async function createExpense(data: any) {
  const { error: rbacError } = await requirePermission('expenses', 'insert');
  if (rbacError) throw new Error(rbacError);

  const limitCheck = await checkLimit('expenses');
  if (!limitCheck.allowed) return { error: limitCheck.error };

  const tenantId = await getTenantId();
  let accountId = data.accountId || null;
  if (!accountId && data.paymentMethod === 'Bank Transfer') {
    const def = await sql`SELECT id FROM accounts WHERE (LOWER(type) = 'bank' OR LOWER(type) = 'bank account') AND tenant_id = ${tenantId} LIMIT 1`;
    if (def.length > 0) accountId = def[0].id;
  }
  await sql`
    INSERT INTO expenses (date, amount, description, category, payment_method, receipt_url, account_id, tenant_id)
    VALUES (${data.date}, ${data.amount}, ${data.description}, ${data.category}, ${data.paymentMethod}, ${data.receiptUrl || null}, ${accountId}, ${tenantId})
  `;
  await incrementLifetimeUsage(Number(tenantId), 'expenses');

  if (data.isScheduled) {
    let nextDate = new Date(data.date);
    if (data.frequency === 'weekly') {
      nextDate.setDate(nextDate.getDate() + 7);
    } else if (data.frequency === 'monthly') {
      nextDate.setMonth(nextDate.getMonth() + 1);
    } else if (data.frequency === 'yearly') {
      nextDate.setFullYear(nextDate.getFullYear() + 1);
    }
    const scheduledAccountId = data.scheduledAccountId !== undefined && data.scheduledAccountId !== ''
      ? (data.scheduledAccountId ? parseInt(data.scheduledAccountId, 10) : null)
      : accountId;
    await ensureScheduledExpensesTable();
    await sql`
      INSERT INTO scheduled_expenses (title, amount, category, frequency, next_due_date, payment_method, account_id, status, tenant_id)
      VALUES (${data.description}, ${data.amount}, ${data.category}, ${data.frequency}, ${nextDate.toISOString().split('T')[0]}, ${data.paymentMethod}, ${scheduledAccountId}, 'active', ${tenantId})
    `;
  }
  await logSystemAction(`Created expense: Recorded LKR ${data.amount} for "${data.description}"`);
}

export async function updateExpense(id: number, data: any) {
  const { error: rbacError } = await requirePermission('expenses', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  let accountId = data.accountId || null;
  if (!accountId && data.paymentMethod === 'Bank Transfer') {
    const def = await sql`SELECT id FROM accounts WHERE (LOWER(type) = 'bank' OR LOWER(type) = 'bank account') AND tenant_id = ${tenantId} LIMIT 1`;
    if (def.length > 0) accountId = def[0].id;
  }
  await sql`
    UPDATE expenses 
    SET date = ${data.date}, amount = ${data.amount}, description = ${data.description}, category = ${data.category}, payment_method = ${data.paymentMethod}, receipt_url = ${data.receiptUrl || null}, account_id = ${accountId}
    WHERE id = ${id} AND tenant_id = ${tenantId}
  `;
  await logSystemAction(`Updated expense ID ${id}: recorded LKR ${data.amount} for "${data.description}"`);
}

export async function deleteExpense(id: number) {
  const { error: rbacError } = await requirePermission('expenses', 'delete');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();

  let expDesc = "";
  let expAmount = 0;
  try {
    const existing = await sql`SELECT description, amount FROM expenses WHERE id = ${id} AND tenant_id = ${tenantId}`;
    if (existing.length > 0) {
      expDesc = existing[0].description || "";
      expAmount = parseFloat(existing[0].amount || "0");
    }
  } catch (e) {}

  await sql`DELETE FROM expenses WHERE id = ${id} AND tenant_id = ${tenantId}`;
  await logSystemAction(`Deleted expense record: "LKR ${expAmount}" for "${expDesc}" (ID: ${id})`);
}

let scheduledExpensesTableChecked = false;
async function ensureScheduledExpensesTable() {
  if (scheduledExpensesTableChecked) return;
  scheduledExpensesTableChecked = true;
  try {
    const probe = await sql`SELECT to_regclass('public.scheduled_expenses') IS NOT NULL AS exists`;
    if (probe[0]?.exists) return;
    await sql`
      CREATE TABLE IF NOT EXISTS scheduled_expenses (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        amount DECIMAL(10, 2) NOT NULL,
        category VARCHAR(255) NOT NULL,
        frequency VARCHAR(50) NOT NULL,
        next_due_date DATE NOT NULL,
        payment_method VARCHAR(255),
        status VARCHAR(50) DEFAULT 'active',
        tenant_id INTEGER,
        account_id INTEGER
      )
    `;
  } catch (e) {
    console.error("Failed to ensure scheduled expenses table:", e);
  }
}

export async function processRecurringExpenses(): Promise<Array<{ id: number; title: string; amount: number; date: string }>> {
  const { error: rbacError } = await requirePermission('expenses', 'delete');
  if (rbacError) return []; // Skip automatic processing if user lacks write access

  const tenantId = await getTenantId();
  if (!tenantId) return [];

  await ensureScheduledExpensesTable();
  const newlyLogged: Array<{ id: number; title: string; amount: number; date: string }> = [];

  try {
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];

    const rows = await sql`
      SELECT id, title, amount, category, frequency, next_due_date, payment_method, account_id
      FROM scheduled_expenses
      WHERE status = 'active' AND next_due_date <= ${todayStr} AND tenant_id = ${tenantId}
    `;

    for (const item of rows) {
      let nextDate = new Date(item.next_due_date);
      while (nextDate.toISOString().split('T')[0] <= todayStr) {
        const occurrenceDate = nextDate.toISOString().split('T')[0];

        // 1. Insert into actual expenses
        await sql`
          INSERT INTO expenses (date, amount, description, category, payment_method, account_id, tenant_id)
          VALUES (${occurrenceDate}, ${item.amount}, ${item.title + ' (Recurring)'}, ${item.category}, ${item.payment_method}, ${item.account_id || null}, ${tenantId})
        `;

        newlyLogged.push({
          id: item.id,
          title: item.title,
          amount: Number(item.amount),
          date: occurrenceDate,
        });

        // 2. Roll date forward
        if (item.frequency === 'weekly') {
          nextDate.setDate(nextDate.getDate() + 7);
        } else if (item.frequency === 'monthly') {
          nextDate.setMonth(nextDate.getMonth() + 1);
        } else if (item.frequency === 'yearly') {
          nextDate.setFullYear(nextDate.getFullYear() + 1);
        } else {
          break;
        }
      }

      // 3. Update next due date in db
      await sql`
        UPDATE scheduled_expenses
        SET next_due_date = ${nextDate.toISOString().split('T')[0]}
        WHERE id = ${item.id} AND tenant_id = ${tenantId}
      `;
    }
  } catch (e) {
    console.error("Failed to process recurring expenses:", e);
  }

  return newlyLogged;
}

export async function checkAndProcessRecurringExpenses() {
  return await processRecurringExpenses();
}

export async function getScheduledExpenses() {
  const tenantId = await getTenantId();
  if (!tenantId) return [];

  await ensureScheduledExpensesTable();
  try {
    const rows = await sql`
      SELECT 
        s.id, 
        s.title, 
        s.amount, 
        s.category, 
        s.frequency, 
        s.next_due_date, 
        s.payment_method as "paymentMethod", 
        s.status,
        s.account_id as "accountId",
        a.name as "accountName",
        a.bank_name as "bankName"
      FROM scheduled_expenses s
      LEFT JOIN accounts a ON a.id = s.account_id AND a.tenant_id = ${tenantId}
      WHERE s.tenant_id = ${tenantId}
      ORDER BY s.next_due_date ASC
    `;
    return rows.map((r: any) => {
      let dueStr = '';
      if (r.next_due_date) {
        if (typeof r.next_due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.next_due_date)) {
          dueStr = r.next_due_date;
        } else {
          const dObj = new Date(r.next_due_date);
          if (!isNaN(dObj.getTime())) {
            dueStr = `${dObj.getFullYear()}-${String(dObj.getMonth() + 1).padStart(2, '0')}-${String(dObj.getDate()).padStart(2, '0')}`;
          }
        }
      }
      return {
        ...r,
        amount: parseFloat(r.amount),
        next_due_date: dueStr,
        accountId: r.accountId ? String(r.accountId) : '',
        accountName: r.accountName || '',
        bankName: r.bankName || ''
      };
    });
  } catch (error) {
    console.error("Failed to get scheduled expenses:", error);
    throw new Error("Failed to retrieve scheduled expenses.");
  }
}

export async function createScheduledExpense(data: any) {
  const { error: rbacError } = await requirePermission('expenses', 'insert');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  await ensureScheduledExpensesTable();
  const accountId = data.accountId ? parseInt(data.accountId, 10) : null;
  await sql`
    INSERT INTO scheduled_expenses (title, amount, category, frequency, next_due_date, payment_method, account_id, status, tenant_id)
    VALUES (${data.title}, ${data.amount}, ${data.category}, ${data.frequency}, ${data.next_due_date}, ${data.paymentMethod || 'Bank Transfer'}, ${accountId}, ${data.status || 'active'}, ${tenantId})
  `;
  await logSystemAction(`Created scheduled expense: "${data.title}" (${data.frequency}) - LKR ${data.amount}`);
}

export async function updateScheduledExpense(id: number, data: any) {
  const { error: rbacError } = await requirePermission('expenses', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  await ensureScheduledExpensesTable();
  const accountId = data.accountId ? parseInt(data.accountId, 10) : null;
  await sql`
    UPDATE scheduled_expenses
    SET title = ${data.title}, 
        amount = ${data.amount}, 
        category = ${data.category}, 
        frequency = ${data.frequency}, 
        next_due_date = ${data.next_due_date}, 
        payment_method = ${data.paymentMethod}, 
        account_id = ${accountId}, 
        status = ${data.status || 'active'}
    WHERE id = ${id} AND tenant_id = ${tenantId}
  `;
  await logSystemAction(`Updated scheduled expense ID ${id}: "${data.title}" - LKR ${data.amount}`);
}

export async function deleteScheduledExpense(id: number) {
  const { error: rbacError } = await requirePermission('expenses', 'delete');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  await ensureScheduledExpensesTable();
  await sql`DELETE FROM scheduled_expenses WHERE id = ${id} AND tenant_id = ${tenantId}`;
  await logSystemAction(`Deleted scheduled expense ID ${id}`);
}

export async function payScheduledExpense(id: number) {
  const { error: rbacError } = await requirePermission('expenses', 'insert');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  await ensureScheduledExpensesTable();
  const rows = await sql`
    SELECT * FROM scheduled_expenses WHERE id = ${id} AND tenant_id = ${tenantId}
  `;
  if (rows.length === 0) return;
  const item = rows[0];

  // 1. Insert into actual expenses
  await sql`
    INSERT INTO expenses (date, amount, description, category, payment_method, account_id, tenant_id)
    VALUES (CURRENT_DATE, ${item.amount}, ${item.title + ' (Scheduled Payment)'}, ${item.category}, ${item.payment_method}, ${item.account_id || null}, ${tenantId})
  `;

  // 2. Roll date forward
  let nextDate = new Date(item.next_due_date);
  if (item.frequency === 'weekly') {
    nextDate.setDate(nextDate.getDate() + 7);
    await sql`
      UPDATE scheduled_expenses
      SET next_due_date = ${nextDate.toISOString().split('T')[0]}
      WHERE id = ${id} AND tenant_id = ${tenantId}
    `;
  } else if (item.frequency === 'monthly') {
    nextDate.setMonth(nextDate.getMonth() + 1);
    await sql`
      UPDATE scheduled_expenses
      SET next_due_date = ${nextDate.toISOString().split('T')[0]}
      WHERE id = ${id} AND tenant_id = ${tenantId}
    `;
  } else if (item.frequency === 'yearly') {
    nextDate.setFullYear(nextDate.getFullYear() + 1);
    await sql`
      UPDATE scheduled_expenses
      SET next_due_date = ${nextDate.toISOString().split('T')[0]}
      WHERE id = ${id} AND tenant_id = ${tenantId}
    `;
  } else {
    await sql`
      DELETE FROM scheduled_expenses WHERE id = ${id} AND tenant_id = ${tenantId}
    `;
  }
}

// -- INVOICES --
export async function getInvoices() {
  const tenantId = await getTenantId();
  if (!tenantId) return { invoices: [], items: [], totalIssued: 0, totalRevenue: 0, totalOutstanding: 0, paid: 0, pending: 0, totalDue: 0 };

  const { role } = await getUserContext();
  if (role && (role.toLowerCase() === 'cashier' || await isCashierOnlyUser(role, Number(tenantId)))) {
    return { invoices: [], items: [], totalIssued: 0, totalRevenue: 0, totalOutstanding: 0, paid: 0, pending: 0, totalDue: 0 };
  }

  const [totalIssuedCount, rows, nonAdvancePaymentsRows] = await Promise.all([
    sql`SELECT COUNT(*) as count FROM invoices WHERE tenant_id = ${tenantId}`,
    sql`
      WITH client_by_id AS (
        SELECT id::text AS id_text, full_name
        FROM clients
        WHERE tenant_id = ${tenantId}
      ),
      client_by_email AS (
        SELECT DISTINCT ON (LOWER(email)) LOWER(email) AS lower_email, full_name
        FROM clients
        WHERE tenant_id = ${tenantId} AND email IS NOT NULL AND email != ''
        ORDER BY LOWER(email), id ASC
      )
      SELECT 
        i.invoice_id as id, 
        i.user_email as client_email, 
        COALESCE(c_id.full_name, c_em.full_name, i.user_email, 'Client') as client_name, 
        i.project_name as service, i.subtotal, i.total, i.discount, i.advance, i.tax_rate, i.total_due, i.date as due_date, i.payment_status as status, i.legal_name, i.created_at, i.bank_account_id, i.category,
        po.id as pos_order_id,
        po.order_number as pos_order_number
      FROM invoices i
      LEFT JOIN pos_orders po ON po.invoice_id = i.invoice_id AND po.tenant_id = ${tenantId}
      LEFT JOIN client_by_id c_id ON i.client_id IS NOT NULL AND c_id.id_text = i.client_id::text
      LEFT JOIN client_by_email c_em ON c_id.id_text IS NULL AND i.user_email IS NOT NULL AND c_em.lower_email = LOWER(i.user_email)
      WHERE i.tenant_id = ${tenantId}
      ORDER BY i.date DESC, i.created_at DESC
    `,
    sql`
      SELECT invoice_id, SUM(amount) as paid_sum
      FROM incomes
      WHERE tenant_id = ${tenantId} AND invoice_id IS NOT NULL AND LOWER(description) NOT LIKE 'advance:%' AND LOWER(description) NOT LIKE 'advance payment%'
      GROUP BY invoice_id
    `
  ]);
  
  const paymentsMap: Record<string, number> = {};
  nonAdvancePaymentsRows.forEach((p: any) => {
    paymentsMap[p.invoice_id] = parseFloat(p.paid_sum || '0');
  });

  let paidCount = 0;
  let pendingCount = 0;
  let computedTotalDueSum = 0;

  const items = rows.map(r => {
    const subtotal = parseFloat(r.subtotal || 0);
    const discount = parseFloat(r.discount || 0);
    const advance = parseFloat(r.advance || 0);
    const taxRate = parseFloat(r.tax_rate || 0);
    const taxAmount = subtotal * (taxRate / 100);
    const totalVal = parseFloat(r.total != null ? r.total : (subtotal + taxAmount - discount));
    const nonAdvanceVal = paymentsMap[r.id] || 0;

    const calculatedTotalDue = Math.max(0, totalVal - advance - nonAdvanceVal);

    let status = r.status;
    const isCancelledOrRefunded = ['cancelled', 'canceled', 'refunded', 'voided'].includes(String(r.status || '').toLowerCase());
    if (!isCancelledOrRefunded && calculatedTotalDue < 0.01) {
      status = 'fully paid';
    }

    if (isCancelledOrRefunded) {
      // Cancelled, refunded, or voided invoices do not count towards active paid or pending revenue totals
    } else if (status === 'fully paid' || status === 'paid') {
      paidCount++;
    } else {
      pendingCount++;
      computedTotalDueSum += calculatedTotalDue;
    }

    const isPos = Boolean(r.pos_order_id || r.pos_order_number || r.category === 'POS' || (r.service && String(r.service).startsWith('POS Sale')));
    const posOrderNum = r.pos_order_number || (isPos && r.service ? String(r.service).replace(/^POS Sale:\s*/, '') : null);

    return {
      id: r.id,
      isPos,
      posOrderNumber: posOrderNum,
      created_at: r.created_at,
      client: r.client_name || r.client_email?.split('@')[0] || 'Unknown',
      clientEmail: r.client_email || '',
      client_email: r.client_email || '',
      legalName: r.legal_name || '',
      service: r.service,
      amount: totalVal,
      total_due: isCancelledOrRefunded ? 0 : calculatedTotalDue,
      due: r.due_date ? new Date(r.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Colombo' }) : '-',
      status: status,
      bank_account_id: r.bank_account_id ? Number(r.bank_account_id) : null,
      
      overdue: !isCancelledOrRefunded && (r.status === 'overdue' || (r.due_date && new Date(r.due_date) < new Date() && status !== 'paid' && status !== 'fully paid'))
    };
  });

  return {
    totalIssued: parseInt(totalIssuedCount[0]?.count || '0'),
    paid: paidCount,
    pending: pendingCount,
    totalDue: computedTotalDueSum,
    items: items
  };
}

export async function deleteInvoice(id: string) {
  const { error: rbacError } = await requirePermission('invoices', 'delete');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  let projectName = "";
  try {
    const existing = await sql`SELECT project_name FROM invoices WHERE invoice_id = ${id} AND tenant_id = ${tenantId}`;
    if (existing.length > 0) {
      projectName = existing[0].project_name || "";
    }
  } catch (e) {}

  await sql`
    UPDATE quotations
    SET linked_invoice_id = NULL,
        status = 'draft',
        project_confirmed = false
    WHERE linked_invoice_id = ${id} AND tenant_id = ${tenantId}
  `;

  // If this invoice had a linked POS order, void it and restore stock
  try {
    const posOrders = await sql`SELECT id, order_number, status FROM pos_orders WHERE invoice_id = ${id} AND tenant_id = ${tenantId}`;
    for (const po of posOrders) {
      if (po.status !== 'voided') {
        const { voidPosOrderAction } = await import('@/app/(dashboard)/pos/actions/sales');
        await voidPosOrderAction(po.id, 'Voided via invoice deletion').catch(() => {});
      }
    }
  } catch (e) {
    console.warn("Error voiding linked POS order on invoice delete:", e);
  }

  await sql`DELETE FROM invoice_items WHERE invoice_id = ${id} AND tenant_id = ${tenantId}`;
  await sql`DELETE FROM incomes WHERE invoice_id = ${id} AND tenant_id = ${tenantId}`;
  await sql`DELETE FROM invoices WHERE invoice_id = ${id} AND tenant_id = ${tenantId}`;
  
  await logSystemAction(`Deleted invoice: "${projectName}" (${id})`);

  try {
    revalidatePath('/user/invoices');
    revalidatePath('/user/income');
    revalidatePath('/user/dashboard');
    revalidatePath('/user/accounts');
    revalidatePath('/user/reports');
    revalidatePath('/pos');
    revalidatePath('/user/stock');
    revalidatePath('/user/inventory');
  } catch (e) {
    console.warn("revalidatePath error:", e);
  }
}

export async function getInvoiceByIdAdmin(invoiceId: string) {
  const tenantId = await getTenantId();
  // Join with clients and bank_accs to get client name + billing address + phone + email + bank account
  const result = await sql`
    SELECT
      i.invoice_id,
      i.user_email,
      i.client_id,
      i.project_name,
      i.date,
      i.currency,
      i.category,
      i.subtotal,
      i.discount,
      i.total,
      i.advance,
      i.total_due,
      i.work_status,
      i.payment_status,
      i.bank_account_id,
      i.tax_rate,
      COALESCE(i.legal_name, ac.legal_name, ac.company, ac.full_name, ac.name, i.user_email) as legal_name,
      i.bank_slip,
      i.layout_id,
      i.custom_field_values,
      i.layout_snapshot,
      COALESCE(il.name, def_il.name) as layout_name,
      COALESCE(i.layout_snapshot, il.definition, def_il.definition) as active_layout_definition,
      COALESCE(ac.full_name, ac.name, ac.company, i.legal_name, i.user_email) as client_name,
      COALESCE(ac.billing_address, ac.address) as billing_address,
      COALESCE(ac.address, ac.billing_address) as client_address,
      ac.email as client_email,
      ac.phone as client_phone,
      ac.phone_enc as client_phone_enc,
      ac.address_enc as client_address_enc,
      ac.billing_address_enc as client_billing_address_enc,
      ac.company as client_company,
      ac.tax_id as client_tax_id,
      ac.tax_id_enc as client_tax_id_enc,
      ac.id as client_record_id,
      ba.name as bank_acc_name,
      ba.account_number as bank_acc_number,
      ba.bank_name as bank_acc_bank,
      ba.branch as bank_acc_branch
    FROM invoices i
    LEFT JOIN clients ac ON (
      (i.client_id IS NOT NULL AND (ac.id = i.client_id OR ac.id::text = i.client_id::text))
      OR (i.user_email IS NOT NULL AND LOWER(ac.email) = LOWER(i.user_email))
    ) AND ac.tenant_id = ${tenantId}
    LEFT JOIN accounts ba ON COALESCE(i.bank_account_id, (SELECT id FROM accounts WHERE (LOWER(type) = 'bank' OR LOWER(type) = 'bank account') AND tenant_id = ${tenantId} LIMIT 1)) = ba.id
    LEFT JOIN invoice_layouts il ON i.layout_id = il.id
    LEFT JOIN LATERAL (
      SELECT name, definition FROM invoice_layouts 
      WHERE tenant_id = ${tenantId} 
        AND is_active = true 
        AND (document_type = 'invoice' OR document_type = 'all' OR document_type = 'both')
      ORDER BY
        CASE
          WHEN document_type = 'invoice' THEN 1
          WHEN document_type = 'all' THEN 2
          ELSE 3
        END
      LIMIT 1
    ) def_il ON true
    WHERE i.invoice_id = ${invoiceId} AND i.tenant_id = ${tenantId}
  `;

  if (result.length === 0) return null;
  const invoice = result[0];

  if (invoice.client_phone_enc) {
    try {
      invoice.client_phone = decryptField(invoice.client_phone_enc, {
        tenantId: tenantId || 1,
        table: "clients",
        column: "phone",
        recordId: invoice.client_record_id,
      });
    } catch {}
  }
  if (invoice.client_billing_address_enc) {
    try {
      invoice.billing_address = decryptField(invoice.client_billing_address_enc, {
        tenantId: tenantId || 1,
        table: "clients",
        column: "billing_address",
        recordId: invoice.client_record_id,
      });
    } catch {}
  }
  if (invoice.client_address_enc) {
    try {
      invoice.client_address = decryptField(invoice.client_address_enc, {
        tenantId: tenantId || 1,
        table: "clients",
        column: "address",
        recordId: invoice.client_record_id,
      });
    } catch {}
  }
  if (invoice.client_tax_id_enc) {
    try {
      invoice.client_tax_id = decryptField(invoice.client_tax_id_enc, {
        tenantId: tenantId || 1,
        table: "clients",
        column: "tax_id",
        recordId: invoice.client_record_id,
      });
    } catch {}
  }

  const itemsResult = await sql`
    SELECT description, price, total, quantity 
    FROM invoice_items 
    WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    ORDER BY id ASC
  `;

  const payments = await sql`
    SELECT id, date, amount, payment_method, description, receipt_url, created_at
    FROM incomes
    WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    ORDER BY date DESC, created_at DESC, id DESC
  `;

  const slipRows = await sql`
    SELECT id, slip_url, amount, status, uploaded_at, review_note
    FROM invoice_payment_slips
    WHERE invoice_id = ${invoiceId}
    ORDER BY uploaded_at DESC, id DESC
  `;

  invoice.items = itemsResult;
  invoice.payments = payments.map(p => ({
    id: p.id,
    date: new Date(p.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Colombo' }),
    amount: parseFloat(p.amount),
    method: p.payment_method,
    description: p.description,
    receipt_url: p.receipt_url
  }));

  const mappedSlips = slipRows.map(s => ({
    id: s.id,
    url: s.slip_url,
    amount: parseFloat(s.amount),
    status: s.status,
    uploaded_at: s.uploaded_at,
    review_note: s.review_note
  }));

  for (const inc of payments) {
    if (inc.receipt_url && !mappedSlips.some(s => s.url === inc.receipt_url)) {
      mappedSlips.push({
        id: `income-${inc.id}`,
        url: inc.receipt_url,
        amount: parseFloat(inc.amount || 0),
        status: 'approved',
        uploaded_at: inc.created_at || inc.date || null,
        review_note: inc.description || 'Income Receipt'
      });
    }
  }

  const advanceVal  = parseFloat(invoice.advance || 0);
  const subtotalVal = parseFloat(invoice.subtotal || 0);
  const discountVal = parseFloat(invoice.discount || 0);
  const taxRateVal  = parseFloat(invoice.tax_rate || 0);
  const taxAmountVal = subtotalVal * (taxRateVal / 100);
  const totalVal    = parseFloat(invoice.total || (subtotalVal + taxAmountVal - discountVal));

  if (invoice.bank_slip && !mappedSlips.some(s => s.url === invoice.bank_slip)) {
    mappedSlips.push({
      id: 'legacy',
      url: invoice.bank_slip,
      amount: advanceVal > 0 ? advanceVal : totalVal,
      status: invoice.payment_status === 'on review' ? 'pending' : (invoice.payment_status === 'fully paid' || invoice.payment_status === 'advance-paid' ? 'approved' : 'pending'),
      uploaded_at: invoice.date || null,
      review_note: 'Bank Slip'
    });
  }

  invoice.payment_slips = mappedSlips;

  const nonAdvancePayments = (invoice.payments || [])
    .filter((p: any) => !String(p.description || '').toLowerCase().startsWith('advance'))
    .reduce((sum: number, p: any) => sum + (parseFloat(p.amount) || 0), 0);

  const calculatedTotalDue = Math.max(0, totalVal - advanceVal - nonAdvancePayments);
  invoice.total_due = calculatedTotalDue;
  invoice.payments_total = nonAdvancePayments;

  // Normalize JSON fields
  try {
    if (typeof invoice.custom_field_values === 'string') {
      invoice.custom_field_values = JSON.parse(invoice.custom_field_values);
    }
    if (!invoice.custom_field_values || typeof invoice.custom_field_values !== 'object') {
      invoice.custom_field_values = {};
    }
  } catch {
    invoice.custom_field_values = {};
  }

  try {
    if (typeof invoice.layout_snapshot === 'string') {
      invoice.layout_snapshot = JSON.parse(invoice.layout_snapshot);
    }
  } catch {
    invoice.layout_snapshot = null;
  }

  try {
    if (typeof invoice.active_layout_definition === 'string') {
      invoice.active_layout_definition = JSON.parse(invoice.active_layout_definition);
    }
  } catch {
    invoice.active_layout_definition = null;
  }

  try {
    const posOrders = await sql`
      SELECT * FROM pos_orders WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId} LIMIT 1
    `;
    if (posOrders.length > 0) {
      const po = posOrders[0];
      invoice.is_pos = true;
      let parsedItems = [];
      if (Array.isArray(po.items_json)) {
        parsedItems = po.items_json;
      } else if (typeof po.items_json === 'string') {
        try { parsedItems = JSON.parse(po.items_json); } catch {}
      }
      if (parsedItems.length === 0 && itemsResult.length > 0) {
        parsedItems = itemsResult.map((it: any) => ({
          name: it.description,
          price: parseFloat(it.price || 0),
          quantity: parseFloat(it.quantity || 1),
        }));
      }
      invoice.pos_order = {
        ...po,
        items: parsedItems,
        subtotal: parseFloat(po.subtotal || invoice.subtotal || 0),
        discount_amount: parseFloat(po.discount_amount || invoice.discount || 0),
        tax_amount: parseFloat(po.tax_amount || 0),
        total_amount: parseFloat(po.total_amount || invoice.total || 0),
        amount_tendered: parseFloat(po.amount_tendered || po.total_amount || invoice.total || 0),
        change_returned: parseFloat(po.change_returned || 0),
      };
    } else if (invoice.category === 'POS' || (invoice.project_name && String(invoice.project_name).startsWith('POS Sale'))) {
      invoice.is_pos = true;
      invoice.pos_order = {
        order_number: invoice.project_name?.replace(/^POS Sale:\s*/, '') || invoice.invoice_id,
        items: itemsResult.map((it: any) => ({
          name: it.description,
          price: parseFloat(it.price || 0),
          quantity: parseFloat(it.quantity || 1),
        })),
        subtotal: parseFloat(invoice.subtotal || 0),
        discount_amount: parseFloat(invoice.discount || 0),
        tax_amount: (parseFloat(invoice.subtotal || 0) * (parseFloat(invoice.tax_rate || 0) / 100)),
        total_amount: parseFloat(invoice.total || 0),
        payment_method: payments[0]?.method || payments[0]?.payment_method || 'Cash',
        amount_tendered: parseFloat(invoice.total || 0),
        change_returned: 0,
        customer_name: invoice.legal_name || invoice.client_name || 'Walk-in Customer',
        customer_phone: invoice.client_phone || null,
        user_name: 'Cashier',
        created_at: invoice.created_at || invoice.date,
      };
    } else {
      invoice.is_pos = false;
      invoice.pos_order = null;
    }
  } catch {
    invoice.is_pos = false;
    invoice.pos_order = null;
  }

  return invoice;
}

// -- CLIENTS --
export async function getClients() {
  const tenantId = await getTenantId();

  const rows = await sql`
    WITH tenant_invoices AS (
      SELECT i.ctid AS row_tid, i.client_id, LOWER(i.user_email) AS lower_email
      FROM invoices i
      WHERE i.tenant_id = ${tenantId}
    ),
    inv_pairs AS (
      SELECT c.id AS cid, i.row_tid
      FROM clients c
      JOIN tenant_invoices i ON i.client_id = c.id
      WHERE c.tenant_id = ${tenantId}
      UNION
      SELECT c.id AS cid, i.row_tid
      FROM clients c
      JOIN tenant_invoices i ON c.email IS NOT NULL AND i.lower_email = LOWER(c.email)
      WHERE c.tenant_id = ${tenantId}
    ),
    inv_counts AS (
      SELECT cid, COUNT(*) AS inv_count
      FROM inv_pairs
      GROUP BY cid
    ),
    inc_stats AS (
      SELECT client_id, COALESCE(SUM(amount), 0) AS revenue, COUNT(*) AS income_count
      FROM incomes
      WHERE tenant_id = ${tenantId} AND client_id IS NOT NULL
      GROUP BY client_id
    )
    SELECT c.id,
           c.full_name as name,
           c.email,
           c.active,
           c.company,
           c.phone,
           c.phone_enc,
           c.address,
           c.address_enc,
           c.billing_address,
           c.billing_address_enc,
           c.tax_id,
           c.tax_id_enc,
           c.legal_name,
           COALESCE(inv.inv_count, 0) as invoices,
           COALESCE(inc.revenue, 0) as revenue,
           COALESCE(inc.income_count, 0) as income_count,
           COALESCE(inv.inv_count, 0) as project_count
    FROM clients c
    LEFT JOIN inv_counts inv ON inv.cid = c.id
    LEFT JOIN inc_stats inc ON inc.client_id = c.id
    WHERE c.tenant_id = ${tenantId}
    ORDER BY c.id DESC
  `;

  const clients = await Promise.all(
    rows.map(async (r: any) => {
      let imageUrl: string | null = null;
      if (r.email) {
        imageUrl = getGravatarUrl(r.email.trim());
      }

      let resolvedPhone = r.phone;
      if (r.phone_enc) {
        try {
          resolvedPhone = decryptField(r.phone_enc, {
            tenantId: tenantId || 1,
            table: "clients",
            column: "phone",
            recordId: r.id,
          });
        } catch {}
      }

      let resolvedAddress = r.address;
      if (r.address_enc) {
        try {
          resolvedAddress = decryptField(r.address_enc, {
            tenantId: tenantId || 1,
            table: "clients",
            column: "address",
            recordId: r.id,
          });
        } catch {}
      }

      let resolvedBilling = r.billing_address;
      if (r.billing_address_enc) {
        try {
          resolvedBilling = decryptField(r.billing_address_enc, {
            tenantId: tenantId || 1,
            table: "clients",
            column: "billing_address",
            recordId: r.id,
          });
        } catch {}
      }

      let resolvedTaxId = r.tax_id;
      if (r.tax_id_enc) {
        try {
          resolvedTaxId = decryptField(r.tax_id_enc, {
            tenantId: tenantId || 1,
            table: "clients",
            column: "tax_id",
            recordId: r.id,
          });
        } catch {}
      }

      return {
        id: r.id,
        name: r.name || (r.email ? r.email.split('@')[0] : 'Client'),
        email: r.email,
        active: r.active,
        company: r.company,
        phone: resolvedPhone,
        address: resolvedAddress,
        billingAddress: resolvedBilling,
        taxId: resolvedTaxId,
        legalName: r.legal_name || "",
        imageUrl,
        invoices: parseInt(r.invoices),
        revenue: parseFloat(r.revenue),
        incomeCount: parseInt(r.income_count),
        projectCount: parseInt(r.project_count),
      };
    })
  );

  return clients;
}


export async function getClientById(clientId: string) {
  const tenantId = await getTenantId();
  if (!tenantId) return null;

  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS phone_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS address_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS billing_address_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE clients ADD COLUMN IF NOT EXISTS tax_id_enc TEXT`.catch(() => {});

  const rows = await sql`
    SELECT c.id,
           c.full_name as name,
           c.email,
           c.active,
           c.company,
           c.phone,
           c.phone_enc,
           c.address,
           c.address_enc,
           c.billing_address,
           c.billing_address_enc,
           c.tax_id,
           c.tax_id_enc,
           c.website,
           c.legal_name
    FROM clients c
    WHERE c.id = ${clientId} AND c.tenant_id = ${tenantId}
  `;

  if (rows.length === 0) return null;
  const c = rows[0];

  let resolvedPhone = c.phone;
  if (c.phone_enc) {
    try {
      resolvedPhone = decryptField(c.phone_enc, {
        tenantId: tenantId || 1,
        table: "clients",
        column: "phone",
        recordId: c.id,
      });
    } catch {}
  }

  let resolvedAddress = c.address;
  if (c.address_enc) {
    try {
      resolvedAddress = decryptField(c.address_enc, {
        tenantId: tenantId || 1,
        table: "clients",
        column: "address",
        recordId: c.id,
      });
    } catch {}
  }

  let resolvedBilling = c.billing_address;
  if (c.billing_address_enc) {
    try {
      resolvedBilling = decryptField(c.billing_address_enc, {
        tenantId: tenantId || 1,
        table: "clients",
        column: "billing_address",
        recordId: c.id,
      });
    } catch {}
  }

  let resolvedTaxId = c.tax_id;
  if (c.tax_id_enc) {
    try {
      resolvedTaxId = decryptField(c.tax_id_enc, {
        tenantId: tenantId || 1,
        table: "clients",
        column: "tax_id",
        recordId: c.id,
      });
    } catch {}
  }

  c.phone = resolvedPhone;
  c.address = resolvedAddress;
  c.billing_address = resolvedBilling;
  c.tax_id = resolvedTaxId;

  let imageUrl = null;
  if (c.email) {
    imageUrl = getGravatarUrl(c.email.trim());
  }

  const invoices = await sql`
    SELECT invoice_id as id, project_name as service, total as amount, date as due_date, payment_status as status, created_at
    FROM invoices
    WHERE LOWER(user_email) = LOWER(${c.email}) AND tenant_id = ${tenantId}
    ORDER BY date DESC, created_at DESC
  `;

  // Also fetch manual income entries linked to this client
  const incomes = await sql`
    SELECT id, description as service, amount, date, category, invoice_id, created_at
    FROM incomes
    WHERE client_id = ${clientId} AND tenant_id = ${tenantId}
    ORDER BY date DESC, created_at DESC, id DESC
  `;

  // Build unified orders list - skip income rows already represented by a linked invoice
  const invoiceIds = new Set(invoices.map((r: any) => r.id));

  const invoiceOrders = invoices.map((r: any) => ({
    id: r.id,
    type: 'invoice',
    service: r.service,
    amount: parseFloat(r.amount),
    date: r.due_date ? new Date(r.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '-',
    status: r.status,
    overdue: r.status === 'overdue' || (r.due_date && new Date(r.due_date) < new Date() && r.status !== 'fully paid'),
    rawDate: r.due_date ? new Date(r.due_date) : new Date(0),
  }));

  const incomeOrders = incomes
    .filter((r: any) => !r.invoice_id || !invoiceIds.has(r.invoice_id))
    .map((r: any) => ({
      id: `INC-${r.id}`,
      type: 'income',
      service: r.service || r.category || 'Income',
      amount: parseFloat(r.amount),
      date: r.date ? new Date(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '-',
      status: 'fully paid', // manual incomes are already received
      overdue: false,
      rawDate: r.date ? new Date(r.date) : new Date(0),
    }));

  const orders = [...invoiceOrders, ...incomeOrders]
    .sort((a, b) => b.rawDate.getTime() - a.rawDate.getTime());

  return {
    id: c.id,
    name: c.name || c.email.split('@')[0],
    email: c.email,
    active: c.active,
    company: c.company,
    phone: c.phone,
    address: c.address,
    website: c.website,
    legalName: c.legal_name || "",
    imageUrl,
    orders,
    invoices: invoiceOrders, // kept for backward compatibility
  };
}

async function generateUniqueInvoiceId(tenantId: string | number): Promise<string> {
  const existingRows = await sql`
    SELECT invoice_id FROM invoices WHERE tenant_id = ${tenantId}
  `;

  const existingNumbers = new Set<number>();
  for (const row of existingRows) {
    const match = row.invoice_id?.match(/^INV-(\d+)$/i);
    if (match) {
      existingNumbers.add(parseInt(match[1], 10));
    }
  }

  let nextNum = 1;
  while (existingNumbers.has(nextNum)) {
    nextNum++;
  }

  return `INV-${String(nextNum).padStart(4, '0')}`;
}

export async function createInvoice(invoiceData: any, lineItems: any[]) {
  const { error: rbacError } = await requirePermission('invoices', 'insert');
  if (rbacError) throw new Error(rbacError);

  const limitCheck = await checkLimit('invoices');
  if (!limitCheck.allowed) return { error: limitCheck.error };

  const tenantId = await getTenantId();
  // Upsert client - also save billing address if provided
  let resolvedClientId = invoiceData.clientId || null;
  const existingClient = invoiceData.userEmail
    ? await sql`SELECT id FROM clients WHERE LOWER(email) = LOWER(${invoiceData.userEmail}) AND tenant_id = ${tenantId}`
    : [];
  
  if (existingClient.length === 0 && (invoiceData.userEmail || invoiceData.clientName)) {
    const clientId = 'C-' + Date.now();
    await sql`
      INSERT INTO clients (id, full_name, company, email, phone, address, active, legal_name, tenant_id)
      VALUES (
        ${clientId},
        ${invoiceData.clientName || (invoiceData.userEmail ? invoiceData.userEmail.split('@')[0] : 'Client')},
        ${invoiceData.company || null},
        ${invoiceData.userEmail || null},
        ${invoiceData.phone || null},
        ${invoiceData.billingAddress || null},
        true,
        ${invoiceData.legalName || null},
        ${tenantId}
      )
    `;
    await incrementLifetimeUsage(Number(tenantId), 'clients');
    if (!resolvedClientId) {
      resolvedClientId = clientId;
    }
  } else if (existingClient.length > 0) {
    if (!resolvedClientId) {
      resolvedClientId = existingClient[0].id;
    }
    // Update name/address on existing client whenever new values were entered
    await sql`
      UPDATE clients
      SET 
        full_name = COALESCE(${invoiceData.clientName || null}, full_name),
        address = COALESCE(${invoiceData.billingAddress || null}, address),
        legal_name = COALESCE(${invoiceData.legalName || null}, legal_name)
      WHERE LOWER(email) = LOWER(${invoiceData.userEmail}) AND tenant_id = ${tenantId}
    `;
  }

  // Resolve plan and layout assignment
  const plan = await getTenantPlan();
  let assignedLayoutId: string | null = null;
  let layoutSnapshot: any = null;

  if (plan === 'Pro Plus') {
    const targetLayoutId = invoiceData.layoutId;
    const layoutRes = targetLayoutId
      ? await sql`
          SELECT id, definition FROM invoice_layouts 
          WHERE id = ${targetLayoutId} AND tenant_id = ${tenantId} AND is_active = true
          LIMIT 1
        `
      : await sql`
          SELECT id, definition FROM invoice_layouts 
          WHERE tenant_id = ${tenantId} AND is_active = true 
            AND (document_type = 'invoice' OR document_type = 'all' OR document_type = 'both')
          LIMIT 1
        `;

    if (layoutRes.length > 0) {
      assignedLayoutId = layoutRes[0].id;
      const isIssuedOrPaid = ['issued', 'sent', 'paid', 'advance-paid', 'partially paid', 'fully paid'].includes(String(invoiceData.paymentStatus || '').toLowerCase());
      if (isIssuedOrPaid) {
        layoutSnapshot = layoutRes[0].definition;
      }
    }
  }

  const customFieldValues = invoiceData.customFieldValues && typeof invoiceData.customFieldValues === 'object'
    ? invoiceData.customFieldValues
    : {};

  const subtotal = parseFloat(invoiceData.subtotal) || 0;
  const discount = parseFloat(invoiceData.discount) || 0;
  const total = parseFloat(invoiceData.total) || 0;
  const advance = parseFloat(invoiceData.advance) || 0;
  const totalDue = parseFloat(invoiceData.totalDue ?? (total - advance)) || 0;
  const taxRate = parseFloat(invoiceData.taxRate) || 0;

  const invoiceId = await generateUniqueInvoiceId(tenantId);
  await sql`
  INSERT INTO invoices (
    invoice_id, client_id, user_email, project_name, date, 
    subtotal, discount, total, advance, total_due, 
    work_status, payment_status, currency, category, bank_account_id, tax_rate, legal_name, tenant_id,
    layout_id, custom_field_values, layout_snapshot
  ) VALUES (
    ${invoiceId}, ${resolvedClientId || null}, ${invoiceData.userEmail || null},
    ${invoiceData.projectName || ''}, ${invoiceData.date || new Date().toISOString().split('T')[0]},
    ${subtotal}, ${discount}, ${total}, ${advance}, ${totalDue},
    ${invoiceData.workStatus || 'pending'}, ${invoiceData.paymentStatus || 'unpaid'}, ${invoiceData.currency || 'LKR'}, ${invoiceData.category || null},
    ${invoiceData.bankAccountId || null}, ${taxRate}, ${invoiceData.legalName || null}, ${tenantId},
    ${assignedLayoutId || null}, ${sql.json(customFieldValues || {})}, ${layoutSnapshot ? sql.json(layoutSnapshot) : null}
  )
`;

  for (const item of lineItems) {
    if (item.description) {
      const qty = parseFloat(item.quantity) || 1;
      const price = parseFloat(item.rate ?? item.price) || 0;
      await sql`
        INSERT INTO invoice_items (invoice_id, description, quantity, price, total, tenant_id)
        VALUES (${invoiceId}, ${item.description}, ${qty}, ${price}, ${qty * price}, ${tenantId})
      `;

      // Sync stock deduction if line item corresponds to an inventory item
      try {
        const itemDesc = item.description.trim();
        const matched = await sql`
          SELECT id, quantity, item_name, sku FROM inventory
          WHERE tenant_id::text = ${String(tenantId)}
            AND (LOWER(TRIM(item_name)) = LOWER(${itemDesc})
                 OR LOWER(TRIM(sku)) = LOWER(${itemDesc})
                 OR ${itemDesc} ILIKE '%' || sku || '%')
          LIMIT 1
        `;
        if (matched.length > 0) {
          const inv = matched[0];
          const prevQty = parseFloat(inv.quantity || 0);
          const newQty = prevQty - qty;
          await sql`
            UPDATE inventory
            SET quantity = ${newQty},
                status = ${newQty <= 0 ? 'Out of Stock' : 'Available'},
                updated_at = NOW()
            WHERE id::text = ${String(inv.id)} AND tenant_id::text = ${String(tenantId)}
          `;
          await sql`
            INSERT INTO stock_movements (
              tenant_id, inventory_id, change_qty, previous_qty, new_qty, reason,
              reference_type, reference_id, user_name, notes, created_at
            ) VALUES (
              ${tenantId}, ${inv.id}, ${-qty}, ${prevQty}, ${newQty}, 'sale',
              'invoice', ${invoiceId}, 'Invoice Sale', ${`ERP Invoice item: ${itemDesc}`}, NOW()
            )
          `;
        }
      } catch (err) {
        // Non-blocking
      }
    }
  }

  await incrementLifetimeUsage(Number(tenantId), 'invoices');
  await logSystemAction(`Created invoice: "${invoiceData.projectName}" (${invoiceId}) for LKR ${total}`);

  try {
    revalidatePath('/user/invoices');
    revalidatePath('/invoices');
    revalidatePath('/user/dashboard');
  } catch (e) {
    console.warn("revalidatePath error:", e);
  }

  return { success: true, invoiceId };
}

export async function updateInvoice(invoiceId: string, invoiceData: any, lineItems: any[]) {
  const { error: rbacError } = await requirePermission('invoices', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  // If a billing address was edited, persist it back to clients
  if (invoiceData.billingAddress) {
    await sql`
      UPDATE clients
      SET 
        address = ${invoiceData.billingAddress},
        legal_name = COALESCE(${invoiceData.legalName || null}, legal_name)
      WHERE LOWER(email) = LOWER(${invoiceData.userEmail}) AND tenant_id = ${tenantId}
    `;
  }

  const existingPayments = await sql`
    SELECT amount, description FROM incomes WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
  `;
  const nonAdvancePayments = existingPayments
    .filter((p: any) => !String(p.description || '').toLowerCase().startsWith('advance'))
    .reduce((sum: number, p: any) => sum + (parseFloat(p.amount) || 0), 0);

  const subtotalVal = parseFloat(invoiceData.subtotal || 0);
  const discountVal = parseFloat(invoiceData.discount || 0);
  const advanceVal  = parseFloat(invoiceData.advance || 0);
  const taxRateVal  = parseFloat(invoiceData.taxRate || 0);
  const taxAmountVal = subtotalVal * (taxRateVal / 100);
  const totalVal    = parseFloat(invoiceData.total || (subtotalVal + taxAmountVal - discountVal));
  const calculatedTotalDue = Math.max(0, totalVal - advanceVal - nonAdvancePayments);

  const plan = await getTenantPlan();
  let assignedLayoutId: string | null = null;
  let layoutSnapshotToFreeze: any = null;

  if (plan === 'Pro Plus') {
    const targetLayoutId = invoiceData.layoutId;
    const layoutRes = targetLayoutId
      ? await sql`
          SELECT id, definition FROM invoice_layouts 
          WHERE id = ${targetLayoutId} AND tenant_id = ${tenantId} AND is_active = true
          LIMIT 1
        `
      : await sql`
          SELECT id, definition FROM invoice_layouts 
          WHERE tenant_id = ${tenantId} AND is_active = true 
            AND (document_type = 'invoice' OR document_type = 'all' OR document_type = 'both')
          LIMIT 1
        `;
    if (layoutRes.length > 0) {
      assignedLayoutId = layoutRes[0].id;
      const isIssuedOrPaid = ['issued', 'sent', 'paid', 'advance-paid', 'partially paid', 'fully paid'].includes(String(invoiceData.paymentStatus || '').toLowerCase());
      if (isIssuedOrPaid) {
        layoutSnapshotToFreeze = layoutRes[0].definition;
      }
    }
  }

  const customFieldValues = invoiceData.customFieldValues && typeof invoiceData.customFieldValues === 'object'
    ? invoiceData.customFieldValues
    : {};

  await sql`
  UPDATE invoices SET
    client_id = COALESCE(${invoiceData.clientId || null}, client_id),
    user_email = ${invoiceData.userEmail || null},
    project_name = ${invoiceData.projectName || ''},
    date = ${invoiceData.date || new Date().toISOString().split('T')[0]},
    subtotal = ${subtotalVal},
    discount = ${discountVal},
    total = ${totalVal},
    advance = ${advanceVal},
    total_due = ${calculatedTotalDue},
    work_status = COALESCE(${invoiceData.workStatus || null}, work_status),
    payment_status = ${invoiceData.paymentStatus || 'unpaid'},
    currency = ${invoiceData.currency || 'LKR'},
    category = ${invoiceData.category || null},
    bank_account_id = ${invoiceData.bankAccountId || null},
    tax_rate = ${taxRateVal},
    legal_name = ${invoiceData.legalName || null},
    layout_id = ${assignedLayoutId || null},
    custom_field_values = ${sql.json(customFieldValues || {})},
    layout_snapshot = COALESCE(${layoutSnapshotToFreeze ? sql.json(layoutSnapshotToFreeze) : null}, layout_snapshot)
  WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
`;

  await sql`DELETE FROM invoice_items WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}`;

  for (const item of lineItems) {
    if (item.description) {
      const qty = parseFloat(item.quantity) || 1;
      const price = parseFloat(item.rate ?? item.price) || 0;
      await sql`
        INSERT INTO invoice_items (invoice_id, description, quantity, price, total, tenant_id)
        VALUES (${invoiceId}, ${item.description}, ${qty}, ${price}, ${qty * price}, ${tenantId})
      `;

      // Sync stock deduction if line item corresponds to an inventory item
      try {
        const itemDesc = item.description.trim();
        const matched = await sql`
          SELECT id, quantity, item_name, sku FROM inventory
          WHERE tenant_id::text = ${String(tenantId)}
            AND (LOWER(TRIM(item_name)) = LOWER(${itemDesc})
                 OR LOWER(TRIM(sku)) = LOWER(${itemDesc})
                 OR ${itemDesc} ILIKE '%' || sku || '%')
          LIMIT 1
        `;
        if (matched.length > 0) {
          const inv = matched[0];
          const prevQty = parseFloat(inv.quantity || 0);
          const newQty = prevQty - qty;
          await sql`
            UPDATE inventory
            SET quantity = ${newQty},
                status = ${newQty <= 0 ? 'Out of Stock' : 'Available'},
                updated_at = NOW()
            WHERE id::text = ${String(inv.id)} AND tenant_id::text = ${String(tenantId)}
          `;
          await sql`
            INSERT INTO stock_movements (
              tenant_id, inventory_id, change_qty, previous_qty, new_qty, reason,
              reference_type, reference_id, user_name, notes, created_at
            ) VALUES (
              ${tenantId}, ${inv.id}, ${-qty}, ${prevQty}, ${newQty}, 'sale',
              'invoice', ${invoiceId}, 'Invoice Sale', ${`ERP Invoice item: ${itemDesc}`}, NOW()
            )
          `;
        }
      } catch (err) {
        // Non-blocking
      }
    }
  }

  // Reconcile income records with new invoice totals and payment status
  const targetPaymentStatus = String(invoiceData.paymentStatus || 'unpaid').toLowerCase();
  if (['cancelled', 'canceled', 'refunded', 'voided', 'unpaid'].includes(targetPaymentStatus)) {
    // If invoice is cancelled, refunded, voided, or set back to unpaid, remove linked income entries
    await sql`DELETE FROM incomes WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}`;
    if (['cancelled', 'canceled', 'voided'].includes(targetPaymentStatus)) {
      await sql`UPDATE pos_orders SET status = 'voided', updated_at = NOW() WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId} AND status != 'voided'`;
    } else if (targetPaymentStatus === 'refunded') {
      await sql`UPDATE pos_orders SET status = 'refunded', updated_at = NOW() WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId} AND status != 'refunded'`;
    }
  } else if (targetPaymentStatus === 'fully paid' || targetPaymentStatus === 'paid') {
    const existingIncomes = await sql`
      SELECT id, amount FROM incomes
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
      ORDER BY id ASC
    `;
    if (existingIncomes.length === 1) {
      await sql`
        UPDATE incomes SET
          amount = ${totalVal},
          date = ${invoiceData.date || new Date().toISOString().split('T')[0]},
          client_id = ${invoiceData.clientId || null},
          account_id = ${invoiceData.bankAccountId ? parseInt(invoiceData.bankAccountId) : null},
          category = ${invoiceData.category || 'Sales'}
        WHERE id = ${existingIncomes[0].id} AND tenant_id = ${tenantId}
      `;
    } else if (existingIncomes.length > 1) {
      const sumPrior = existingIncomes.slice(0, -1).reduce((s: number, r: any) => s + parseFloat(r.amount || 0), 0);
      const lastDiff = Math.max(0, totalVal - sumPrior);
      const lastId = existingIncomes[existingIncomes.length - 1].id;
      await sql`
        UPDATE incomes SET
          amount = ${lastDiff},
          date = ${invoiceData.date || new Date().toISOString().split('T')[0]},
          client_id = ${invoiceData.clientId || null},
          account_id = ${invoiceData.bankAccountId ? parseInt(invoiceData.bankAccountId) : null},
          category = ${invoiceData.category || 'Sales'}
        WHERE id = ${lastId} AND tenant_id = ${tenantId}
      `;
    } else {
      const desc = invoiceData.projectName ? `Payment for Invoice #${invoiceId} (${invoiceData.projectName})` : `Payment for Invoice #${invoiceId}`;
      await sql`
        INSERT INTO incomes (
          date, amount, description, category, payment_method, invoice_id, client_id, account_id, tenant_id
        ) VALUES (
          ${invoiceData.date || new Date().toISOString().split('T')[0]},
          ${totalVal},
          ${desc},
          ${invoiceData.category || 'Sales'},
          'Bank Transfer',
          ${invoiceId},
          ${invoiceData.clientId || null},
          ${invoiceData.bankAccountId ? parseInt(invoiceData.bankAccountId) : null},
          ${tenantId}
        )
      `;
    }
  } else if (targetPaymentStatus === 'advance-paid') {
    const existingIncomes = await sql`
      SELECT id FROM incomes
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
      ORDER BY id ASC LIMIT 1
    `;
    if (existingIncomes.length > 0) {
      await sql`
        UPDATE incomes SET
          amount = ${advanceVal},
          date = ${invoiceData.date || new Date().toISOString().split('T')[0]},
          client_id = ${invoiceData.clientId || null},
          account_id = ${invoiceData.bankAccountId ? parseInt(invoiceData.bankAccountId) : null}
        WHERE id = ${existingIncomes[0].id} AND tenant_id = ${tenantId}
      `;
    } else if (advanceVal > 0) {
      await sql`
        INSERT INTO incomes (
          date, amount, description, category, payment_method, invoice_id, client_id, account_id, tenant_id
        ) VALUES (
          ${invoiceData.date || new Date().toISOString().split('T')[0]},
          ${advanceVal},
          ${`Advance Payment for Invoice #${invoiceId}`},
          ${invoiceData.category || 'Sales'},
          'Bank Transfer',
          ${invoiceId},
          ${invoiceData.clientId || null},
          ${invoiceData.bankAccountId ? parseInt(invoiceData.bankAccountId) : null},
          ${tenantId}
        )
      `;
    }
  }

  await logSystemAction(`Updated invoice: "${invoiceData.projectName}" (${invoiceId})`);
  
  try {
    revalidatePath('/user/invoices');
    revalidatePath(`/user/invoice/${invoiceId}`);
    revalidatePath('/user/income');
    revalidatePath('/user/dashboard');
    revalidatePath('/user/accounts');
    revalidatePath('/user/reports');
    revalidatePath('/pos');
    revalidatePath('/user/stock');
    revalidatePath('/user/inventory');
  } catch (e) {
    console.warn("revalidatePath error:", e);
  }

  return { success: true };
}

/**
 * Cancel or revoke an invoice:
 * 1. Sets payment_status = 'cancelled' and total_due = 0.
 * 2. Removes any linked income records in `incomes`.
 * 3. If linked to a POS order, marks the POS order as voided and restores inventory stock.
 * 4. If line items deducted stock, restores stock and logs inventory movement.
 */
export async function cancelInvoiceAction(invoiceId: string, reason: string = 'Cancelled by user') {
  const { error: rbacError } = await requirePermission('invoices', 'update');
  if (rbacError) return { success: false, error: rbacError };

  const tenantId = await getTenantId();
  if (!tenantId) return { success: false, error: "Unauthorized" };

  try {
    const invRows = await sql`
      SELECT invoice_id, payment_status, project_name, total FROM invoices
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId} LIMIT 1
    `;
    if (invRows.length === 0) return { success: false, error: "Invoice not found" };

    const inv = invRows[0];
    if (inv.payment_status === 'cancelled') {
      return { success: false, error: "Invoice is already cancelled" };
    }

    // 1. Mark invoice as cancelled
    await sql`
      UPDATE invoices
      SET payment_status = 'cancelled',
          total_due = 0
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    `;

    // 2. Remove all income records associated with this invoice
    await sql`
      DELETE FROM incomes
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    `;

    // 3. If there is a linked POS order, void it, restore stock, and delete matching income
    const posOrders = await sql`
      SELECT id, order_number, status, items_json
      FROM pos_orders
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    `;

    for (const po of posOrders) {
      if (po.status !== 'voided') {
        const { voidPosOrderAction } = await import('@/app/(dashboard)/pos/actions/sales');
        await voidPosOrderAction(po.id, `Invoice ${invoiceId} cancelled: ${reason}`).catch(() => {});
      }
      await sql`
        DELETE FROM incomes
        WHERE tenant_id = ${tenantId} AND description = ${`POS Sale #${po.order_number}`}
      `;
    }

    // 4. Restore stock if invoice line items deducted stock
    try {
      const stockMoves = await sql`
        SELECT inventory_id, change_qty FROM stock_movements
        WHERE tenant_id = ${tenantId} AND reference_type = 'invoice' AND reference_id = ${invoiceId}
      `;
      for (const sm of stockMoves) {
        const qtyToRestore = Math.abs(parseFloat(sm.change_qty || 0));
        if (qtyToRestore > 0) {
          await sql`
            UPDATE inventory
            SET quantity = quantity + ${qtyToRestore},
                status = 'Available',
                updated_at = NOW()
            WHERE id = ${sm.inventory_id} AND tenant_id::text = ${String(tenantId)}
          `;
          await sql`
            INSERT INTO stock_movements (
              tenant_id, inventory_id, change_qty, previous_qty, new_qty, reason,
              reference_type, reference_id, user_name, notes, created_at
            )
            SELECT
              ${tenantId}, id, ${qtyToRestore}, quantity - ${qtyToRestore}, quantity, 'return',
              'invoice_cancelled', ${invoiceId}, 'System', ${`Restored from cancelled invoice ${invoiceId}`}, NOW()
            FROM inventory WHERE id = ${sm.inventory_id} AND tenant_id::text = ${String(tenantId)}
          `;
        }
      }
    } catch (e) {
      console.warn("Stock restore on invoice cancel non-blocking error:", e);
    }

    await logSystemAction(`Cancelled invoice #${invoiceId} ("${inv.project_name}"): ${reason}`);

    revalidatePath('/user/invoices');
    revalidatePath(`/user/invoice/${invoiceId}`);
    revalidatePath('/user/income');
    revalidatePath('/user/dashboard');
    revalidatePath('/user/accounts');
    revalidatePath('/user/reports');
    revalidatePath('/pos');
    revalidatePath('/user/stock');
    revalidatePath('/user/inventory');

    return { success: true };
  } catch (err: any) {
    console.error("Failed to cancel invoice:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Refund an invoice:
 * 1. Sets payment_status = 'refunded' and total_due = 0.
 * 2. Removes any linked income records in `incomes`.
 * 3. If linked to a POS order, marks the POS order as refunded and restores inventory stock.
 */
export async function refundInvoiceAction(invoiceId: string, reason: string = 'Refunded to client') {
  const { error: rbacError } = await requirePermission('invoices', 'update');
  if (rbacError) return { success: false, error: rbacError };

  const tenantId = await getTenantId();
  if (!tenantId) return { success: false, error: "Unauthorized" };

  try {
    const invRows = await sql`
      SELECT invoice_id, payment_status, project_name, total FROM invoices
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId} LIMIT 1
    `;
    if (invRows.length === 0) return { success: false, error: "Invoice not found" };

    const inv = invRows[0];
    if (inv.payment_status === 'refunded') {
      return { success: false, error: "Invoice is already refunded" };
    }

    // 1. Mark invoice as refunded
    await sql`
      UPDATE invoices
      SET payment_status = 'refunded',
          total_due = 0
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    `;

    // 2. Remove all income records associated with this invoice
    await sql`
      DELETE FROM incomes
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    `;

    // 3. If there is a linked POS order, refund it, restore stock, and delete matching income
    const posOrders = await sql`
      SELECT id, order_number, status, items_json
      FROM pos_orders
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    `;

    for (const po of posOrders) {
      if (po.status !== 'refunded') {
        const { refundPosOrderAction } = await import('@/app/(dashboard)/pos/actions/sales');
        await refundPosOrderAction(po.id, `Invoice ${invoiceId} refunded: ${reason}`).catch(() => {});
      }
      await sql`
        DELETE FROM incomes
        WHERE tenant_id = ${tenantId} AND description = ${`POS Sale #${po.order_number}`}
      `;
    }

    await logSystemAction(`Refunded invoice #${invoiceId} ("${inv.project_name}"): ${reason}`);

    revalidatePath('/user/invoices');
    revalidatePath(`/user/invoice/${invoiceId}`);
    revalidatePath('/user/income');
    revalidatePath('/user/dashboard');
    revalidatePath('/user/accounts');
    revalidatePath('/user/reports');
    revalidatePath('/pos');
    revalidatePath('/user/stock');
    revalidatePath('/user/inventory');

    return { success: true };
  } catch (err: any) {
    console.error("Failed to refund invoice:", err);
    return { success: false, error: err.message };
  }
}

// -- REPORTS --
export async function getReports(startDate?: string, endDate?: string) {
  return withDevTiming("getReports", () => _getReports(startDate, endDate));
}

async function _getReports(startDate?: string, endDate?: string) {
  const start = startDate || '1970-01-01';
  const end = endDate || '2099-12-31';
  const tenantId = await getTenantId();

  const [incomeStats, expenseStats, rawIncome, expensesBreakdown, journalEntriesRaw, taxRes, unpaidRes, tenantRes] = await Promise.all([
    sql`SELECT SUM(amount) as total FROM incomes WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp`,
    sql`SELECT SUM(amount) as total FROM expenses WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp`,
    sql`
      SELECT COALESCE(NULLIF(TRIM(category), ''), 'Other') as category, SUM(amount) as amount
      FROM incomes
      WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp
      GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Other')
    `,
    sql`
      SELECT 
        COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other') as name, 
        SUM(amount) as value
      FROM expenses
      WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp
      GROUP BY COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other')
      ORDER BY value DESC
    `,
    sql`
      SELECT id, 'income' as type, description, date, created_at, amount, category, payment_method, invoice_id FROM incomes WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp
      UNION ALL
      SELECT id, 'expense' as type, description, date, created_at, amount, category, payment_method, NULL as invoice_id FROM expenses WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp
      ORDER BY date DESC, created_at DESC
    `,
    sql`SELECT SUM(subtotal * (tax_rate / 100)) as tax_collected FROM invoices WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp`,
    sql`SELECT SUM(total_due) as unpaid_invoices FROM invoices WHERE tenant_id = ${tenantId} AND payment_status != 'paid'`,
    sql`SELECT industry FROM tenants WHERE id = ${tenantId} LIMIT 1`
  ]);

  const { getAccounts } = await import('./accounts');
  const allAccounts = await getAccounts(start, end);
  const bankBalance = allAccounts.reduce((sum: number, acc: any) => sum + acc.currentBalance, 0);

  const totalIncome = parseFloat(incomeStats[0]?.total || 0);
  const totalExpenses = parseFloat(expenseStats[0]?.total || 0);
  const netProfit = totalIncome - totalExpenses;
  const profitMargin = totalIncome > 0 ? ((netProfit / totalIncome) * 100).toFixed(1) : '0.0';

  const serviceMap = new Map<string, { name: string; value: number }>();
  for (const row of rawIncome) {
    const rawCategory = (row.category || 'Other').trim();
    const parts = rawCategory
      ? rawCategory.split(',').map((s: string) => s.trim()).filter(Boolean)
      : [];
    const formatted = parts.length > 0
      ? parts.map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join(' + ')
      : 'Other';
    const key = formatted.toLowerCase();
    const amt = parseFloat(row.amount || 0);
    const existing = serviceMap.get(key);
    if (existing) {
      existing.value += amt;
    } else {
      serviceMap.set(key, { name: formatted, value: amt });
    }
  }
  const incomeByService = Array.from(serviceMap.values())
    .sort((a, b) => b.value - a.value);

  const journalEntries = journalEntriesRaw.map((r: any) => ({
    id: `${r.type}-${r.id}`,
    rawId: r.id,
    type: r.type,
    description: r.description || '',
    date: r.date,
    amount: parseFloat(r.amount || 0),
    category: r.category || 'Other',
    paymentMethod: r.payment_method || 'Cash',
    invoiceId: r.invoice_id || null
  }));

  const taxCollected = parseFloat(taxRes[0]?.tax_collected || 0);
  const unpaidInvoices = parseFloat(unpaidRes[0]?.unpaid_invoices || 0);

  return {
    totalIncome,
    totalExpenses,
    netProfit,
    profitMargin,
    businessType: tenantRes[0]?.industry || null,
    incomeByService,
    expensesBreakdown: expensesBreakdown.map(r => ({ name: r.name || 'Other', value: parseFloat(r.value) })),
    journalEntries,
    advanced: {
      taxCollected,
      assets: {
        bankBalance,
        accountsReceivable: unpaidInvoices,
        total: bankBalance + unpaidInvoices
      },
      liabilities: {
        accountsPayable: 0,
        total: 0
      },
      equity: bankBalance + unpaidInvoices
    }
  };
}

// -- QUOTATIONS --
async function generateUniqueQuotationNumber(tenantId: string | number): Promise<string> {
  const existingRows = await sql`
    SELECT quotation_number, id FROM quotations WHERE tenant_id = ${tenantId}
  `;

  const existingNumbers = new Set<number>();
  for (const row of existingRows) {
    const rawVal = row.quotation_number || `QT-${String(row.id).padStart(4, '0')}`;
    const match = rawVal?.match(/^QT-(\d+)$/i);
    if (match) {
      existingNumbers.add(parseInt(match[1], 10));
    }
  }

  let nextNum = 1;
  while (existingNumbers.has(nextNum)) {
    nextNum++;
  }

  return `QT-${String(nextNum).padStart(4, '0')}`;
}

export async function getQuotations(startDate?: string, endDate?: string) {
  const start = startDate || '1970-01-01';
  const end = endDate || '2099-12-31';
  const tenantId = await getTenantId();
  
  const rows = await sql`
    SELECT q.id, q.quotation_number, q.date, q.amount, q.advance, q.total_due as "totalDue", q.discount, q.bank_account_id as "bankAccountId",
           c.full_name as client, c.email as "clientEmail", q.client_id as "clientId", q.description as desc, q.category,
           q.invoice_id as invoice, q.receipt_url as "receiptUrl", q.status, q.project_confirmed as "projectConfirmed", q.legal_name as "legalName", q.created_at
    FROM quotations q
    LEFT JOIN clients c ON q.client_id = c.id AND c.tenant_id = ${tenantId}
    WHERE q.date >= ${start}::timestamp AND q.date <= (${end} || ' 23:59:59.999')::timestamp AND q.tenant_id = ${tenantId}
    ORDER BY q.date DESC, q.created_at DESC, q.id DESC
  `;
 
  const confirmedCount = rows.filter((r: any) => r.status === 'confirmed').length;
  const totalValue = rows.reduce((sum: number, r: any) => sum + parseFloat(r.amount), 0);
 
  return {
    confirmedCount,
    totalValue,
    items: rows.map(r => ({
      ...r,
      quotationNumber: r.quotation_number || `QT-${String(r.id).padStart(4, '0')}`,
      created_at: r.created_at,
      date: new Date(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
      amount: parseFloat(r.amount),
      advance: parseFloat(r.advance || 0),
      discount: parseFloat(r.discount || 0),
      bankAccountId: r.bankAccountId,
      clientEmail: r.clientEmail || '',
      legalName: r.legalName || '',
      totalDue: parseFloat(r.totalDue || r.amount),
      paymentMethod: 'Bank Transfer'
    }))
  };
}
 
let quotationsSchemaEnsured = false;

async function ensureQuotationColumns() {
  if (quotationsSchemaEnsured) return;
  await Promise.all([
    sql`ALTER TABLE quotations ADD COLUMN IF NOT EXISTS notes TEXT`.catch(() => {}),
    sql`ALTER TABLE quotations ADD COLUMN IF NOT EXISTS legal_name TEXT`.catch(() => {}),
    sql`ALTER TABLE quotations ADD COLUMN IF NOT EXISTS layout_snapshot JSONB`.catch(() => {}),
    sql`ALTER TABLE quotations ADD COLUMN IF NOT EXISTS custom_field_values JSONB DEFAULT '{}'::jsonb`.catch(() => {}),
  ]);
  quotationsSchemaEnsured = true;
}

// ─── REPLACE createQuotation in actions.ts ───────────────────────────────────
export async function createQuotation(data: any, lineItems: any[] = []) {
  const { error: rbacError } = await requirePermission('invoices', 'insert');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();

  const limitCheck = await checkLimit('quotations');
  if (!limitCheck.allowed) throw new Error(limitCheck.error);

  const advance = data.advance || 0;
  const discount = data.discount || 0;
  const totalDue = data.totalDue ?? (data.amount - advance);

  let assignedLayoutId: string | null = null;
  let layoutSnapshot: any = null;
  const qTargetLayoutId = data.layoutId;
  const layoutRes = qTargetLayoutId
    ? await sql`
        SELECT id, definition FROM invoice_layouts
        WHERE id = ${qTargetLayoutId} AND tenant_id = ${tenantId} AND is_active = true
        LIMIT 1
      `
    : await sql`
        SELECT id, definition FROM invoice_layouts
        WHERE tenant_id = ${tenantId} AND is_active = true
          AND (document_type = 'quotation' OR document_type = 'all' OR document_type = 'both')
        LIMIT 1
      `;
  if (layoutRes.length > 0) {
    assignedLayoutId = layoutRes[0].id;
    layoutSnapshot = layoutRes[0].definition;
  }

  if (data.clientId && data.billingAddress) {
    const encAddress = encryptField(data.billingAddress, { tenantId: tenantId || 1, table: "clients", column: "address", recordId: data.clientId });
    const encBilling = encryptField(data.billingAddress, { tenantId: tenantId || 1, table: "clients", column: "billing_address", recordId: data.clientId });
    await sql`
      UPDATE clients
      SET 
        address = ${data.billingAddress},
        address_enc = ${encAddress},
        billing_address = ${data.billingAddress},
        billing_address_enc = ${encBilling},
        legal_name = COALESCE(${data.legalName || null}, legal_name)
      WHERE id = ${data.clientId} AND tenant_id = ${tenantId}
    `;
  }

  const quotationNumber = await generateUniqueQuotationNumber(tenantId);

  await ensureQuotationColumns();
  const customFieldValues =
    data.customFieldValues && typeof data.customFieldValues === 'object'
      ? data.customFieldValues
      : {};

  const result = await sql`
    INSERT INTO quotations (
      quotation_number, date, amount, advance, total_due, discount,
      description, category, payment_method, invoice_id, client_id, receipt_url, status, bank_account_id, notes, legal_name, tenant_id,
      layout_id, layout_snapshot, custom_field_values
    )
    VALUES (
      ${quotationNumber}, ${data.date}, ${data.amount}, ${advance}, ${totalDue}, ${discount},
      ${data.description}, ${data.category}, ${data.paymentMethod},
      ${data.invoiceId || null}, ${data.clientId || null}, ${data.receiptUrl || null}, 'draft', ${data.bankAccountId || null}, ${data.notes || null}, ${data.legalName || null}, ${tenantId},
      ${assignedLayoutId}, ${layoutSnapshot ? sql.json(layoutSnapshot) : null}, ${sql.json(customFieldValues)}
    )
    RETURNING id, quotation_number
  `;

  const quotationId = result[0].id;

  for (const item of lineItems) {
    if (item.description) {
      await sql`
        INSERT INTO quotation_items (quotation_id, description, quantity, price, total, tenant_id)
        VALUES (${quotationId}, ${item.description}, ${item.quantity}, ${item.rate}, ${item.quantity * item.rate}, ${tenantId})
      `;
    }
  }

  await incrementLifetimeUsage(tenantId, 'quotations');
  await logSystemAction(`Created quotation for "${data.description || 'Quotation'}" (${quotationNumber}) for LKR ${data.amount}`);

  try {
    revalidatePath('/user/quotations');
    revalidatePath('/user/dashboard');
  } catch (e) {
    console.warn("revalidatePath error:", e);
  }

  return { success: true, id: quotationId, quotationNumber };
}

// ─── REPLACE updateQuotation in actions.ts ───────────────────────────────────
export async function updateQuotation(id: number, data: any, lineItems: any[] = []) {
  const { error: rbacError } = await requirePermission('invoices', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  try {
    const advance = data.advance || 0;
    const discount = data.discount || 0;
    const totalDue = data.totalDue ?? (data.amount - advance);

    let assignedLayoutId: string | null = null;
    let layoutSnapshot: any = null;
    const qTargetLayoutId = data.layoutId;
    const layoutRes = qTargetLayoutId
      ? await sql`
          SELECT id, definition FROM invoice_layouts
          WHERE id = ${qTargetLayoutId} AND tenant_id = ${tenantId} AND is_active = true
          LIMIT 1
        `
      : await sql`
          SELECT id, definition FROM invoice_layouts
          WHERE tenant_id = ${tenantId} AND is_active = true
            AND (document_type = 'quotation' OR document_type = 'all' OR document_type = 'both')
          LIMIT 1
        `;
    if (layoutRes.length > 0) {
      assignedLayoutId = layoutRes[0].id;
      layoutSnapshot = layoutRes[0].definition;
    }

    if (data.clientId && data.billingAddress) {
      const encAddress = encryptField(data.billingAddress, { tenantId: tenantId || 1, table: "clients", column: "address", recordId: data.clientId });
      const encBilling = encryptField(data.billingAddress, { tenantId: tenantId || 1, table: "clients", column: "billing_address", recordId: data.clientId });
      await sql`
        UPDATE clients
        SET 
          address = ${data.billingAddress},
          address_enc = ${encAddress},
          billing_address = ${data.billingAddress},
          billing_address_enc = ${encBilling},
          legal_name = COALESCE(${data.legalName || null}, legal_name)
        WHERE id = ${data.clientId} AND tenant_id = ${tenantId}
      `;
    }

    await ensureQuotationColumns();
    const customFieldValues =
      data.customFieldValues && typeof data.customFieldValues === 'object'
        ? data.customFieldValues
        : {};

    await sql`
      UPDATE quotations 
      SET 
        date          = ${data.date}, 
        amount        = ${data.amount},
        advance       = ${advance},
        total_due     = ${totalDue},
        discount      = ${discount},
        description   = ${data.description}, 
        category      = ${data.category}, 
        payment_method= ${data.paymentMethod}, 
        invoice_id    = ${data.invoiceId || null}, 
        receipt_url   = ${data.receiptUrl || null},
        bank_account_id = ${data.bankAccountId || null},
        notes         = ${data.notes || null},
        legal_name    = ${data.legalName || null},
        layout_id     = ${assignedLayoutId},
        layout_snapshot = ${layoutSnapshot ? sql.json(layoutSnapshot) : null},
        custom_field_values = ${sql.json(customFieldValues)}
      WHERE id = ${id} AND status != 'confirmed' AND tenant_id = ${tenantId}
    `;

    await sql`DELETE FROM quotation_items WHERE quotation_id = ${id} AND tenant_id = ${tenantId}`;

    for (const item of lineItems) {
      if (item.description) {
        await sql`
          INSERT INTO quotation_items (quotation_id, description, quantity, price, total, tenant_id)
          VALUES (${id}, ${item.description}, ${item.quantity}, ${item.rate}, ${item.quantity * item.rate}, ${tenantId})
        `;
      }
    }
    await logSystemAction(`Updated quotation ID ${id} ("${data.description || 'Quotation'}")`);

    try {
      revalidatePath('/user/quotations');
      revalidatePath(`/user/quotations/${id}/edit`);
      revalidatePath('/user/dashboard');
    } catch (e) {
      console.warn("revalidatePath error:", e);
    }
  } catch (e) {
    console.error("Failed to update quotation:", e);
    throw new Error("Failed to update quotation");
  }
}
 
export async function deleteQuotation(id: number) {
  const { error: rbacError } = await requirePermission('invoices', 'delete');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  let quoteDesc = "";
  try {
    const existing = await sql`SELECT description FROM quotations WHERE id = ${id} AND tenant_id = ${tenantId}`;
    if (existing.length > 0) {
      quoteDesc = existing[0].description || "";
    }
  } catch (e) {}

  const q = await sql`SELECT linked_invoice_id FROM quotations WHERE id = ${id} AND tenant_id = ${tenantId}`;
  const linkedInvoiceId = q[0]?.linked_invoice_id;

  if (linkedInvoiceId) {
    await sql`UPDATE quotations SET linked_invoice_id = NULL WHERE id = ${id} AND tenant_id = ${tenantId}`;
    await sql`DELETE FROM invoice_items WHERE invoice_id = ${linkedInvoiceId} AND tenant_id = ${tenantId}`;
    await sql`DELETE FROM invoices WHERE invoice_id = ${linkedInvoiceId} AND tenant_id = ${tenantId}`;
  }

  await sql`DELETE FROM quotations WHERE id = ${id} AND tenant_id = ${tenantId}`;
  await logSystemAction(`Deleted quotation ID ${id} ("${quoteDesc}")`);

  try {
    revalidatePath('/user/quotations');
    revalidatePath('/user/dashboard');
  } catch (e) {
    console.warn("revalidatePath error:", e);
  }
}
 
export async function confirmQuotation(quotationId: number, quotationData: any, projectName: string, bankAccountId: number | null = null) {
  const { error: rbacError } = await requirePermission('invoices', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  const limitCheck = await checkLimit('invoices');
  if (!limitCheck.allowed) throw new Error(limitCheck.error);

  const quotation = await sql`
    SELECT q.*, c.id as client_id_val, c.email, c.full_name as client_name, c.company, c.address as billing_address
    FROM quotations q
    LEFT JOIN clients c ON q.client_id = c.id AND c.tenant_id = ${tenantId}
    WHERE q.id = ${quotationId} AND q.tenant_id = ${tenantId}
  `;

  if (quotation.length === 0) throw new Error(`Quotation #${quotationId} not found`);

  const q = quotation[0];

  if (q.status === 'confirmed') {
    throw new Error("Quotation is already confirmed");
  }

  const userEmail = q.email || null;
  if (!userEmail) throw new Error("Quotation has no linked client email - please assign a client before confirming");

  const amount   = parseFloat(q.amount   || 0);
  const discountVal = parseFloat(q.discount || 0);
  const subtotalVal = amount + discountVal; // since amount is total (subtotal - discount), subtotal is amount + discount
  const invoiceTotal = amount; // no need to subtract discount again
  const advanceVal = parseFloat(q.advance || 0);
  const totalDueVal = invoiceTotal - advanceVal;
  const description = q.description || 'Project';

  // Resolve or create client
  let resolvedClientId: string | null = q.client_id_val || null;
  const existingClient = await sql`SELECT id FROM clients WHERE LOWER(email) = LOWER(${userEmail}) AND tenant_id = ${tenantId}`;
  if (existingClient.length === 0) {
    const clientId = 'C-' + Date.now();
    await sql`
      INSERT INTO clients (id, full_name, company, email, phone, address, active, tenant_id)
      VALUES (
        ${clientId},
        ${q.client_name || userEmail.split('@')[0]},
        ${q.company || null},
        ${userEmail},
        null,
        ${q.billing_address || null},
        true,
        ${tenantId}
      )
    `;
    await incrementLifetimeUsage(Number(tenantId), 'clients');
    resolvedClientId = clientId;
  } else {
    resolvedClientId = existingClient[0].id;
  }

  const invoiceId = await generateUniqueInvoiceId(tenantId);

  const todayStr = new Date().toISOString().split('T')[0];

  try {
    
    await sql`
      INSERT INTO invoices (
        invoice_id, client_id, user_email, project_name, date,
        subtotal, discount, total, advance, total_due,
        work_status, payment_status, currency, bank_account_id, tenant_id,
        custom_field_values
      ) VALUES (
        ${invoiceId},
        ${resolvedClientId || null},
        ${userEmail},
        ${projectName},
        ${todayStr},
        ${subtotalVal},
        ${discountVal},
        ${invoiceTotal},
        ${advanceVal},
        ${totalDueVal},
        'in progress',
        'unpaid',
        'LKR',
        ${bankAccountId},
        ${tenantId},
        ${sql.json(typeof q.custom_field_values === 'object' && q.custom_field_values ? q.custom_field_values : {})}
      )
    `;
    await incrementLifetimeUsage(Number(tenantId), 'invoices');

    const qItems = await sql`
      SELECT description, quantity, price, total FROM quotation_items WHERE quotation_id = ${quotationId} AND tenant_id = ${tenantId}
    `;

    if (qItems.length > 0) {
      for (const item of qItems) {
        await sql`
          INSERT INTO invoice_items (invoice_id, description, quantity, price, total, tenant_id)
          VALUES (${invoiceId}, ${item.description}, ${item.quantity}, ${item.price}, ${item.total}, ${tenantId})
        `;
      }
    } else {
      await sql`
        INSERT INTO invoice_items (invoice_id, description, quantity, price, total, tenant_id)
        VALUES (${invoiceId}, ${description}, 1, ${amount}, ${amount}, ${tenantId})
      `;
    }

    await sql`
      UPDATE quotations
      SET status = 'confirmed', project_confirmed = true, linked_invoice_id = ${invoiceId}
      WHERE id = ${quotationId} AND tenant_id = ${tenantId}
    `;

    await logSystemAction(`Confirmed quotation ID ${quotationId} for "${projectName}" (Linked Invoice: ${invoiceId})`);

    try {
      revalidatePath('/user/invoices');
      revalidatePath('/user/quotations');
      revalidatePath('/user/dashboard');
    } catch (e) {
      console.warn("revalidatePath error:", e);
    }

    return { success: true, invoiceId };

  } catch (e: any) {
    console.error("confirmQuotation DB error:", e);
    throw new Error(e?.message ?? "Failed to confirm quotation and create invoice");
  }
}

export async function getQuotationById(quotationId: string) {
  try {
    const tenantId = await getTenantId();
    const quotation = await sql`
      SELECT q.*,
             c.full_name as client_name, c.email, c.company, c.phone,
             c.address as billing_address,
             ba.name as bank_acc_name, ba.account_number as bank_acc_number,
             ba.bank_name as bank_acc_bank,
             ba.branch as bank_acc_branch,
             COALESCE(il.name, def_il.name) as layout_name,
             COALESCE(q.layout_snapshot, il.definition, def_il.definition) as active_layout_definition
      FROM quotations q
      LEFT JOIN clients c ON q.client_id = c.id AND c.tenant_id = ${tenantId}
      LEFT JOIN accounts ba ON COALESCE(q.bank_account_id, (SELECT id FROM accounts WHERE (LOWER(type) = 'bank' OR LOWER(type) = 'bank account') AND tenant_id = ${tenantId} LIMIT 1)) = ba.id
      LEFT JOIN invoice_layouts il ON q.layout_id = il.id
      LEFT JOIN LATERAL (
        SELECT name, definition FROM invoice_layouts 
        WHERE tenant_id = ${tenantId} 
          AND is_active = true 
          AND (document_type = 'quotation' OR document_type = 'all' OR document_type = 'both')
        LIMIT 1
      ) def_il ON true
      WHERE q.id = ${parseInt(quotationId)} AND q.tenant_id = ${tenantId}
    `;
 
    if (quotation.length === 0) return null;
 
    const q = quotation[0];
 
    const itemRows = await sql`
      SELECT id, description, quantity, price, total
      FROM quotation_items
      WHERE quotation_id = ${parseInt(quotationId)}
      ORDER BY id ASC
    `;
 
    const qNum = q.quotation_number || `QT-${String(q.id).padStart(4, '0')}`;

    return {
      id: q.id,
      quotation_number: qNum,
      quotationNumber: qNum,
      date: q.date,
      amount: parseFloat(q.amount),
      advance: parseFloat(q.advance || 0),
      total_due: parseFloat(q.total_due || q.amount),
      billing_address: q.billing_address || '',
      client_name: q.client_name || q.email?.split('@')[0] || '',
      email: q.email,
      company: q.company,
      phone: q.phone,
      project_name: q.description,
      description: q.description,
      category: q.category,
      payment_method: q.payment_method,
      invoice_id: q.invoice_id,
      receipt_url: q.receipt_url,
      status: q.status,
      project_confirmed: q.project_confirmed,
      created_at: q.created_at,
      updated_at: q.updated_at,
      discount: q.discount || 0,
      notes: q.notes || "",
      legal_name: q.legal_name || "",
      bank_account_id: q.bank_account_id,
      bank_acc_name: q.bank_acc_name,
      bank_acc_number: q.bank_acc_number,
      bank_acc_bank: q.bank_acc_bank,
      bank_acc_branch: q.bank_acc_branch,
      layout_id: q.layout_id || null,
      layout_snapshot: q.layout_snapshot || null,
      layout_name: q.layout_name || null,
      active_layout_definition: q.active_layout_definition || null,
      custom_field_values: (() => {
        try {
          if (typeof q.custom_field_values === 'string') return JSON.parse(q.custom_field_values);
          if (q.custom_field_values && typeof q.custom_field_values === 'object') return q.custom_field_values;
        } catch {}
        return {};
      })(),
      items: itemRows.map((i: any) => ({
        id: i.id,
        description: i.description,
        quantity: parseInt(i.quantity),
        rate: parseFloat(i.price),
        total: parseFloat(i.total),
      }))
    };
  } catch (e) {
    console.error("Failed to fetch quotation by ID:", e);
    throw new Error("Failed to fetch quotation");
  }
}


// -- BANK ACCOUNTS --
export async function getBankAccounts() {
  const tenantId = await getTenantId();
  if (!tenantId) return [];
  
  const rows = await sql`
    SELECT id, name, account_number as number, bank_name as bank, branch, 0 as is_default
    FROM accounts
    WHERE (LOWER(type) = 'bank' OR LOWER(type) = 'bank account') AND tenant_id = ${tenantId}
    ORDER BY id ASC
  `;
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    number: r.number,
    bank: r.bank,
    branch: r.branch,
    is_default: Number(r.is_default || 0),
  }));
}

export async function recordInvoicePayment(
  invoiceId: string,
  paidAmount: number,
  paymentMethod: string,
  paymentDate: string,
  isAdvance: boolean,
  accountId?: number | null
) {
  const { error: rbacError } = await requirePermission('invoices', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  if (!tenantId) throw new Error("Tenant not found");

  try {
    // 1. Fetch invoice info
    const invoiceRows = await sql`
      SELECT user_email, project_name, total, currency, category, payment_status, advance, total_due, tenant_id, bank_slip, bank_account_id
      FROM invoices
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
    `;
    if (invoiceRows.length === 0) {
      throw new Error("Invoice not found");
    }
    const invoice = invoiceRows[0];
    const totalAmount = parseFloat(invoice.total);
    const currentAdvance = parseFloat(invoice.advance || '0');
    const currentTotalDue = parseFloat(invoice.total_due != null ? invoice.total_due : invoice.total);

    // Resolve target account
    const targetAccountId = accountId !== undefined && accountId !== null
      ? accountId
      : (invoice.bank_account_id ? Number(invoice.bank_account_id) : null);

    // 2. Fetch or resolve client
    let clientId = null;
    if (invoice.user_email) {
      const clientRows = await sql`
        SELECT id FROM clients WHERE LOWER(email) = LOWER(${invoice.user_email}) AND tenant_id = ${tenantId}
      `;
      if (clientRows.length > 0) {
        clientId = clientRows[0].id;
      }
    }

    // 3. Create description and category for the income entry
    const description = isAdvance 
      ? `Advance: ${invoice.project_name || 'Project'}`
      : invoice.project_name || 'Payment';
    const category = invoice.category || 'Web dev';

    // 4. Create the income record with receipt_url if available
    let receiptUrlToAttach = null;
    if (invoice.bank_slip) {
      receiptUrlToAttach = invoice.bank_slip;
    } else {
      const existingSlips = await sql`
        SELECT slip_url FROM invoice_payment_slips WHERE invoice_id = ${invoiceId} ORDER BY id DESC LIMIT 1
      `;
      if (existingSlips.length > 0) {
        receiptUrlToAttach = existingSlips[0].slip_url;
      }
    }

    await sql`
      INSERT INTO incomes (date, amount, description, category, payment_method, invoice_id, client_id, receipt_url, account_id, tenant_id)
      VALUES (${paymentDate}, ${paidAmount}, ${description}, ${category}, ${paymentMethod}, ${invoiceId}, ${clientId}, ${receiptUrlToAttach}, ${targetAccountId}, ${tenantId})
    `;
    await incrementLifetimeUsage(Number(tenantId), 'incomes');

    // 5. Update invoice payment fields
    let newAdvance = currentAdvance;
    let newTotalDue = currentTotalDue;
    let newStatus = invoice.payment_status;

    if (isAdvance) {
      newAdvance = currentAdvance + paidAmount;
      newTotalDue = Math.max(0, totalAmount - newAdvance);
      newStatus = 'advance-paid';
    } else {
      newTotalDue = Math.max(0, currentTotalDue - paidAmount);
      const isFullyPaid = newTotalDue < 0.01;
      newStatus = isFullyPaid ? 'fully paid' : 'partially paid';
    }

    await sql`
      UPDATE invoices
      SET payment_status = ${newStatus},
          advance = ${newAdvance},
          total_due = ${newTotalDue},
          bank_account_id = COALESCE(${targetAccountId}, bank_account_id),
          layout_snapshot = COALESCE(layout_snapshot, (SELECT definition FROM invoice_layouts WHERE id = invoices.layout_id))
      WHERE invoice_id = ${invoiceId}
    `;

    await logSystemAction(`Recorded payment of LKR ${paidAmount} via ${paymentMethod} for invoice ${invoiceId}`);

    try {
      revalidatePath('/user/invoices');
      revalidatePath(`/user/invoice/${invoiceId}`);
      revalidatePath('/user/dashboard');
      revalidatePath('/user/income');
      revalidatePath('/user/accounts');
    } catch (e) {
      console.warn("revalidatePath error:", e);
    }

    if (newStatus === "fully paid") {
      // Logic for domain reactivation was removed
    }

    return { success: true };
  } catch (e) {
    console.error("Failed to record invoice payment:", e);
    throw new Error(e instanceof Error ? e.message : "Failed to record invoice payment");
  }
}

export async function submitBankSlip(invoiceId: string, slipBase64: string, amount?: string | number) {
  const { error: rbacError, context } = await requirePermission('invoices', 'update');
  if (rbacError || !context?.tenantId) throw new Error(rbacError || "Unauthorized");
  const tenantId = context.tenantId;

  try {
    const invoiceRows = await sql`
      SELECT total, total_due, category FROM invoices
      WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
      LIMIT 1
    `;
    if (invoiceRows.length === 0) return { success: false, error: "Invoice not found" };

    const invoice = invoiceRows[0];
    const currentDue = parseFloat(invoice.total_due != null ? invoice.total_due : invoice.total || '0');
    let slipAmount = parseFloat(String(amount ?? ''));
    if (isNaN(slipAmount) || slipAmount <= 0) slipAmount = currentDue;

    const { decodeAndValidateBase64Upload } = await import('@/lib/security/upload');
    const { buffer, detected } = decodeAndValidateBase64Upload(slipBase64, { allowPdf: true });
    const cleanFileName = `tenant-${tenantId}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${detected.ext}`;
    const { uploadToR2 } = await import('@/lib/r2');
    const result = await uploadToR2({
      file: buffer,
      fileName: cleanFileName,
      folder: 'payment-slips',
      contentType: detected.mime,
    });
    const slipUrl = result.url;

    await sql`
      INSERT INTO invoice_payment_slips (invoice_id, slip_url, amount, status, tenant_id)
      VALUES (${invoiceId}, ${slipUrl}, ${slipAmount}, 'pending', ${String(tenantId)})
    `;

    return { success: true };
  } catch (err: any) {
    console.error("Failed to submit bank slip:", err);
    return { success: false, error: err.message };
  }
}

export async function approveBankSlip(invoiceId: string, slipId: number) {
  const { error: rbacError, context } = await requirePermission('team', 'manage');
  if (rbacError || !context?.tenantId) throw new Error(rbacError || "Unauthorized");
  const tenantId = context.tenantId;

  try {
    const slipRows = await sql`
      SELECT ips.amount
      FROM invoice_payment_slips ips
      JOIN invoices i ON i.invoice_id = ips.invoice_id
      WHERE ips.invoice_id = ${invoiceId}
        AND ips.id = ${slipId}
        AND i.tenant_id = ${tenantId}
    `;
    if (slipRows.length === 0) return { success: false, error: "Slip not found" };

    const slipAmount = parseFloat(slipRows[0].amount || "0");
    await sql`
      UPDATE invoice_payment_slips ips
      SET status = 'approved', reviewed_at = CURRENT_TIMESTAMP
      FROM invoices i
      WHERE ips.id = ${slipId}
        AND ips.invoice_id = ${invoiceId}
        AND i.invoice_id = ips.invoice_id
        AND i.tenant_id = ${tenantId}
    `;

    const paymentDate = new Date().toISOString().split('T')[0];
    await recordInvoicePayment(invoiceId, slipAmount, 'Bank Transfer', paymentDate, false);

    await logSystemAction(`Approved bank slip ${slipId} for invoice ${invoiceId}`);
    return { success: true };
  } catch (err: any) {
    console.error("Failed to approve bank slip:", err);
    return { success: false, error: err.message };
  }
}

export async function declineBankSlip(invoiceId: string, slipId?: string | number) {
  const { error: rbacError, context } = await requirePermission('team', 'manage');
  if (rbacError || !context?.tenantId) throw new Error(rbacError || "Unauthorized");
  const tenantId = context.tenantId;

  try {
    let slipRows: any[] = [];
    if (slipId != null) {
      slipRows = await sql`
        SELECT ips.*
        FROM invoice_payment_slips ips
        JOIN invoices i ON i.invoice_id = ips.invoice_id
        WHERE ips.invoice_id = ${invoiceId} AND ips.id = ${slipId} AND i.tenant_id = ${tenantId}
      `;
    } else {
      slipRows = await sql`
        SELECT ips.*
        FROM invoice_payment_slips ips
        JOIN invoices i ON i.invoice_id = ips.invoice_id
        WHERE ips.invoice_id = ${invoiceId} AND ips.status = 'pending' AND i.tenant_id = ${tenantId}
        ORDER BY ips.uploaded_at ASC, ips.id ASC
        LIMIT 1
      `;
    }

    if (slipRows.length === 0) return { success: false, error: "Slip not found" };
    const slip = slipRows[0];
    if (slip.status !== 'pending') return { success: false, error: "Slip already processed" };

    // Delete the slip image from storage if it exists
    const slipUrl = slip.slip_url;
    if (slipUrl) {
      try {
        const { deleteFromR2 } = await import('@/lib/r2');
        await deleteFromR2(slipUrl);
      } catch (storageErr) {
        console.warn("Failed to delete slip image from storage:", storageErr);
      }
    }

    // Delete the slip record from the database scoped to tenant invoice
    await sql`
      DELETE FROM invoice_payment_slips ips
      USING invoices i
      WHERE ips.id = ${slip.id}
        AND ips.invoice_id = ${invoiceId}
        AND i.invoice_id = ips.invoice_id
        AND i.tenant_id = ${tenantId}
    `;

    const remainingPendingRows = await sql`
      SELECT ips.id FROM invoice_payment_slips ips
      JOIN invoices i ON i.invoice_id = ips.invoice_id
      WHERE ips.invoice_id = ${invoiceId} AND ips.status = 'pending' AND i.tenant_id = ${tenantId}
    `;
    const approvedRows = await sql`
      SELECT ips.id FROM invoice_payment_slips ips
      JOIN invoices i ON i.invoice_id = ips.invoice_id
      WHERE ips.invoice_id = ${invoiceId} AND ips.status = 'approved' AND i.tenant_id = ${tenantId}
    `;

    if (remainingPendingRows.length === 0 && approvedRows.length === 0) {
      await sql`
        UPDATE invoices
        SET payment_status = 'pending'
        WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
      `;
    }

    await logSystemAction(`Deleted declined bank slip for invoice ${invoiceId}.`);
    return { success: true };
  } catch (err: any) {
    console.error("Failed to decline bank slip:", err);
    return { success: false, error: err.message };
  }
}

export async function undoApprovedBankSlipPayment(invoiceId: string, slipId: number) {
  const { error: rbacError, context } = await requirePermission('team', 'manage');
  if (rbacError || !context?.tenantId) throw new Error(rbacError || "Unauthorized");
  const tenantId = context.tenantId;

  try {
    // First, get the specific slip scoped to tenant invoice to find its amount
    const slipRows = await sql`
      SELECT ips.amount
      FROM invoice_payment_slips ips
      JOIN invoices i ON i.invoice_id = ips.invoice_id
      WHERE ips.invoice_id = ${invoiceId}
        AND ips.id = ${slipId}
        AND ips.status = 'approved'
        AND i.tenant_id = ${tenantId}
    `;

    if (slipRows.length === 0) {
      return { success: false, error: "No approved bank slip found with this ID" };
    }

    const slipAmount = parseFloat(slipRows[0].amount || "0");

    // Find the corresponding income record for this specific slip
    const incomeRows = await sql`
      SELECT id, amount, description
      FROM incomes
      WHERE invoice_id = ${invoiceId}
        AND payment_method = 'Bank Transfer'
        AND amount = ${slipAmount}
        AND tenant_id = ${tenantId}
      ORDER BY id DESC
      LIMIT 1
    `;

    if (incomeRows.length === 0) {
      await sql`
        UPDATE invoice_payment_slips ips
        SET status = 'declined', reviewed_at = CURRENT_TIMESTAMP
        FROM invoices i
        WHERE ips.id = ${slipId}
          AND ips.invoice_id = ${invoiceId}
          AND i.invoice_id = ips.invoice_id
          AND i.tenant_id = ${tenantId}
      `;

      await logSystemAction(`Marked bank slip ${slipId} as declined (no income record to reverse).`);
      return { success: true };
    }

    const incomeId = incomeRows[0].id;

    // Delete the income record
    await deleteIncome(incomeId);

    // Mark the slip as declined
    await sql`
      UPDATE invoice_payment_slips ips
      SET status = 'declined', reviewed_at = CURRENT_TIMESTAMP
      FROM invoices i
      WHERE ips.id = ${slipId}
        AND ips.invoice_id = ${invoiceId}
        AND i.invoice_id = ips.invoice_id
        AND i.tenant_id = ${tenantId}
    `;

    await logSystemAction(`Declined approved bank slip ${slipId} for invoice ${invoiceId}. Reversed income record of ${slipAmount}.`);
    return { success: true };
  } catch (err: any) {
    console.error("Failed to undo approved bank slip payment:", err);
    return { success: false, error: err.message };
  }
}

export async function adminUploadPaymentSlip(invoiceId: string, slipBase64: string, amount: number) {
  try {
    const { error: rbacError } = await requirePermission('invoices', 'update');
    if (rbacError) return { success: false, error: rbacError };

    const tenantId = await getTenantId();
    if (!tenantId) return { success: false, error: "Unauthorized" };

    // Validate invoice ownership
    const invCheck = await sql`SELECT invoice_id FROM invoices WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId} LIMIT 1`;
    if (invCheck.length === 0) {
      return { success: false, error: "Invoice not found" };
    }

    // Validate amount
    if (!Number.isFinite(amount) || amount <= 0) {
      return { success: false, error: "Please enter a valid payment amount" };
    }

    // Process the slip image strictly via validated base64 magic-byte upload
    const { decodeAndValidateBase64Upload } = await import('@/lib/security/upload');
    const { buffer, detected } = decodeAndValidateBase64Upload(slipBase64, { allowPdf: true });
    const cleanFileName = `tenant-${tenantId}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${detected.ext}`;
    const { uploadToR2 } = await import('@/lib/r2');
    const result = await uploadToR2({
      file: buffer,
      fileName: cleanFileName,
      folder: 'payment-slips',
      contentType: detected.mime,
    });
    const slipUrl = result.url;

    // Insert the slip with 'approved' status and mark as admin-uploaded
    await sql`
      INSERT INTO invoice_payment_slips (invoice_id, slip_url, amount, status, reviewed_at, review_note, tenant_id)
      VALUES (${invoiceId}, ${slipUrl}, ${amount}, 'approved', CURRENT_TIMESTAMP, 'Added by admin', ${String(tenantId)})
    `;

    await sql`
      UPDATE incomes
      SET receipt_url = ${slipUrl}
      WHERE invoice_id = ${invoiceId} AND receipt_url IS NULL AND tenant_id = ${tenantId}
    `;

    await logSystemAction(`Admin uploaded and auto-approved payment slip for invoice ${invoiceId}: LKR ${amount}`);
    return { success: true };
  } catch (err: any) {
    console.error("Failed to upload admin payment slip:", err);
    return { success: false, error: err.message };
  }
}

// -- PAYMENT SLIPS --
export async function submitPaymentSlip(invoiceId: string, amount: number, slipBase64: string) {
  const { error: rbacError, context } = await requirePermission('team', 'manage');
  if (rbacError || !context?.tenantId) throw new Error(rbacError || "Unauthorized");
  const tenantId = context.tenantId;

  try {
    const invCheck = await sql`SELECT invoice_id FROM invoices WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId} LIMIT 1`;
    if (invCheck.length === 0) return { success: false, error: "Invoice not found" };

    const { decodeAndValidateBase64Upload } = await import('@/lib/security/upload');
    const { buffer, detected } = decodeAndValidateBase64Upload(slipBase64, { allowPdf: true });
    const cleanFileName = `tenant-${tenantId}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${detected.ext}`;
    const { uploadToR2 } = await import('@/lib/r2');
    const result = await uploadToR2({
      file: buffer,
      fileName: cleanFileName,
      folder: 'payment-slips',
      contentType: detected.mime,
    });
    const slipUrl = result.url;

    await sql`
      INSERT INTO invoice_payment_slips (invoice_id, slip_url, amount, status, tenant_id)
      VALUES (${invoiceId}, ${slipUrl}, ${amount}, 'pending', ${String(tenantId)})
    `;

    await logSystemAction(`Payment slip submitted for invoice ${invoiceId}: LKR ${amount}`);
    return { success: true };
  } catch (err: any) {
    console.error("Failed to submit payment slip:", err);
    return { success: false, error: err.message };
  }
}

export async function reviewPaymentSlip(id: number, approved: boolean, _reviewerId?: string, note?: string) {
  try {
    const { error: rbacError } = await requirePermission('invoices', 'update');
    if (rbacError) return { success: false, error: rbacError };

    const tenantId = await getTenantId();
    const slipRows = await sql`
      SELECT id, invoice_id, amount 
      FROM invoice_payment_slips 
      WHERE id = ${id} AND tenant_id = ${tenantId}
    `;
    if (slipRows.length === 0) return { success: false, error: "Slip not found or access denied" };
    const slip = slipRows[0];

    const invoiceId = slip.invoice_id;
    const amount = Number(slip.amount) || 0;

    if (approved) {
      // On approval, find the corresponding invoice scoped to tenant and update its payment status
      const invoiceRows = await sql`
        SELECT invoice_id, total_due 
        FROM invoices 
        WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
      `;
      if (invoiceRows.length > 0) {
        const invoice = invoiceRows[0];
        const newTotalDue = Math.max(0, parseFloat(invoice.total_due || "0") - amount);
        const newStatus = newTotalDue < 0.01 ? 'fully paid' : 'partially paid';

        await sql`
          UPDATE invoices
          SET payment_status = ${newStatus},
              total_due = ${newTotalDue}
          WHERE invoice_id = ${invoiceId} AND tenant_id = ${tenantId}
        `;
      }

      await logSystemAction(`Approved payment slip for invoice ${invoiceId}: LKR ${amount}`);
    } else {
      await logSystemAction(`Declined payment slip for invoice ${invoiceId}: LKR ${amount}`);
    }

    await sql`
      UPDATE invoice_payment_slips
      SET status = ${approved ? 'approved' : 'declined'},
          reviewed_at = CURRENT_TIMESTAMP,
          review_note = ${note || null}
      WHERE id = ${id} AND tenant_id = ${tenantId}
    `;

    return { success: true };
  } catch (err: any) {
    console.error("Failed to review payment slip:", err);
    return { success: false, error: err.message };
  }
}

export async function getExpenseBreakdownByMode(mode: string) {
  const tenantId = await getTenantId();
  if (!tenantId) return [];

  let start = '1970-01-01';
  let end = '2099-12-31';

  const now = new Date();
  if (mode === 'This Month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
    end = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0];
  } else if (mode === 'Last Month') {
    start = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().split('T')[0];
    end = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().split('T')[0];
  } else if (mode === 'This Year') {
    start = new Date(now.getFullYear(), 0, 1).toISOString().split('T')[0];
    end = new Date(now.getFullYear(), 11, 31).toISOString().split('T')[0];
  } else if (mode === 'Last Year') {
    start = new Date(now.getFullYear() - 1, 0, 1).toISOString().split('T')[0];
    end = new Date(now.getFullYear() - 1, 11, 31).toISOString().split('T')[0];
  } // Lifetime is default

  const rows = await sql`
    SELECT 
      COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other') as name,
      SUM(amount) as value
    FROM expenses
    WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp
    GROUP BY COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other')
    ORDER BY value DESC
  `;

  const total = rows.reduce((sum, r) => sum + parseFloat(r.value), 0);
  return rows.map(r => {
    const val = parseFloat(r.value);
    return {
      name: r.name || 'Other',
      value: val,
      percentage: total > 0 ? parseFloat(((val / total) * 100).toFixed(1)) : 0
    };
  });
}

export async function getIncomeBreakdownByMode(mode: string) {
  const tenantId = await getTenantId();
  if (!tenantId) return [];

  let start = '1970-01-01';
  let end = '2099-12-31';

  const now = new Date();
  if (mode === 'This Month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
    end = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0];
  } else if (mode === 'Last Month') {
    start = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().split('T')[0];
    end = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().split('T')[0];
  } else if (mode === 'This Year') {
    start = new Date(now.getFullYear(), 0, 1).toISOString().split('T')[0];
    end = new Date(now.getFullYear(), 11, 31).toISOString().split('T')[0];
  } else if (mode === 'Last Year') {
    start = new Date(now.getFullYear() - 1, 0, 1).toISOString().split('T')[0];
    end = new Date(now.getFullYear() - 1, 11, 31).toISOString().split('T')[0];
  } // Lifetime is default

  const rows = await sql`
    SELECT 
      COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other') as name,
      SUM(amount) as value
    FROM incomes
    WHERE tenant_id = ${tenantId} AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp
    GROUP BY COALESCE(NULLIF(INITCAP(LOWER(TRIM(category))), ''), 'Other')
    ORDER BY value DESC
  `;

  const total = rows.reduce((sum, r) => sum + parseFloat(r.value), 0);
  return rows.map(r => {
    const val = parseFloat(r.value);
    return {
      name: r.name || 'Other',
      value: val,
      percentage: total > 0 ? parseFloat(((val / total) * 100).toFixed(1)) : 0
    };
  });
}

export async function getTopClients() {
  const tenantId = await getTenantId();
  if (!tenantId) return [];

  // Lifetime top clients by revenue for the current tenant
  const rows = await sql`
    SELECT 
      COALESCE(c.full_name, inv_c.full_name) as name,
      SUM(i.amount) as value
    FROM incomes i
    LEFT JOIN clients c ON i.client_id = c.id AND c.tenant_id = ${tenantId}
    LEFT JOIN invoices inv ON i.invoice_id = inv.invoice_id AND inv.tenant_id = ${tenantId}
    LEFT JOIN clients inv_c ON (inv_c.id = inv.client_id OR (inv.user_email IS NOT NULL AND LOWER(inv.user_email) = LOWER(inv_c.email))) AND inv_c.tenant_id = ${tenantId}
    WHERE i.tenant_id = ${tenantId}
      AND COALESCE(c.full_name, inv_c.full_name) IS NOT NULL
    GROUP BY COALESCE(c.full_name, inv_c.full_name)
    ORDER BY value DESC
    LIMIT 6
  `;
  return rows.map(r => ({
    name: r.name,
    value: parseFloat(r.value)
  }));
}

export async function getAllLimits(): Promise<string[]> {
  try {
    const tenantId = await getTenantId();
    if (!tenantId) return [];

    const plan = await getTenantPlan();
    const limitsResult = await sql`SELECT * FROM plan_limits WHERE plan = ${plan} LIMIT 1`;
    if (limitsResult.length === 0) return [];
    const dbLimits = limitsResult[0];

    const resources: Array<{ key: string; limit: number }> = [
      { key: 'invoices', limit: dbLimits.max_invoices ?? -1 },
      { key: 'quotations', limit: dbLimits.max_quotations ?? (dbLimits.plan?.toLowerCase() === 'free' ? 50 : -1) },
      { key: 'incomes', limit: dbLimits.max_incomes ?? -1 },
      { key: 'expenses', limit: dbLimits.max_expenses ?? -1 },
      { key: 'clients', limit: dbLimits.max_clients ?? -1 },
    ];

    // If all limits are unlimited (-1), return immediately without any database counts
    const capped = resources.filter(r => r.limit !== -1);
    if (capped.length === 0) return [];

    // Parallelize all checks in a single round-trip instead of 20 sequential queries
    const [tenantRows, invCount, quotCount, incCount, expCount, clientCount] = await Promise.all([
      sql`SELECT lifetime_invoices, lifetime_quotations, lifetime_incomes, lifetime_expenses, lifetime_clients FROM tenants WHERE id = ${tenantId} LIMIT 1`,
      sql`SELECT COUNT(*)::int as count FROM invoices WHERE tenant_id = ${tenantId}`,
      sql`SELECT COUNT(*)::int as count FROM quotations WHERE tenant_id = ${tenantId}`,
      sql`SELECT COUNT(*)::int as count FROM incomes WHERE tenant_id = ${tenantId}`,
      sql`SELECT COUNT(*)::int as count FROM expenses WHERE tenant_id = ${tenantId}`,
      sql`SELECT COUNT(*)::int as count FROM clients WHERE tenant_id = ${tenantId}`,
    ]);

    const t = tenantRows[0] || {};
    const exceeded: string[] = [];

    const currentMap: Record<string, number> = {
      invoices: Math.max(t.lifetime_invoices ?? 0, invCount[0]?.count || 0),
      quotations: Math.max(t.lifetime_quotations ?? 0, quotCount[0]?.count || 0),
      incomes: Math.max(t.lifetime_incomes ?? 0, incCount[0]?.count || 0),
      expenses: Math.max(t.lifetime_expenses ?? 0, expCount[0]?.count || 0),
      clients: Math.max(t.lifetime_clients ?? 0, clientCount[0]?.count || 0),
    };

    for (const r of capped) {
      if ((currentMap[r.key] || 0) >= r.limit) {
        exceeded.push(r.key);
      }
    }

    return exceeded;
  } catch (err) {
    console.error("[getAllLimits] Fast lookup error, fallback:", err);
    return [];
  }
}

export async function getLimitStatus(resource: 'invoices' | 'quotations' | 'incomes' | 'expenses' | 'clients' | 'accounts') {
  const check = await checkLimit(resource);
  return check;
}


