import { NextResponse } from "next/server";
import { requirePermission } from "@/app/(dashboard)/user/actions/rbac";
import { sanitizeCsvValue } from "@/lib/security/csv";
import { checkRateLimit } from "@/lib/security/rate-limit";

export async function GET(req: Request) {
  try {
    const rateCheck = checkRateLimit(req, { prefix: "data-export", limit: 5, windowMs: 60 * 1000 });
    if (!rateCheck.allowed) {
      return new NextResponse("Rate limit exceeded for data export. Please wait a minute.", {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      });
    }

    const { error: rbacError, context } = await requirePermission('export', 'data');
    
    if (rbacError || !context) {
      return new NextResponse(rbacError || "Unauthorized", { status: 403 });
    }

    const { tenantId, sql } = context;

    // Fetch data for export with row cap to protect against memory DoS
    const invoices = await sql`
      SELECT invoice_id, user_email, project_name, total, payment_status, date
      FROM invoices
      WHERE tenant_id = ${tenantId}
      ORDER BY date DESC
      LIMIT 10000
    `;
    const expenses = await sql`
      SELECT category, amount, date, description
      FROM expenses
      WHERE tenant_id = ${tenantId}
      ORDER BY date DESC
      LIMIT 10000
    `;
    const incomes = await sql`
      SELECT category, amount, date, description
      FROM incomes
      WHERE tenant_id = ${tenantId}
      ORDER BY date DESC
      LIMIT 10000
    `;

    // Create a CSV string with formula injection protection
    let csv = "--- INVOICES ---\n";
    csv += "Invoice ID,Client Email,Project,Total,Payment Status,Date\n";
    invoices.forEach(inv => {
      csv += `${sanitizeCsvValue(inv.invoice_id)},${sanitizeCsvValue(inv.user_email)},${sanitizeCsvValue(inv.project_name)},${sanitizeCsvValue(inv.total)},${sanitizeCsvValue(inv.payment_status)},${sanitizeCsvValue(inv.date)}\n`;
    });

    csv += "\n--- EXPENSES ---\n";
    csv += "Category,Amount,Date,Description\n";
    expenses.forEach(exp => {
      csv += `${sanitizeCsvValue(exp.category)},${sanitizeCsvValue(exp.amount)},${sanitizeCsvValue(exp.date)},${sanitizeCsvValue(exp.description)}\n`;
    });

    csv += "\n--- INCOMES ---\n";
    csv += "Category,Amount,Date,Description\n";
    incomes.forEach(inc => {
      csv += `${sanitizeCsvValue(inc.category)},${sanitizeCsvValue(inc.amount)},${sanitizeCsvValue(inc.date)},${sanitizeCsvValue(inc.description)}\n`;
    });

    const { logSystemAction } = await import("@/lib/logger");
    await logSystemAction(`Exported workspace CSV bundle (${invoices.length} invoices, ${expenses.length} expenses, ${incomes.length} incomes)`);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': 'attachment; filename="business_export.csv"',
      },
    });

  } catch (error) {
    console.error("[EXPORT_DATA]", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
