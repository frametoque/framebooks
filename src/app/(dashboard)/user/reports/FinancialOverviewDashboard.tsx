"use client";

import React, { useState, useMemo } from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  ComposedChart,
  Bar,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { useAccentTheme } from "@/lib/theme/useAccentTheme";

const formatCurrencyLKR = (amount: number | null | undefined): string => {
  if (amount === null || amount === undefined || isNaN(amount)) return "LKR 0";
  const rounded = Math.round(amount * 100) / 100;
  const hasDecimals = Math.abs(rounded) % 1 !== 0;
  const num = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rounded);
  return `LKR ${num}`;
};

const formatLKR = (amount: number | null | undefined): string => {
  if (amount === null || amount === undefined || isNaN(amount)) return "0 LKR";
  const rounded = Math.round(amount * 100) / 100;
  const hasDecimals = Math.abs(rounded) % 1 !== 0;
  const num = new Intl.NumberFormat("en-LK", {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rounded);
  return `${num} LKR`;
};

const formatCurrencyLKRDecimals = (amount: number | null | undefined): string => {
  if (amount === null || amount === undefined || isNaN(amount)) return "LKR 0.00";
  const sign = amount < 0 ? "-" : "";
  const num = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(amount));
  return `${sign}LKR ${num}`;
};

interface FinancialOverviewDashboardProps {
  data: {
    totalIncome: number;
    totalExpenses: number;
    netProfit: number;
    profitMargin: string | number;
    businessType?: string | null;
    incomeByService: Array<{ name: string; value: number }>;
    expensesBreakdown: Array<{ name: string; value: number }>;
    journalEntries: Array<{
      id: string;
      rawId: number;
      type: "income" | "expense";
      description: string;
      date: string;
      amount: number;
      category: string;
      paymentMethod: string;
      invoiceId: number | null;
    }>;
  };
  clients: Array<{
    id: number;
    name: string;
    revenue: number | string;
    [key: string]: any;
  }>;
  accounts: Array<{
    id: number;
    name: string;
    ownerName?: string;
    type: string;
    currentBalance?: number;
    balance?: number;
    [key: string]: any;
  }>;
}

// Strict Monochromatic Red Palette for Expenses
const EXPENSES_RED_PALETTE = [
  "#ef4444",
  "#991b1b",
  "#f87171",
  "#b91c1c",
  "#fca5a5",
  "#7f1d1d",
  "#dc2626",
  "#e11d48",
];

