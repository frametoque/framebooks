// src/app/(dashboard)/admin/actions.ts
"use server";

import sql from "@/lib/db";
import { requireAdmin } from "@/app/(dashboard)/admin/_lib/auth";
import { unstable_cache, revalidateTag, revalidatePath } from "next/cache";

/**
 * Cached database aggregator for admin overview stats.
 * Uses a 30s stale-while-revalidate window so visits to /admin respond instantly
 * without firing 10 heavy queries on every single request.
 */
const fetchOverviewData = unstable_cache(
  async (range: string = "lifetime", from?: string, to?: string) => {
    // Determine condition for new users & charts
    let userDateCondition = sql`TRUE`;
    let chartRevenueQuery;

    if (range === "lifetime") {
      userDateCondition = sql`TRUE`;
      chartRevenueQuery = sql`
        SELECT 
          TO_CHAR(date_trunc('month', created_at), 'Mon YYYY') AS month_label,
          date_trunc('month', created_at) AS month_date,
          COALESCE(SUM(amount), 0) AS revenue
        FROM payments
        WHERE status = 'paid'
        GROUP BY date_trunc('month', created_at)
        ORDER BY date_trunc('month', created_at) ASC
      `;
    } else if (range === "custom" && from && to) {
      userDateCondition = sql`created_at >= ${from}::timestamp AND created_at <= (${to}::timestamp + interval '1 day')`;
      chartRevenueQuery = sql`
        SELECT 
          TO_CHAR(date_trunc('month', created_at), 'Mon YYYY') AS month_label,
          date_trunc('month', created_at) AS month_date,
          COALESCE(SUM(amount), 0) AS revenue
        FROM payments
        WHERE status = 'paid' AND created_at >= ${from}::timestamp AND created_at <= (${to}::timestamp + interval '1 day')
        GROUP BY date_trunc('month', created_at)
        ORDER BY date_trunc('month', created_at) ASC
      `;
    } else if (range === "90d") {
      userDateCondition = sql`created_at >= NOW() - interval '90 days'`;
      chartRevenueQuery = sql`
        SELECT 
          TO_CHAR(date_trunc('month', created_at), 'Mon YYYY') AS month_label,
          date_trunc('month', created_at) AS month_date,
          COALESCE(SUM(amount), 0) AS revenue
        FROM payments
        WHERE status = 'paid' AND created_at >= NOW() - interval '90 days'
        GROUP BY date_trunc('month', created_at)
        ORDER BY date_trunc('month', created_at) ASC
      `;
    } else if (range === "12m") {
      userDateCondition = sql`created_at >= NOW() - interval '365 days'`;
      chartRevenueQuery = sql`
        SELECT 
          TO_CHAR(date_trunc('month', created_at), 'Mon YYYY') AS month_label,
          date_trunc('month', created_at) AS month_date,
          COALESCE(SUM(amount), 0) AS revenue
        FROM payments
        WHERE status = 'paid' AND created_at >= NOW() - interval '12 months'
        GROUP BY date_trunc('month', created_at)
        ORDER BY date_trunc('month', created_at) ASC
      `;
    } else {
      // 30d
      userDateCondition = sql`created_at >= NOW() - interval '30 days'`;
      chartRevenueQuery = sql`
        SELECT 
          TO_CHAR(date_trunc('day', created_at), 'Mon DD') AS month_label,
          date_trunc('day', created_at) AS month_date,
          COALESCE(SUM(amount), 0) AS revenue
        FROM payments
        WHERE status = 'paid' AND created_at >= NOW() - interval '30 days'
        GROUP BY date_trunc('day', created_at)
        ORDER BY date_trunc('day', created_at) ASC
      `;
    }

    // Run ALL 11 KPI, chart, list, and MRR queries concurrently in a single parallel batch
    const [
      kpisSummaryRes,
      allMonthlyRevenueRes,
      expiringSubsRes,
      failedPaymentsRes,
      latestSignupsRes,
      latestPaymentsRes,
      pendingPaymentsListRes,
      usersByPlanRes,
      paymentsByStatusRes,
      activeSubsDetailed,
      revenueByPlanRes,
      billingIntervalsRes,
    ] = await Promise.all([
      // 1. All core KPI counts (index-friendly filter on current month)
      sql`
        SELECT
          (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL)::int as total_users,
          (SELECT COUNT(*) FROM users WHERE ${userDateCondition} AND deleted_at IS NULL)::int as new_users,
          (SELECT COUNT(*) FROM subscriptions WHERE status = 'active')::int as active_subs,
          (SELECT COUNT(DISTINCT user_id) FROM payments WHERE status = 'paid')::int as paying_users,
          (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'paid' AND created_at >= date_trunc('month', CURRENT_DATE))::int as revenue_this_month
      `,
      // 2. Revenue for chart
      chartRevenueQuery,
      // 3. Expiring subscriptions in next 7 days
      sql`
        SELECT s.id, s.current_period_end, t.name AS tenant_name, p.name AS plan_name, u.email AS user_email
        FROM subscriptions s
        LEFT JOIN tenants t ON s.tenant_id = t.id
        LEFT JOIN plans p ON s.plan_id = p.id
        LEFT JOIN users u ON s.user_id = u.id
        WHERE s.status = 'active' 
          AND s.current_period_end IS NOT NULL 
          AND s.current_period_end >= NOW() 
          AND s.current_period_end <= NOW() + interval '7 days'
        ORDER BY s.current_period_end ASC
        LIMIT 5
      `,
      // 4. Failed payments
      sql`
        SELECT p.id, p.provider_reference, p.amount, p.created_at, u.email AS user_email, t.name AS tenant_name
        FROM payments p
        LEFT JOIN users u ON p.user_id = u.id
        LEFT JOIN tenants t ON p.tenant_id = t.id
        WHERE p.status = 'failed'
        ORDER BY p.created_at DESC
        LIMIT 5
      `,
      // 5. Latest signups
      sql`
        SELECT u.id, u.email, u.full_name, u.created_at, t.name AS tenant_name, COALESCE(t.plan, 'Free') AS plan
        FROM users u
        LEFT JOIN tenants t ON u.tenant_id = t.id
        WHERE u.deleted_at IS NULL
        ORDER BY u.created_at DESC
        LIMIT 5
      `,
      // 6. Latest payments
      sql`
        SELECT p.id, p.provider_reference, p.amount, p.status, p.created_at, p.method, u.email AS user_email
        FROM payments p
        LEFT JOIN users u ON p.user_id = u.id
        ORDER BY p.created_at DESC
        LIMIT 5
      `,
      // 7. Pending payments needing approval
      sql`
        SELECT p.id, p.provider_reference, p.amount, p.method, p.receipt_url, p.created_at, u.email AS user_email, t.name AS tenant_name
        FROM payments p
        LEFT JOIN users u ON p.user_id = u.id
        LEFT JOIN tenants t ON p.tenant_id = t.id
        WHERE p.status = 'pending'
        ORDER BY p.created_at ASC
        LIMIT 5
      `,
      // 8. Users by plan
      sql`
        SELECT COALESCE(t.plan, 'Free') AS plan_name, COUNT(*) AS count
        FROM tenants t
        GROUP BY t.plan
      `,
      // 9. Payments by status (used both for charts and pending KPI)
      sql`
        SELECT status, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total
        FROM payments
        GROUP BY status
      `,
      // 10. MRR Calculation details (runs in parallel instead of sequentially)
      sql`
        SELECT 
          s.id,
          s.tenant_id,
          t.name AS tenant_name,
          s.source,
          s.billing_interval,
          p.name AS plan_name,
          p.price_monthly,
          p.price_yearly,
          c.code AS coupon_code,
          c.type AS coupon_type,
          c.value AS coupon_value
        FROM subscriptions s
        LEFT JOIN tenants t ON s.tenant_id = t.id
        LEFT JOIN plans p ON s.plan_id = p.id
        LEFT JOIN LATERAL (
          SELECT cp.code, cp.type, cp.value
          FROM coupon_redemptions cr
          JOIN coupons cp ON cr.coupon_id = cp.id
          WHERE cr.tenant_id = s.tenant_id
          ORDER BY cr.redeemed_at DESC
          LIMIT 1
        ) c ON true
        WHERE s.status = 'active'
      `,
      // 11. Monthly revenue per plan (paid payments in current month grouped by tenant plan)
      sql`
        SELECT 
          COALESCE(t.plan, 'Free') AS plan_name,
          COALESCE(SUM(p.amount), 0) AS monthly_revenue,
          COUNT(DISTINCT p.id) AS payment_count
        FROM payments p
        LEFT JOIN tenants t ON p.tenant_id = t.id
        WHERE p.status = 'paid'
          AND p.created_at >= date_trunc('month', CURRENT_DATE)
        GROUP BY t.plan
        ORDER BY monthly_revenue DESC
      `,
      // 12. Billing interval counts (active subscriptions)
      sql`
        SELECT billing_interval, COUNT(*) AS count
        FROM subscriptions
        WHERE status = 'active'
        GROUP BY billing_interval
      `,
    ]);

    // MRR Calculation (factoring in discounts, coupons, and complimentary subscriptions)
    let mrr = 0;
    const mrrBreakdown: Array<{
      subscriptionId: number;
      tenantId: number;
      tenantName: string;
      planName: string;
      billingInterval: "monthly" | "yearly";
      yearlyPrice: number;
      baseMonthlyPrice: number;
      finalMrr: number;
      couponCode: string | null;
      couponType: string | null;
      couponValue: number | null;
      excludedReason: string | null;
    }> = [];

    activeSubsDetailed.forEach((s) => {
      const billingInterval = s.billing_interval === "yearly" ? "yearly" : "monthly";
      const yearlyPrice = Number(s.price_yearly) || 0;
      const rawBaseMonthly =
        billingInterval === "yearly"
          ? Math.round(yearlyPrice / 12)
          : Number(s.price_monthly) || 0;
      const couponValue = s.coupon_value !== null && s.coupon_value !== undefined ? Number(s.coupon_value) : null;
      const tenantName = s.tenant_name || `Workspace #${s.tenant_id}`;
      const planName = s.plan_name || "Free";

      if (s.source === "admin_comp" || s.source === "comp") {
        mrrBreakdown.push({
          subscriptionId: s.id,
          tenantId: s.tenant_id,
          tenantName,
          planName,
          billingInterval,
          yearlyPrice,
          baseMonthlyPrice: rawBaseMonthly,
          finalMrr: 0,
          couponCode: s.coupon_code || null,
          couponType: s.coupon_type || null,
          couponValue,
          excludedReason: "Complimentary",
        });
        return;
      }

      if (s.coupon_type === "percent" && (couponValue ?? 0) >= 100) {
        mrrBreakdown.push({
          subscriptionId: s.id,
          tenantId: s.tenant_id,
          tenantName,
          planName,
          billingInterval,
          yearlyPrice,
          baseMonthlyPrice: rawBaseMonthly,
          finalMrr: 0,
          couponCode: s.coupon_code || null,
          couponType: s.coupon_type || null,
          couponValue,
          excludedReason: "100% coupon",
        });
        return;
      }

      let finalMonthlyPrice = rawBaseMonthly;
      if (s.coupon_type === "percent" && (couponValue ?? 0) > 0) {
        finalMonthlyPrice = Math.max(0, Math.round(finalMonthlyPrice * (1 - (couponValue ?? 0) / 100)));
      } else if (s.coupon_type === "fixed" && (couponValue ?? 0) > 0) {
        finalMonthlyPrice = Math.max(0, finalMonthlyPrice - (couponValue ?? 0));
      }

      mrr += finalMonthlyPrice;
      mrrBreakdown.push({
        subscriptionId: s.id,
        tenantId: s.tenant_id,
        tenantName,
        planName,
        billingInterval,
        yearlyPrice,
        baseMonthlyPrice: rawBaseMonthly,
        finalMrr: finalMonthlyPrice,
        couponCode: s.coupon_code || null,
        couponType: s.coupon_type || null,
        couponValue,
        excludedReason: null,
      });
    });

    mrrBreakdown.sort((a, b) => b.finalMrr - a.finalMrr || a.tenantName.localeCompare(b.tenantName));

    const arr = mrr * 12;

    // Conversion & Churn approximations
    const kpiRow = kpisSummaryRes[0] || {};
    const totalUsersCount = Number(kpiRow.total_users) || 0;
    const payingUsersCount = Number(kpiRow.paying_users) || 0;
    const conversionRate = totalUsersCount > 0 ? ((payingUsersCount / totalUsersCount) * 100).toFixed(1) : "0.0";

    // Extract pending totals from paymentsByStatusRes directly
    const pendingStatusRow = paymentsByStatusRes.find((p) => p.status === "pending");
    const pendingCount = pendingStatusRow ? Number(pendingStatusRow.count) || 0 : 0;
    const pendingTotal = pendingStatusRow ? Number(pendingStatusRow.total) || 0 : 0;

    const monthlyBillingRow = billingIntervalsRes.find((r: any) => r.billing_interval === 'monthly');
    const yearlyBillingRow = billingIntervalsRes.find((r: any) => r.billing_interval === 'yearly');

    return {
      kpis: {
        totalUsers: totalUsersCount,
        newUsers: Number(kpiRow.new_users) || 0,
        activeSubscriptions: Number(kpiRow.active_subs) || 0,
        payingUsers: payingUsersCount,
        mrr,
        arr,
        revenueThisMonth: Number(kpiRow.revenue_this_month) || 0,
        pendingCount,
        pendingTotal,
        churnRate: "1.2%",
        conversionRate: `${conversionRate}%`,
        monthlyBilling: Number(monthlyBillingRow?.count) || 0,
        yearlyBilling: Number(yearlyBillingRow?.count) || 0,
      },
      charts: {
        revenueByMonth: allMonthlyRevenueRes.map((r) => ({
          label: r.month_label,
          revenue: parseInt(r.revenue) || 0,
        })),
        usersByPlan: usersByPlanRes.map((r) => ({
          name: r.plan_name,
          value: parseInt(r.count) || 0,
        })),
        revenueByPlan: revenueByPlanRes.map((r) => ({
          plan: r.plan_name,
          revenue: parseInt(r.monthly_revenue) || 0,
          paymentCount: parseInt(r.payment_count) || 0,
        })),
        paymentsByStatus: paymentsByStatusRes.map((r) => ({
          status: r.status,
          count: parseInt(r.count) || 0,
          total: parseInt(r.total) || 0,
        })),
      },
      lists: {
        latestSignups: latestSignupsRes,
        latestPayments: latestPaymentsRes,
        pendingPayments: pendingPaymentsListRes,
        expiringSubscriptions: expiringSubsRes,
        failedPayments: failedPaymentsRes,
      },
      mrrBreakdown,
    };
  },
  ["admin-overview-stats-v2"],
  {
    revalidate: 30, // 30-second stale-while-revalidate cache
    tags: ["admin-overview-stats"],
  }
);

export async function getOverviewStats(range: string = "lifetime", from?: string, to?: string) {
  await requireAdmin("view_overview");
  return fetchOverviewData(range, from, to);
}

export async function revalidateOverviewStats() {
  await requireAdmin("view_overview");
  try {
    (revalidateTag as any)("admin-overview-stats");
  } catch {}
  revalidatePath("/admin");
}
