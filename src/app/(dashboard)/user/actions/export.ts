"use server";

import sql from "@/lib/db";
import { auth } from '@/lib/auth';
import { requirePermission } from "./rbac";
import { sanitizeCsvValue } from "@/lib/security/csv";
import { logSystemAction } from "@/lib/logger";

function jsonToCsv(items: any[]) {
  if (!items || items.length === 0) return "";
  
  const header = Object.keys(items[0]).join(",");
  const rows = items.map(item => {
    return Object.values(item).map(val => sanitizeCsvValue(val)).join(",");
  });

  return [header, ...rows].join("\n");
}

export async function exportData(type: "invoices" | "incomes" | "expenses" | "clients") {
  const { userId } = await auth();
  if (!userId) return { success: false, error: "Unauthorized" };

  const userRows = await sql`SELECT tenant_id, role FROM users WHERE id = ${Number(userId) || 0}`;
  if (!userRows || userRows.length === 0) return { success: false, error: "User not found" };
  const { tenant_id: tenantId, role } = userRows[0];

  if (role !== 'owner') return { success: false, error: "Only the workspace owner can export data." };

  const tenantRows = await sql`SELECT plan FROM tenants WHERE id = ${tenantId}`;
  const plan = tenantRows[0]?.plan || 'Free';
  if (plan !== 'Pro' && plan !== 'Pro Plus') {
    return { success: false, error: "Data export is only available on Pro and Pro Plus plans." };
  }

  let data = [];
  try {
    switch (type) {
      case "invoices":
        data = await sql`SELECT invoice_id, user_email, project_name, date, subtotal, tax_rate, discount, total, advance, total_due, payment_status, work_status, currency, category FROM invoices WHERE tenant_id = ${tenantId} ORDER BY date DESC LIMIT 10000`;
        break;
      case "incomes":
        data = await sql`SELECT id, date, amount, category, description, payment_method, invoice_id FROM incomes WHERE tenant_id = ${tenantId} ORDER BY date DESC LIMIT 10000`;
        break;
      case "expenses":
        data = await sql`SELECT id, date, amount, category, description, payment_method FROM expenses WHERE tenant_id = ${tenantId} ORDER BY date DESC LIMIT 10000`;
        break;
      case "clients":
        data = await sql`SELECT id, full_name, email, phone, company, address FROM clients WHERE tenant_id = ${tenantId} ORDER BY created_at DESC LIMIT 10000`;
        break;
      default:
        return { success: false, error: "Invalid export type" };
    }

    const csv = jsonToCsv(data);
    await logSystemAction(`Exported ${type} CSV (${data.length} rows)`);
    return { success: true, csv };
  } catch (error: any) {
    console.error("Export error:", error);
    return { success: false, error: "Failed to export data" };
  }
}

export async function exportReport(reportType: "profit_loss" | "cash_flow" | "balance_sheet", startDate?: string, endDate?: string) {
  const { userId } = await auth();
  if (!userId) return { success: false, error: "Unauthorized" };

  const userRows = await sql`SELECT tenant_id, role FROM users WHERE id = ${Number(userId) || 0}`;
  if (!userRows || userRows.length === 0) return { success: false, error: "User not found" };
  const { tenant_id: tenantId, role } = userRows[0];

  if (role !== 'owner') return { success: false, error: "Only the workspace owner can export reports." };

  const tenantRows = await sql`SELECT plan FROM tenants WHERE id = ${tenantId}`;
  const plan = tenantRows[0]?.plan || 'Free';
  if (plan !== 'Pro' && plan !== 'Pro Plus') {
    return { success: false, error: "Report export is only available on Pro and Pro Plus plans." };
  }

  try {
    const { getReports } = await import('./actions');
    const reports = await getReports(startDate, endDate);
    
    let csv = "";
    
    if (reportType === 'profit_loss') {
      csv = `Category,Amount\nIncome,\n`;
      reports.incomeByService.forEach((i: any) => csv += `${sanitizeCsvValue(i.name)},${sanitizeCsvValue(i.value)}\n`);
      csv += `Total Income,${sanitizeCsvValue(reports.totalIncome)}\n\nExpenses,\n`;
      reports.expensesBreakdown.forEach((e: any) => csv += `${sanitizeCsvValue(e.name)},${sanitizeCsvValue(e.value)}\n`);
      csv += `Total Expenses,${sanitizeCsvValue(reports.totalExpenses)}\n\n`;
      csv += `Net Profit,${sanitizeCsvValue(reports.netProfit)}\n`;
    }
    
    if (reportType === 'balance_sheet') {
      csv = `Category,Amount\nAssets,\nBank Balance,${sanitizeCsvValue(reports.advanced.assets.bankBalance)}\nAccounts Receivable,${sanitizeCsvValue(reports.advanced.assets.accountsReceivable)}\nTotal Assets,${sanitizeCsvValue(reports.advanced.assets.total)}\n\n`;
      csv += `Liabilities,\nAccounts Payable,0\nTotal Liabilities,0\n\n`;
      csv += `Equity,\nRetained Earnings,${sanitizeCsvValue(reports.advanced.assets.total)}\nTotal Equity,${sanitizeCsvValue(reports.advanced.assets.total)}\n`;
    }
    
    if (reportType === 'cash_flow') {
      csv = `Date,Type,Description,Category,Amount\n`;
      reports.journalEntries.forEach((j: any) => {
        csv += `${sanitizeCsvValue(j.date)},${sanitizeCsvValue(j.type)},${sanitizeCsvValue(j.description)},${sanitizeCsvValue(j.category)},${sanitizeCsvValue(j.amount)}\n`;
      });
    }

    await logSystemAction(`Exported ${reportType} report CSV`);
    return { success: true, csv };
  } catch (error: any) {
    console.error("Export report error:", error);
    return { success: false, error: "Failed to export report" };
  }
}