export default function FinancialOverviewDashboard({
  data,
  clients,
  accounts,
}: FinancialOverviewDashboardProps) {
  const { accent, chartPalette } = useAccentTheme();

  // Monochromatic palette for income based on user selected color theme
  const incomePalette = useMemo(() => {
    return chartPalette && chartPalette.length > 0
      ? chartPalette
      : ["#22c55e", "#15803d", "#4ade80", "#047857", "#86efac", "#166534", "#10b981", "#a7f3d0"];
  }, [chartPalette]);

  // --- 1. Top Stats Calculations ---
  const totalIncome = Number(data?.totalIncome || 0);
  const totalExpenses = Number(data?.totalExpenses || 0);
  const netProfit = totalIncome - totalExpenses;
  const profitMargin =
    totalIncome > 0 ? ((netProfit / totalIncome) * 100).toFixed(1) : "0.0";
  const spendingRatio =
    totalIncome > 0 ? ((totalExpenses / totalIncome) * 100).toFixed(1) : "0.0";

  const incomeTransactions = useMemo(() => {
    return (data?.journalEntries || []).filter((e) => e.type === "income");
  }, [data?.journalEntries]);

  const incomeTxCount = incomeTransactions.length;
  const averageSale = incomeTxCount > 0 ? totalIncome / incomeTxCount : 0;

  // --- 2. Hero Chart State & Processing ---
  type HeroViewMode = "money_in_out" | "profit_margin" | "total_savings";
  type Granularity = "month" | "week" | "day";

  const [heroViewMode, setHeroViewMode] = useState<HeroViewMode>("money_in_out");
  const [granularity, setGranularity] = useState<Granularity>("month");

  // Group journal entries for hero chart
  const heroChartData = useMemo(() => {
    const entries = [...(data?.journalEntries || [])].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );

    const bucketMap = new Map<
      string,
      { label: string; timestamp: number; income: number; expenses: number }
    >();

    for (const e of entries) {
      const d = new Date(e.date);
      if (isNaN(d.getTime())) continue;

      let key = "";
      let label = "";

      if (granularity === "month") {
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, "0");
        key = `${year}-${month}`;
        label = d.toLocaleDateString("en-US", { month: "short" }) + " " + String(year).slice(2);
      } else if (granularity === "week") {
        const day = d.getDay();
        const diff = d.getDate() - day + (day === 0 ? -6 : 1);
        const monday = new Date(d);
        monday.setDate(diff);
        key = monday.toISOString().slice(0, 10);
        label = monday.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      } else {
        key = d.toISOString().slice(0, 10);
        label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      }

      if (!bucketMap.has(key)) {
        bucketMap.set(key, {
          label,
          timestamp: d.getTime(),
          income: 0,
          expenses: 0,
        });
      }

      const bucket = bucketMap.get(key)!;
      if (e.type === "income") {
        bucket.income += Number(e.amount || 0);
      } else {
        bucket.expenses += Number(e.amount || 0);
      }
    }

    if (bucketMap.size === 0) {
      const fallbackMonths = ["Aug 26", "Sep 26", "Oct 26", "Nov 26"];
      let run = 0;
      return fallbackMonths.map((m) => {
        const inc = totalIncome / 4;
        const exp = totalExpenses / 4;
        const profit = inc - exp;
        run += profit;
        return {
          name: m,
          income: inc,
          expenses: exp,
          netProfit: profit,
          margin: inc > 0 ? (profit / inc) * 100 : 0,
          cumulativeSavings: run,
        };
      });
    }

    let runningSavings = 0;
    return Array.from(bucketMap.entries())
      .sort((a, b) => a[1].timestamp - b[1].timestamp)
      .map(([_, val]) => {
        const inc = Math.round(val.income * 100) / 100;
        const exp = Math.round(val.expenses * 100) / 100;
        const profit = Math.round((inc - exp) * 100) / 100;
        runningSavings = Math.round((runningSavings + profit) * 100) / 100;
        return {
          name: val.label,
          income: inc,
          expenses: exp,
          netProfit: profit,
          margin: inc > 0 ? Number(((profit / inc) * 100).toFixed(1)) : 0,
          cumulativeSavings: runningSavings,
        };
      });
  }, [data?.journalEntries, granularity, totalIncome, totalExpenses]);

  // Highlight Insights Footer calculations
  const heroInsights = useMemo(() => {
    if (heroChartData.length === 0) {
      return {
        bestIncome: { name: "N/A", value: 0 },
        highestSpending: { name: "N/A", value: 0 },
        mostProfitable: { name: "N/A", value: 0 },
        avgMargin: "0.0%",
      };
    }

    let bestIncome = heroChartData[0];
    let highestSpending = heroChartData[0];
    let mostProfitable = heroChartData[0];
    let marginSum = 0;
    let marginCount = 0;

    for (const d of heroChartData) {
      if (d.income > bestIncome.income) bestIncome = d;
      if (d.expenses > highestSpending.expenses) highestSpending = d;
      if (d.netProfit > mostProfitable.netProfit) mostProfitable = d;
      if (d.income > 0) {
        marginSum += d.margin;
        marginCount++;
      }
    }

    const avgMargin =
      marginCount > 0 ? (marginSum / marginCount).toFixed(1) + "%" : `${profitMargin}%`;

    return {
      bestIncome: { name: bestIncome.name, value: bestIncome.income },
      highestSpending: { name: highestSpending.name, value: highestSpending.expenses },
      mostProfitable: { name: mostProfitable.name, value: mostProfitable.netProfit },
      avgMargin,
    };
  }, [heroChartData, profitMargin]);

  // --- 3. Breakdown Donut Charts Dimensions & States ---
  const [incomeDimension, setIncomeDimension] = useState<"service" | "method">("service");
  const [expenseDimension, setExpenseDimension] = useState<"category" | "method">("category");

  const [hoveredIncomeSlice, setHoveredIncomeSlice] = useState<number | null>(null);
  const [hoveredExpenseSlice, setHoveredExpenseSlice] = useState<number | null>(null);

  // Income dataset based on dimension
  const incomeBreakdownData = useMemo(() => {
    if (incomeDimension === "service") {
      return (data?.incomeByService || []).map((item) => ({
        name: item.name || "Other",
        value: Number(item.value || 0),
      }));
    } else {
      const map = new Map<string, number>();
      for (const e of incomeTransactions) {
        const method = (e.paymentMethod || "Other").trim();
        map.set(method, (map.get(method) || 0) + Number(e.amount || 0));
      }
      return Array.from(map.entries())
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value);
    }
  }, [incomeDimension, data?.incomeByService, incomeTransactions]);

  const totalIncomeBreakdown = useMemo(() => {
    return incomeBreakdownData.reduce((s, i) => s + i.value, 0) || totalIncome || 1;
  }, [incomeBreakdownData, totalIncome]);

  // Expenses dataset based on dimension
  const expenseTransactions = useMemo(() => {
    return (data?.journalEntries || []).filter((e) => e.type === "expense");
  }, [data?.journalEntries]);

  const expenseBreakdownData = useMemo(() => {
    if (expenseDimension === "category") {
      return (data?.expensesBreakdown || []).map((item) => ({
        name: item.name || "Other",
        value: Number(item.value || 0),
      }));
    } else {
      const map = new Map<string, number>();
      for (const e of expenseTransactions) {
        const method = (e.paymentMethod || "Other").trim();
        map.set(method, (map.get(method) || 0) + Number(e.amount || 0));
      }
      return Array.from(map.entries())
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value);
    }
  }, [expenseDimension, data?.expensesBreakdown, expenseTransactions]);

  const totalExpenseBreakdown = useMemo(() => {
    return expenseBreakdownData.reduce((s, i) => s + i.value, 0) || totalExpenses || 1;
  }, [expenseBreakdownData, totalExpenses]);

  // --- 4. Top Clients & Sales Share Calculations ---
  const rankedClients = useMemo(() => {
    return [...(clients || [])]
      .map((c) => ({
        id: c.id,
        name: c.name || "Unnamed Client",
        revenue: Number(c.revenue || 0),
      }))
      .filter((c) => c.revenue > 0)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
  }, [clients]);

  const top5ClientsRevenue = useMemo(() => {
    return rankedClients.reduce((s, c) => s + c.revenue, 0);
  }, [rankedClients]);

  const top5Share =
    totalIncome > 0
      ? ((top5ClientsRevenue / totalIncome) * 100).toFixed(1)
      : "0.0";

  const allClientsWithRevenue = useMemo(() => {
    return (clients || []).filter((c) => Number(c.revenue || 0) > 0);
  }, [clients]);

  const avgSalePerClient =
    allClientsWithRevenue.length > 0
      ? totalIncome / allClientsWithRevenue.length
      : 0;

  // --- 5. Future Predictions Calculations ---
  const predictionsData = useMemo(() => {
    const monthlyActualsMap = new Map<string, { income: number; expenses: number }>();
    const entries = data?.journalEntries || [];

    for (const e of entries) {
      const d = new Date(e.date);
      if (isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (!monthlyActualsMap.has(key)) {
        monthlyActualsMap.set(key, { income: 0, expenses: 0 });
      }
      const b = monthlyActualsMap.get(key)!;
      if (e.type === "income") b.income += Number(e.amount || 0);
      else b.expenses += Number(e.amount || 0);
    }

    const sortedMonthKeys = Array.from(monthlyActualsMap.keys()).sort();
    const recentMonths = sortedMonthKeys
      .slice(-3)
      .map((k) => monthlyActualsMap.get(k)!);

    const baseIncome =
      recentMonths.length > 0
        ? recentMonths.reduce((s, m) => s + m.income, 0) / recentMonths.length
        : totalIncome > 0
        ? totalIncome / 3
        : 120000;

    const baseExpense =
      recentMonths.length > 0
        ? recentMonths.reduce((s, m) => s + m.expenses, 0) / recentMonths.length
        : totalExpenses > 0
        ? totalExpenses / 3
        : 60000;

    const currIncome =
      recentMonths.length > 0
        ? recentMonths[recentMonths.length - 1].income
        : baseIncome;
    const prevIncome =
      recentMonths.length > 1
        ? recentMonths[recentMonths.length - 2].income
        : currIncome;

    const growthRate =
      prevIncome > 0
        ? Math.max(-0.25, Math.min(0.25, (currIncome - prevIncome) / prevIncome))
        : 0.05;

    const projectedNextIncome = Math.round(baseIncome * (1 + growthRate * 0.5) * 100) / 100;
    const projectedNextExpense = Math.round(baseExpense * 100) / 100;
    const projectedNextProfit = Math.round((projectedNextIncome - projectedNextExpense) * 100) / 100;

    const incomeMultipliers = [1.0, 1.05, 1.11, 1.08, 1.15, 1.21];
    const expenseMultipliers = [1.0, 1.03, 0.98, 1.05, 1.02, 1.06];

    const now = new Date();
    const nextMonthDate = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const targetMonthBadge = nextMonthDate.toLocaleDateString("en-US", {
      month: "short",
      year: "numeric",
    });

    const chartPoints = [];
    for (let i = 0; i < 6; i++) {
      const futDate = new Date(now.getFullYear(), now.getMonth() + 1 + i, 1);
      const label =
        futDate.toLocaleDateString("en-US", { month: "short" }) +
        " " +
        futDate.getFullYear().toString().slice(2);
      const inc = Math.round(projectedNextIncome * incomeMultipliers[i] * 100) / 100;
      const exp = Math.round(projectedNextExpense * expenseMultipliers[i] * 100) / 100;
      chartPoints.push({
        name: label,
        income: inc,
        expenses: exp,
        expectedProfit: Math.round((inc - exp) * 100) / 100,
      });
    }

    const totalLiquidCash = (accounts || []).reduce(
      (s, a) => s + Math.max(0, Number(a.currentBalance ?? a.balance ?? 0)),
      0
    );
    const moneyWillLastMonths =
      baseExpense > 0 ? (totalLiquidCash / baseExpense).toFixed(1) : "Stable";

    const annualRunRate = projectedNextIncome * 12;

    return {
      targetMonthBadge,
      projectedNextIncome,
      projectedNextExpense,
      projectedNextProfit,
      chartPoints,
      moneyWillLastMonths,
      annualRunRate,
    };
  }, [data?.journalEntries, totalIncome, totalExpenses, accounts]);

  // --- 6. Profit Share Calculation (hidden for single-owner/personal/sole/freelance types; uses Partner accounts only) ---
  const profitShareData = useMemo(() => {
    const companyProfit = Number(netProfit || 0);
    const businessType = (data?.businessType || "").trim();
    const normalizedType = businessType.toLowerCase();
    const isSingleOwnerOrHidden =
      !normalizedType ||
      normalizedType.includes("sole") ||
      normalizedType.includes("freelanc") ||
      normalizedType.includes("individual") ||
      normalizedType.includes("personal");
    const showProfitShare = !isSingleOwnerOrHidden;

    // Separate normal Partner Accounts (capital / business owes partner) from Partner Debt accounts
    const normalPartnerAccounts = (accounts || []).filter((acc) => {
      const t = String(acc.type || "").toLowerCase();
      return t.includes("partner") && !t.includes("debt") && !t.includes("loan");
    });

    const partnerDebtAccounts = (accounts || []).filter((acc) => {
      const t = String(acc.type || "").toLowerCase();
      return t.includes("partner") && (t.includes("debt") || t.includes("loan"));
    });

    const grouped = new Map<string, { name: string; capital: number; debt: number }>();
    const accountIdToGroupKey = new Map<number, string>();

    for (const acc of normalPartnerAccounts) {
      const rawName = (acc.ownerName || acc.name || "Partner").trim();
      const key = rawName.toLowerCase();
      const balance = Number(acc.currentBalance ?? acc.balance ?? 0);
      const existing = grouped.get(key) || { name: rawName, capital: 0, debt: 0 };
      // Normal partner account balance represents capital / owed to partner, never partner debt
      existing.capital += Math.abs(balance);
      grouped.set(key, existing);
      if (acc.id != null) {
        accountIdToGroupKey.set(Number(acc.id), key);
      }
    }

    for (const debtAcc of partnerDebtAccounts) {
      const debtAmount = Math.max(0, Number(debtAcc.currentBalance ?? debtAcc.balance ?? 0));
      if (debtAmount <= 0) continue;

      const linkedId = debtAcc.linkedPartnerId != null ? Number(debtAcc.linkedPartnerId) : null;
      const targetKey = linkedId != null ? accountIdToGroupKey.get(linkedId) : undefined;
      if (targetKey && grouped.has(targetKey)) {
        grouped.get(targetKey)!.debt += debtAmount;
      }
    }

    type ShareRow = {
      name: string;
      share: number;
      capital: number;
      debt: number;
      remaining: number;
      debtPct: number;
    };

    let rows: ShareRow[] = [];
    let subLabel = "";

    if (grouped.size > 0) {
      const entries = Array.from(grouped.values());
      const perShare = companyProfit / entries.length;
      rows = entries.map((entry) => {
        const capital = entry.capital;
        const debt = entry.debt;
        const remaining = perShare - debt;
        const debtPct =
          perShare > 0
            ? Math.min(100, Math.round((debt / perShare) * 100))
            : debt > 0
              ? 100
              : 0;
        return {
          name: entry.name,
          share: perShare,
          capital,
          debt,
          remaining,
          debtPct,
        };
      });
      subLabel = `${formatCurrencyLKRDecimals(perShare)} each`;
    } else {
      subLabel = "No partner accounts yet";
    }

    const segments: Array<{ name: string; value: number; color: string }> = [];
    for (const row of rows) {
      const greenVal = Math.max(0, row.remaining);
      const redVal =
        row.share > 0
          ? Math.max(0, Math.min(row.debt, row.share))
          : Math.max(0, row.debt);
      if (greenVal > 0) {
        segments.push({
          name: `${row.name} (Profit share)`,
          value: greenVal,
          color: "#10b981",
        });
      }
      if (redVal > 0) {
        segments.push({
          name: `${row.name} (Debts)`,
          value: redVal,
          color: "#e11d48",
        });
      }
    }

    const hasData = segments.length > 0;
    const chartSegments = hasData
      ? segments
      : [{ name: "No data", value: 1, color: "rgba(148, 163, 184, 0.2)" }];

    return {
      showProfitShare,
      companyProfit,
      businessType,
      hasPartnerAccounts: grouped.size > 0,
      subLabel,
      rows,
      chartSegments,
      hasData,
    };
  }, [netProfit, data?.businessType, accounts]);

  return (
    <div className="space-y-6">
      {/* =========================================================================
          Hero Chart: "Money Over Time" + "Profit Share"
          ========================================================================= */}
      <div
        className={
          profitShareData.showProfitShare
            ? "grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-4 lg:gap-6 items-stretch"
            : ""
        }
      >
      <div className="bg-card border border-border rounded-3xl p-6 shadow-xs space-y-6 min-w-0">
        {/* Header Controls */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <h2 className="text-base sm:text-lg font-bold text-foreground tracking-tight">Cash Over Time</h2>

          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Switcher */}
            <div className="flex items-center bg-black/5 dark:bg-white/5 border border-border p-1 rounded-2xl">
              <button
                onClick={() => setHeroViewMode("money_in_out")}
                className={`px-3 py-1.5 rounded-xl text-xs transition-all ${
                  heroViewMode === "money_in_out"
                    ? "bg-brand-500 text-accent-foreground font-bold shadow-xs"
                    : "text-gray-400 hover:text-foreground"
                }`}
                style={
                  heroViewMode === "money_in_out"
                    ? { backgroundColor: accent, color: "var(--accent-foreground, #ffffff)" }
                    : undefined
                }
              >
                Cash In vs Out
              </button>
              <button
                onClick={() => setHeroViewMode("profit_margin")}
                className={`px-3 py-1.5 rounded-xl text-xs transition-all ${
                  heroViewMode === "profit_margin"
                    ? "bg-brand-500 text-accent-foreground font-bold shadow-xs"
                    : "text-gray-400 hover:text-foreground"
                }`}
                style={
                  heroViewMode === "profit_margin"
                    ? { backgroundColor: accent, color: "var(--accent-foreground, #ffffff)" }
                    : undefined
                }
              >
                Profit &amp; Margin
              </button>
              <button
                onClick={() => setHeroViewMode("total_savings")}
                className={`px-3 py-1.5 rounded-xl text-xs transition-all ${
                  heroViewMode === "total_savings"
                    ? "bg-brand-500 text-accent-foreground font-bold shadow-xs"
                    : "text-gray-400 hover:text-foreground"
                }`}
                style={
                  heroViewMode === "total_savings"
                    ? { backgroundColor: accent, color: "var(--accent-foreground, #ffffff)" }
                    : undefined
                }
              >
                Total Savings
              </button>
            </div>

            {/* Granularity Switcher */}
            <div className="flex items-center bg-black/5 dark:bg-white/5 border border-border p-1 rounded-2xl">
              {(["month", "week", "day"] as const).map((g) => (
                <button
                  key={g}
                  onClick={() => setGranularity(g)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize transition-all ${
                    granularity === g
                      ? "bg-brand-500 text-accent-foreground font-bold shadow-xs"
                      : "text-gray-400 hover:text-foreground"
                  }`}
                  style={
                    granularity === g
                      ? { backgroundColor: accent, color: "var(--accent-foreground, #ffffff)" }
                      : undefined
                  }
                >
                  {g}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Hero Chart Body */}
        <div className="h-[320px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            {heroViewMode === "money_in_out" ? (
              <AreaChart
                data={heroChartData}
                margin={{ top: 10, right: 10, left: 15, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="heroIncomeGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="heroExpenseGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="rgba(128,128,128,0.15)"
                  vertical={false}
                />
                <XAxis
                  dataKey="name"
                  stroke="#9ca3af"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  stroke="#9ca3af"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) => {
                    if (val >= 1000000) return `${(val / 1000000).toFixed(1)}M`;
                    if (val >= 1000) return `${(val / 1000).toFixed(0)}k`;
                    return `${val}`;
                  }}
                />
                <Tooltip content={<MoneyInOutTooltip accent={accent} />} />
                <Legend
                  verticalAlign="top"
                  align="right"
                  iconType="circle"
                  wrapperStyle={{ fontSize: "12px", paddingBottom: "12px" }}
                />
                <Area
                  type="monotone"
                  dataKey="income"
                  name="Income"
                  stroke="#10b981"
                  strokeWidth={2}
                  fill="url(#heroIncomeGrad)"
                  fillOpacity={1}
                />
                <Area
                  type="monotone"
                  dataKey="expenses"
                  name="Expenses"
                  stroke="#f43f5e"
                  strokeWidth={2}
                  fill="url(#heroExpenseGrad)"
                  fillOpacity={1}
                />
              </AreaChart>
            ) : heroViewMode === "profit_margin" ? (
              <ComposedChart
                data={heroChartData}
                margin={{ top: 10, right: 20, left: 15, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="rgba(128,128,128,0.15)"
                  vertical={false}
                />
                <XAxis
                  dataKey="name"
                  stroke="#9ca3af"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  yAxisId="left"
                  stroke="#9ca3af"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) => {
                    if (Math.abs(val) >= 1000000) return `${(val / 1000000).toFixed(1)}M`;
                    if (Math.abs(val) >= 1000) return `${(val / 1000).toFixed(0)}k`;
                    return `${val}`;
                  }}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  stroke="#38bdf8"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) => `${val}%`}
                />
                <Tooltip content={<ProfitMarginTooltip accent={accent} />} />
                <Legend
                  verticalAlign="top"
                  align="right"
                  iconType="circle"
                  wrapperStyle={{ fontSize: "12px", paddingBottom: "12px" }}
                />
                <Bar
                  yAxisId="left"
                  dataKey="netProfit"
                  name="Net Profit"
                  radius={[4, 4, 0, 0]}
                  barSize={20}
                >
                  {heroChartData.map((entry, index) => (
                    <Cell
                      key={`bar-${index}`}
                      fill={entry.netProfit >= 0 ? accent : "#f43f5e"}
                    />
                  ))}
                </Bar>
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="margin"
                  name="Margin %"
                  stroke="#38bdf8"
                  strokeWidth={2}
                  dot={{ r: 3, fill: "#38bdf8" }}
                />
              </ComposedChart>
            ) : (
              <AreaChart
                data={heroChartData}
                margin={{ top: 10, right: 10, left: 15, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="heroSavingsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={accent} stopOpacity={0.35} />
                    <stop offset="95%" stopColor={accent} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="rgba(128,128,128,0.15)"
                  vertical={false}
                />
                <XAxis
                  dataKey="name"
                  stroke="#9ca3af"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  stroke="#9ca3af"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) => {
                    if (Math.abs(val) >= 1000000) return `${(val / 1000000).toFixed(1)}M`;
                    if (Math.abs(val) >= 1000) return `${(val / 1000).toFixed(0)}k`;
                    return `${val}`;
                  }}
                />
                <Tooltip content={<TotalSavingsTooltip accent={accent} />} />
                <Legend
                  verticalAlign="top"
                  align="right"
                  iconType="circle"
                  wrapperStyle={{ fontSize: "12px", paddingBottom: "12px" }}
                />
                <Area
                  type="monotone"
                  dataKey="cumulativeSavings"
                  name="Total Savings"
                  stroke={accent}
                  strokeWidth={2}
                  fill="url(#heroSavingsGrad)"
                  fillOpacity={1}
                />
              </AreaChart>
            )}
          </ResponsiveContainer>
        </div>

        {/* Highlight Insights Footer - Matches Screenshot 4 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3">
          <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 shadow-2xs">
            <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">BEST INCOME PERIOD</p>
            <p className="text-base font-bold tracking-tight tabular-nums" style={{ color: accent }}>
              {formatCurrencyLKR(heroInsights.bestIncome.value)}
            </p>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">{heroInsights.bestIncome.name || "-"}</p>
          </div>

          <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 shadow-2xs">
            <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">HIGHEST SPENDING PERIOD</p>
            <p className="text-base font-bold text-rose-500 dark:text-rose-400 tracking-tight tabular-nums">
              {formatCurrencyLKR(heroInsights.highestSpending.value)}
            </p>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">{heroInsights.highestSpending.name || "-"}</p>
          </div>

          <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 shadow-2xs">
            <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">MOST PROFITABLE PERIOD</p>
            <p className="text-base font-bold tracking-tight tabular-nums" style={{ color: accent }}>
              {heroInsights.mostProfitable.value < 0 ? "-" : "+"}
              {formatCurrencyLKR(Math.abs(heroInsights.mostProfitable.value))}
            </p>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">{heroInsights.mostProfitable.name || "-"}</p>
          </div>

          <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 shadow-2xs">
            <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">AVERAGE PROFIT MARGIN</p>
            <p className="text-base font-bold text-foreground tracking-tight tabular-nums">
              {heroInsights.avgMargin}
            </p>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">Normal profit rate</p>
          </div>
        </div>
      </div>

      {/* Profit Share Card (multi-owner / company business types only) */}
      {profitShareData.showProfitShare && (
      <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between gap-4 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base sm:text-lg font-bold text-foreground tracking-tight">
            Profit Share
          </h2>
          {profitShareData.businessType && (
            <span className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-black/5 dark:bg-white/10 text-gray-600 dark:text-gray-300 truncate max-w-[140px]" title={profitShareData.businessType}>
              {profitShareData.businessType}
            </span>
          )}
        </div>

        {/* Segmented Donut Chart */}
        <div className="relative h-[220px] w-full flex items-center justify-center">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={profitShareData.chartSegments}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={68}
                outerRadius={90}
                startAngle={90}
                endAngle={-270}
                paddingAngle={profitShareData.hasData && profitShareData.chartSegments.length > 1 ? 4 : 0}
                stroke="none"
                isAnimationActive={true}
              >
                {profitShareData.chartSegments.map((seg, idx) => (
                  <Cell key={`ps-cell-${idx}`} fill={seg.color} />
                ))}
              </Pie>
              {profitShareData.hasData && (
                <Tooltip
                  formatter={(value: any) => formatCurrencyLKRDecimals(Number(value))}
                  contentStyle={{
                    backgroundColor: "var(--card, #111)",
                    borderColor: "var(--border, #333)",
                    borderRadius: "12px",
                    fontSize: "12px",
                  }}
                />
              )}
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-6">
            <span className="text-[10px] font-semibold tracking-wider text-gray-500 dark:text-gray-400 uppercase">
              Company Profit
            </span>
            <span className="text-base sm:text-lg font-bold text-foreground tracking-tight tabular-nums mt-0.5 leading-tight">
              {formatCurrencyLKRDecimals(profitShareData.companyProfit)}
            </span>
            <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 mt-0.5 leading-tight truncate max-w-[140px]">
              {profitShareData.subLabel}
            </span>
          </div>
        </div>

        {/* Legend */}
        <div className="flex items-center justify-center gap-5 text-xs text-gray-600 dark:text-gray-400">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
            <span>Profit share</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-600 inline-block" />
            <span>Debts</span>
          </div>
        </div>

        {/* Partner Breakdown List */}
        <div className="space-y-2.5 max-h-[220px] overflow-y-auto pr-0.5">
          {profitShareData.hasPartnerAccounts ? (
            profitShareData.rows.map((row, idx) => (
              <div
                key={`${row.name}-${idx}`}
                className="bg-black/[0.03] dark:bg-white/[0.04] border border-border/60 rounded-2xl px-3.5 py-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-foreground truncate" title={row.name}>
                    {row.name}
                  </span>
                  <span className="text-xs font-bold text-rose-600 dark:text-rose-400 tabular-nums shrink-0">
                    {row.debtPct}%
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 mt-1 text-[10px] tabular-nums">
                  <span className="text-gray-500 dark:text-gray-400 truncate">
                    {formatCurrencyLKRDecimals(row.share)}{" "}
                    <span className="text-rose-600 dark:text-rose-400">
                      - {formatCurrencyLKRDecimals(row.debt)}
                    </span>
                  </span>
                  <span
                    className={`font-semibold shrink-0 ${
                      row.remaining < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-foreground"
                    }`}
                  >
                    = {formatCurrencyLKRDecimals(row.remaining)}
                  </span>
                </div>
                {row.capital > 0 && (
                  <p className="text-[10px] text-teal-600 dark:text-teal-400 mt-1 tabular-nums">
                    Capital: {formatCurrencyLKRDecimals(row.capital)}
                  </p>
                )}
              </div>
            ))
          ) : (
            <div className="bg-black/[0.03] dark:bg-white/[0.04] border border-dashed border-border rounded-2xl px-3.5 py-4 text-center">
              <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                Add a <span className="font-semibold text-foreground">Partner Account</span> in
                Accounts to track profit share, and link{" "}
                <span className="font-semibold text-foreground">Partner Debt</span> accounts to
                deduct partner debts.
              </p>
            </div>
          )}
        </div>
      </div>
      )}
      </div>

      {/* =========================================================================
          4. Income & Expenses Breakdown (Monochromatic Donut Charts)
          ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6">
        {/* Income Breakdown Card */}
        <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-base sm:text-lg font-bold text-foreground tracking-tight">Income</h3>
              <div className="flex items-center bg-black/5 dark:bg-white/5 border border-border p-1 rounded-2xl">
                <button
                  onClick={() => setIncomeDimension("service")}
                  className={`px-3 py-1.5 rounded-xl text-xs transition-all ${
                    incomeDimension === "service"
                      ? "bg-brand-500 text-accent-foreground font-bold shadow-xs"
                      : "text-gray-400 hover:text-foreground"
                  }`}
                  style={
                    incomeDimension === "service"
                      ? { backgroundColor: accent, color: "var(--accent-foreground, #ffffff)" }
                      : undefined
                  }
                >
                  By Service
                </button>
                <button
                  onClick={() => setIncomeDimension("method")}
                  className={`px-3 py-1.5 rounded-xl text-xs transition-all ${
                    incomeDimension === "method"
                      ? "bg-brand-500 text-accent-foreground font-bold shadow-xs"
                      : "text-gray-400 hover:text-foreground"
                  }`}
                  style={
                    incomeDimension === "method"
                      ? { backgroundColor: accent, color: "var(--accent-foreground, #ffffff)" }
                      : undefined
                  }
                >
                  By Payment Method
                </button>
              </div>
            </div>

            {/* Side-by-Side Donut Chart & Legend */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center mt-2">
              {/* Donut Chart with Centered Text */}
              <div className="relative flex items-center justify-center">
                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={incomeBreakdownData}
                        dataKey="value"
                        cx="50%"
                        cy="50%"
                        innerRadius={62}
                        outerRadius={84}
                        paddingAngle={2}
                        onMouseEnter={(_, index) => setHoveredIncomeSlice(index)}
                        onMouseLeave={() => setHoveredIncomeSlice(null)}
                      >
                        {incomeBreakdownData.map((_, index) => (
                          <Cell
                            key={`income-slice-${index}`}
                            fill={incomePalette[index % incomePalette.length]}
                            opacity={
                              hoveredIncomeSlice === null || hoveredIncomeSlice === index
                                ? 1
                                : 0.35
                            }
                            stroke={hoveredIncomeSlice === index ? "#ffffff" : "none"}
                            strokeWidth={hoveredIncomeSlice === index ? 2 : 0}
                            className="transition-all duration-200 cursor-pointer"
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                {/* Center Text Overlay */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  {hoveredIncomeSlice !== null && incomeBreakdownData[hoveredIncomeSlice] ? (
                    <>
                      <span className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider truncate max-w-[110px]">
                        {incomeBreakdownData[hoveredIncomeSlice].name}
                      </span>
                      <span className="text-sm font-bold text-foreground mt-0.5 tabular-nums">
                        {formatCurrencyLKR(incomeBreakdownData[hoveredIncomeSlice].value)}
                      </span>
                      <span className="text-[10px] font-semibold" style={{ color: accent }}>
                        {(
                          (incomeBreakdownData[hoveredIncomeSlice].value /
                            totalIncomeBreakdown) *
                          100
                        ).toFixed(1)}
                        %
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">TOTAL INCOME</span>
                      <span className="text-sm sm:text-base font-bold text-foreground mt-0.5 tabular-nums">
                        {formatCurrencyLKR(totalIncome)}
                      </span>
                      <span className="text-[10px] font-medium text-gray-500 dark:text-gray-400 mt-0.5">100%</span>
                    </>
                  )}
                </div>
              </div>

              {/* Legend List */}
              <div className="max-h-[220px] overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                {incomeBreakdownData.length === 0 ? (
                  <p className="text-xs text-gray-400 text-center py-4">
                    No income recorded for this period
                  </p>
                ) : (
                  incomeBreakdownData.map((item, index) => {
                    const color = incomePalette[index % incomePalette.length];
                    const pct = ((item.value / totalIncomeBreakdown) * 100).toFixed(1);
                    const isHovered = hoveredIncomeSlice === index;
                    return (
                      <div
                        key={`inc-leg-${index}`}
                        onMouseEnter={() => setHoveredIncomeSlice(index)}
                        onMouseLeave={() => setHoveredIncomeSlice(null)}
                        className={`flex items-center justify-between p-2 rounded-xl transition-all cursor-pointer ${
                          isHovered ? "bg-black/5 dark:bg-white/10 ring-1 ring-border" : "hover:bg-black/[0.03] dark:hover:bg-white/5"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 pr-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: color }}
                          />
                          <span className="text-[11px] font-medium text-foreground truncate">
                            {item.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-semibold text-foreground tabular-nums">
                            {formatCurrencyLKR(item.value)}
                          </span>
                          <span className="text-[10px] font-semibold w-11 text-right tabular-nums" style={{ color: accent }}>
                            {pct}%
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Expenses Breakdown Card */}
        <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-base sm:text-lg font-bold text-foreground tracking-tight">Expenses</h3>
              <div className="flex items-center bg-black/5 dark:bg-white/5 border border-border p-1 rounded-2xl">
                <button
                  onClick={() => setExpenseDimension("category")}
                  className={`px-3 py-1.5 rounded-xl text-xs transition-all ${
                    expenseDimension === "category"
                      ? "bg-brand-500 text-accent-foreground font-bold shadow-xs"
                      : "text-gray-400 hover:text-foreground"
                  }`}
                  style={
                    expenseDimension === "category"
                      ? { backgroundColor: accent, color: "var(--accent-foreground, #ffffff)" }
                      : undefined
                  }
                >
                  By Category
                </button>
                <button
                  onClick={() => setExpenseDimension("method")}
                  className={`px-3 py-1.5 rounded-xl text-xs transition-all ${
                    expenseDimension === "method"
                      ? "bg-brand-500 text-accent-foreground font-bold shadow-xs"
                      : "text-gray-400 hover:text-foreground"
                  }`}
                  style={
                    expenseDimension === "method"
                      ? { backgroundColor: accent, color: "var(--accent-foreground, #ffffff)" }
                      : undefined
                  }
                >
                  By Payment Method
                </button>
              </div>
            </div>

            {/* Side-by-Side Donut Chart & Legend */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center mt-2">
              {/* Donut Chart with Centered Text */}
              <div className="relative flex items-center justify-center">
                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={expenseBreakdownData}
                        dataKey="value"
                        cx="50%"
                        cy="50%"
                        innerRadius={62}
                        outerRadius={84}
                        paddingAngle={2}
                        onMouseEnter={(_, index) => setHoveredExpenseSlice(index)}
                        onMouseLeave={() => setHoveredExpenseSlice(null)}
                      >
                        {expenseBreakdownData.map((_, index) => (
                          <Cell
                            key={`expense-slice-${index}`}
                            fill={
                              EXPENSES_RED_PALETTE[index % EXPENSES_RED_PALETTE.length]
                            }
                            opacity={
                              hoveredExpenseSlice === null || hoveredExpenseSlice === index
                                ? 1
                                : 0.35
                            }
                            stroke={hoveredExpenseSlice === index ? "#ffffff" : "none"}
                            strokeWidth={hoveredExpenseSlice === index ? 2 : 0}
                            className="transition-all duration-200 cursor-pointer"
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                {/* Center Text Overlay */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  {hoveredExpenseSlice !== null && expenseBreakdownData[hoveredExpenseSlice] ? (
                    <>
                      <span className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider truncate max-w-[110px]">
                        {expenseBreakdownData[hoveredExpenseSlice].name}
                      </span>
                      <span className="text-sm font-bold text-foreground mt-0.5 tabular-nums">
                        {formatCurrencyLKR(expenseBreakdownData[hoveredExpenseSlice].value)}
                      </span>
                      <span className="text-[10px] font-semibold text-rose-500 dark:text-rose-400">
                        {(
                          (expenseBreakdownData[hoveredExpenseSlice].value /
                            totalExpenseBreakdown) *
                          100
                        ).toFixed(1)}
                        %
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">TOTAL SPENT</span>
                      <span className="text-sm sm:text-base font-bold text-foreground mt-0.5 tabular-nums">
                        {formatCurrencyLKR(totalExpenses)}
                      </span>
                      <span className="text-[10px] font-medium text-gray-500 dark:text-gray-400 mt-0.5">100%</span>
                    </>
                  )}
                </div>
              </div>

              {/* Legend List */}
              <div className="max-h-[220px] overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                {expenseBreakdownData.length === 0 ? (
                  <p className="text-xs text-gray-400 text-center py-4">
                    No expenses recorded for this period
                  </p>
                ) : (
                  expenseBreakdownData.map((item, index) => {
                    const color =
                      EXPENSES_RED_PALETTE[index % EXPENSES_RED_PALETTE.length];
                    const pct = ((item.value / totalExpenseBreakdown) * 100).toFixed(1);
                    const isHovered = hoveredExpenseSlice === index;
                    return (
                      <div
                        key={`exp-leg-${index}`}
                        onMouseEnter={() => setHoveredExpenseSlice(index)}
                        onMouseLeave={() => setHoveredExpenseSlice(null)}
                        className={`flex items-center justify-between p-2 rounded-xl transition-all cursor-pointer ${
                          isHovered ? "bg-black/5 dark:bg-white/10 ring-1 ring-border" : "hover:bg-black/[0.03] dark:hover:bg-white/5"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 pr-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: color }}
                          />
                          <span className="text-[11px] font-medium text-foreground truncate">
                            {item.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-semibold text-foreground tabular-nums">
                            {formatCurrencyLKR(item.value)}
                          </span>
                          <span className="text-[10px] font-semibold text-rose-500 dark:text-rose-400 w-11 text-right tabular-nums">
                            {pct}%
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          5. Top Clients & Sales Share  AND  6. Future Predictions
          ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6">
        {/* Top Clients & Sales Share Card */}
        <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between">
          <div>
            <h3 className="text-base sm:text-lg font-bold text-foreground tracking-tight mb-4 sm:mb-5">
              Top Clients &amp; Sales Share
            </h3>

            {/* Ranked Horizontal Bars */}
            <div className="space-y-3">
              {rankedClients.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-8">
                  No client sales recorded for this period
                </p>
              ) : (
                rankedClients.map((client, idx) => {
                  const share =
                    totalIncome > 0
                      ? ((client.revenue / totalIncome) * 100).toFixed(1)
                      : "0.0";
                  return (
                    <div key={client.id || idx} className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 space-y-2 shadow-2xs">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="px-2 py-0.5 rounded-lg text-[11px] font-bold border shrink-0"
                            style={{
                              backgroundColor: `${accent}18`,
                              color: accent,
                              borderColor: `${accent}35`,
                            }}
                          >
                            #{idx + 1}
                          </span>
                          <span className="font-semibold text-xs text-foreground truncate">
                            {client.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-bold text-xs text-foreground tabular-nums">
                            {formatCurrencyLKR(client.revenue)}
                          </span>
                          <span
                            className="font-bold text-xs tabular-nums w-11 text-right"
                            style={{ color: accent }}
                          >
                            {share}%
                          </span>
                        </div>
                      </div>

                      {/* Accent Fill Bar */}
                      <div className="h-1.5 w-full bg-black/5 dark:bg-white/5 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${Math.min(100, Math.max(4, Number(share)))}%`,
                            backgroundColor: accent,
                          }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Concentration Stats */}
          <div className="grid grid-cols-2 gap-3 mt-4">
            <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 shadow-2xs">
              <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                TOP 5 CLIENTS SHARE
              </p>
              <p className="text-lg font-bold text-foreground tracking-tight tabular-nums">
                {top5Share}%
              </p>
            </div>

            <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 shadow-2xs">
              <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                AVERAGE SALE PER CLIENT
              </p>
              <p className="text-lg font-bold tracking-tight tabular-nums" style={{ color: accent }}>
                {formatCurrencyLKR(avgSalePerClient)}
              </p>
            </div>
          </div>
        </div>

        {/* Future Predictions Card (Forecasting) - Matches Screenshot 2 */}
        <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-base sm:text-lg font-bold text-foreground tracking-tight">
                Future Predictions
              </h3>
              <div className="flex items-center gap-3.5 text-[11px] font-medium text-gray-400">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-1 rounded-full bg-[#10b981]" />
                  <span>Income</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-1 rounded-full bg-[#f43f5e]" />
                  <span>Expenses</span>
                </div>
              </div>
            </div>

            {/* AreaChart of Upcoming 6 Future Months purely (on top) */}
            <div className="h-[230px] w-full mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={predictionsData.chartPoints}
                  margin={{ top: 10, right: 10, left: 10, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="predIncomeGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="predExpenseGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(128,128,128,0.15)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="name"
                    stroke="#9ca3af"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#9ca3af"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(val) => {
                      if (val >= 1000000) return `${(val / 1000000).toFixed(1)}M`;
                      if (val >= 1000) return `${(val / 1000).toFixed(0)}k`;
                      return `${val}`;
                    }}
                  />
                  <Tooltip content={<PredictionTooltip accent={accent} />} />
                  <Area
                    type="monotone"
                    dataKey="income"
                    name="Income"
                    stroke="#10b981"
                    strokeWidth={2}
                    fill="url(#predIncomeGrad)"
                    fillOpacity={1}
                  />
                  <Area
                    type="monotone"
                    dataKey="expenses"
                    name="Expenses"
                    stroke="#f43f5e"
                    strokeWidth={2}
                    fill="url(#predExpenseGrad)"
                    fillOpacity={1}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* 3 Target Next-Month Metric Boxes Below Chart */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 mt-4">
              <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3 shadow-2xs">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider truncate">EXPECTED INCOME</p>
                  <span className="text-[11px] font-semibold shrink-0" style={{ color: accent }}>
                    {predictionsData.targetMonthBadge}
                  </span>
                </div>
                <p className="text-sm sm:text-base font-bold tabular-nums truncate" style={{ color: accent }}>
                  {formatCurrencyLKR(predictionsData.projectedNextIncome)}
                </p>
              </div>

              <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3 shadow-2xs">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider truncate">EXPECTED EXPENSES</p>
                  <span className="text-[11px] font-semibold shrink-0" style={{ color: accent }}>
                    {predictionsData.targetMonthBadge}
                  </span>
                </div>
                <p className="text-sm sm:text-base font-bold text-rose-500 dark:text-rose-400 tabular-nums truncate">
                  {formatCurrencyLKR(predictionsData.projectedNextExpense)}
                </p>
              </div>

              <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3 shadow-2xs">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider truncate">EXPECTED PROFIT</p>
                  <span className="text-[11px] font-semibold shrink-0" style={{ color: accent }}>
                    {predictionsData.targetMonthBadge}
                  </span>
                </div>
                <p
                  className="text-sm sm:text-base font-bold tabular-nums truncate"
                  style={{ color: predictionsData.projectedNextProfit >= 0 ? accent : "#f43f5e" }}
                >
                  {predictionsData.projectedNextProfit < 0 ? "-" : "+"}
                  {formatCurrencyLKR(Math.abs(predictionsData.projectedNextProfit))}
                </p>
              </div>
            </div>
          </div>

          {/* 2 Forward Indicators */}
          <div className="grid grid-cols-2 gap-3 mt-4">
            <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 shadow-2xs">
              <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">CASH WILL LAST</p>
              <p className="text-base sm:text-lg font-bold tracking-tight tabular-nums" style={{ color: accent }}>
                {predictionsData.moneyWillLastMonths === "Stable"
                  ? "Stable"
                  : `${predictionsData.moneyWillLastMonths} Months`}
              </p>
            </div>

            <div className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 shadow-2xs">
              <p className="text-[10px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                EXPECTED YEARLY SALES
              </p>
              <p className="text-base sm:text-lg font-bold text-foreground tracking-tight tabular-nums">
                {formatCurrencyLKR(predictionsData.annualRunRate)}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// --- Custom Tooltips using user's accent theme ---

function MoneyInOutTooltip({ active, payload, label }: any) {
  if (active && payload && payload.length) {
    const inc = payload.find((p: any) => p.dataKey === "income")?.value || 0;
    const exp = payload.find((p: any) => p.dataKey === "expenses")?.value || 0;
    const profit = inc - exp;
    return (
      <div className="bg-popover border border-border rounded-2xl p-3.5 shadow-2xl backdrop-blur-xl text-xs space-y-2 text-foreground">
        <p className="font-semibold text-gray-500 dark:text-gray-400">{label}</p>
        <div className="flex items-center gap-4 text-xs font-medium">
          <div className="flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full bg-[#10b981]"
            />
            <span className="text-gray-500 dark:text-gray-400">INC:</span>
            <span className="font-semibold text-foreground tabular-nums">{formatLKR(inc)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#f43f5e]" />
            <span className="text-gray-500 dark:text-gray-400">EXP:</span>
            <span className="font-semibold text-foreground tabular-nums">{formatLKR(exp)}</span>
          </div>
        </div>
        <div className="pt-2 border-t border-border flex justify-between items-center gap-4">
          <span className="text-gray-500 dark:text-gray-400">Net Profit:</span>
          <span
            className="font-semibold tabular-nums"
            style={{ color: profit >= 0 ? "#10b981" : "#f43f5e" }}
          >
            {profit >= 0 ? "+" : ""}
            {formatLKR(profit)}
          </span>
        </div>
      </div>
    );
  }
  return null;
}

function ProfitMarginTooltip({ active, payload, label }: any) {
  if (active && payload && payload.length) {
    const profitItem = payload.find((p: any) => p.dataKey === "netProfit");
    const marginItem = payload.find((p: any) => p.dataKey === "margin");
    const profit = profitItem ? Number(profitItem.value || 0) : 0;
    const margin = marginItem ? Number(marginItem.value || 0).toFixed(1) : "0.0";
    return (
      <div className="bg-popover border border-border rounded-2xl p-3.5 shadow-2xl backdrop-blur-xl text-xs space-y-2 text-foreground">
        <p className="font-semibold text-gray-500 dark:text-gray-400">{label}</p>
        <div className="flex items-center justify-between gap-4">
          <span className="text-gray-500 dark:text-gray-400">Net Profit:</span>
          <span
            className="font-semibold tabular-nums"
            style={{ color: profit >= 0 ? "#10b981" : "#f43f5e" }}
          >
            {profit >= 0 ? "+" : ""}
            {formatLKR(profit)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-gray-500 dark:text-gray-400">Margin:</span>
          <span className="font-semibold text-[#38bdf8] tabular-nums">{margin}%</span>
        </div>
      </div>
    );
  }
  return null;
}

function TotalSavingsTooltip({ active, payload, label }: any) {
  if (active && payload && payload.length) {
    const savings = payload[0]?.value || 0;
    return (
      <div className="bg-popover border border-border rounded-2xl p-3.5 shadow-2xl backdrop-blur-xl text-xs space-y-1 text-foreground">
        <p className="font-semibold text-gray-500 dark:text-gray-400">{label}</p>
        <div className="flex items-center justify-between gap-4">
          <span className="text-gray-500 dark:text-gray-400">Total Savings:</span>
          <span
            className="font-semibold tabular-nums"
            style={{ color: savings >= 0 ? "#10b981" : "#f43f5e" }}
          >
            {savings >= 0 ? "+" : ""}
            {formatLKR(savings)}
          </span>
        </div>
      </div>
    );
  }
  return null;
}

function PredictionTooltip({ active, payload, label }: any) {
  if (active && payload && payload.length) {
    const inc = payload.find((p: any) => p.dataKey === "income")?.value || 0;
    const exp = payload.find((p: any) => p.dataKey === "expenses")?.value || 0;
    const profit = inc - exp;
    return (
      <div className="bg-popover border border-border rounded-2xl p-3.5 shadow-2xl backdrop-blur-xl text-xs space-y-2 text-foreground">
        <p className="font-semibold text-gray-500 dark:text-gray-400">{label}</p>
        <div className="flex items-center gap-4 text-xs font-medium">
          <div className="flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full bg-[#10b981]"
            />
            <span className="text-gray-500 dark:text-gray-400">INC:</span>
            <span className="font-semibold text-foreground tabular-nums">{formatLKR(inc)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#f43f5e]" />
            <span className="text-gray-500 dark:text-gray-400">EXP:</span>
            <span className="font-semibold text-foreground tabular-nums">{formatLKR(exp)}</span>
          </div>
        </div>
        <div className="pt-2 border-t border-border flex justify-between items-center gap-4">
          <span className="text-gray-500 dark:text-gray-400">Expected Profit:</span>
          <span
            className="font-semibold tabular-nums"
            style={{ color: profit >= 0 ? "#10b981" : "#f43f5e" }}
          >
            {profit >= 0 ? "+" : ""}
            {formatLKR(profit)}
          </span>
        </div>
      </div>
    );
  }
  return null;
}
