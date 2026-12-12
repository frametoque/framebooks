"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Loader } from "@/components/ui/Loader";
import { useRouter, useSearchParams } from "next/navigation";
import { Percent, Link as LinkIcon, Calculator, Building2, User, Info } from "lucide-react";
import { formatCurrencyLKR } from "@/components/Formatters";
import { MdTrendingUp, MdTrendingDown, MdAttachMoney, MdDownload, MdInsertDriveFile, MdCalendarToday, MdGroup, MdMenuBook, MdSearch, MdCallMade, MdCallReceived, MdShowChart } from "react-icons/md";
import { getReports, getClients } from "../actions/actions";
import AnimatedNumber from "../components/AnimatedNumber";
import AutoFitStatNumber from "../components/AutoFitStatNumber";
import { useAdminDateRange } from "../context/AdminDateRangeContext";
import { useTaxEstimator } from "../context/TaxEstimatorContext";
import WheelDatePicker from "../components/WheelDatePicker";
import { PlanType } from "@/lib/plans";
import { getTenantPlan } from "../actions/plan";
import { UpgradeOverlay } from "../components/UpgradeOverlay";
import { useAccentTheme } from "@/lib/theme/useAccentTheme";

const FinancialOverviewDashboard = dynamic(
  () => import("./FinancialOverviewDashboard"),
  {
    ssr: false,
    loading: () => (
      <div className="h-[420px] w-full bg-card border border-border rounded-3xl animate-pulse" />
    ),
  }
);

export type ReportTab = "overview" | "profit_loss" | "trial_balance" | "general_ledger" | "account_ledger" | "cash_flow" | "balance_sheet" | "tax_summary";

export const REPORT_TAB_TO_SLUG: Record<ReportTab, string> = {
  overview: "overview",
  profit_loss: "profit-loss",
  cash_flow: "cash-flow",
  balance_sheet: "balance-sheet",
  tax_summary: "tax-estimator",
  trial_balance: "trial-balance",
  general_ledger: "general-ledger",
  account_ledger: "account-ledger",
};

export const SLUG_TO_REPORT_TAB: Record<string, ReportTab> = {
  "overview": "overview",
  "profit-loss": "profit_loss",
  "profit_loss": "profit_loss",
  "cash-flow": "cash_flow",
  "cash_flow": "cash_flow",
  "balance-sheet": "balance_sheet",
  "balance_sheet": "balance_sheet",
  "tax-summary": "tax_summary",
  "tax_summary": "tax_summary",
  "tax-estimator": "tax_summary",
  "tax_estimator": "tax_summary",
  "trial-balance": "trial_balance",
  "trial_balance": "trial_balance",
  "general-ledger": "general_ledger",
  "general_ledger": "general_ledger",
  "account-ledger": "account_ledger",
  "account_ledger": "account_ledger",
};

const formatLKR = (amount: number | null | undefined) => {
  const rounded = Math.round((amount || 0) * 100) / 100;
  const hasDecimals = Math.abs(rounded) % 1 !== 0;
  const num = new Intl.NumberFormat('en-LK', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rounded);
  return `${num} LKR`;
};

const RED_PALETTE = ['#EF4444', '#E03C3C', '#D13535', '#C22D2D', '#B32525', '#A41D1D'];

// Sri Lanka Inland Revenue Department (IRD) Individual / Sole Proprietor Progressive Tax Slabs
// Under Inland Revenue Act No. 24 of 2017 as amended by Act No. 45 of 2022
const SRI_LANKA_INDIVIDUAL_SLABS = [
  { name: "Personal Relief (Tax-Free)", rangeLabel: "First 1,200,000 LKR", rate: 0, limit: 1200000 },
  { name: "1st Tax Tier", rangeLabel: "Next 500,000 LKR (1.2M - 1.7M)", rate: 6, limit: 500000 },
  { name: "2nd Tax Tier", rangeLabel: "Next 500,000 LKR (1.7M - 2.2M)", rate: 12, limit: 500000 },
  { name: "3rd Tax Tier", rangeLabel: "Next 500,000 LKR (2.2M - 2.7M)", rate: 18, limit: 500000 },
  { name: "4th Tax Tier", rangeLabel: "Next 500,000 LKR (2.7M - 3.2M)", rate: 24, limit: 500000 },
  { name: "5th Tax Tier", rangeLabel: "Next 500,000 LKR (3.2M - 3.7M)", rate: 30, limit: 500000 },
  { name: "Top Tax Tier", rangeLabel: "Balance exceeding 3,700,000 LKR", rate: 36, limit: Infinity },
];

export const REPORT_TAB_TITLES: Record<ReportTab, string> = {
  overview: "Overview",
  profit_loss: "Profit & Loss",
  cash_flow: "Cash Flow",
  balance_sheet: "Balance Sheet",
  tax_summary: "Tax Estimator",
  trial_balance: "Trial Balance",
  general_ledger: "General Ledger",
  account_ledger: "Account Ledger",
};

// Module-level in-memory caches to prevent redundant DB calls and flicker on tab switches
const reportsDataCache = new Map<string, { data: any; clients: any[]; accounts: any[]; plan: PlanType }>();
const ledgerDataCache = new Map<string, any[]>();

export default function ReportsClient({ initialTab = "overview" }: { initialTab?: ReportTab }) {
  const { chartPalette, accent } = useAccentTheme();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryTab = searchParams.get("tab") ? SLUG_TO_REPORT_TAB[searchParams.get("tab")!] : undefined;
  const { dateRange, startDate, endDate, setStartDate, setEndDate, setDateRange } = useAdminDateRange();
  const [activeTab, setActiveTab] = useState<ReportTab>(initialTab || queryTab || "overview");

  const [data, setData] = useState<any>(() => reportsDataCache.get(`${startDate}_${endDate}`)?.data || null);
  const [clients, setClients] = useState<any[]>(() => reportsDataCache.get(`${startDate}_${endDate}`)?.clients || []);
  const [accounts, setAccounts] = useState<any[]>(() => reportsDataCache.get(`${startDate}_${endDate}`)?.accounts || []);
  const [plan, setPlan] = useState<PlanType>(() => reportsDataCache.get(`${startDate}_${endDate}`)?.plan || 'Free');
  const [loading, setLoading] = useState(() => !reportsDataCache.has(`${startDate}_${endDate}`));

  // Ledger specific state
  const [transactions, setTransactions] = useState<any[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [journalFilter, setJournalFilter] = useState("all");
  const [activePicker, setActivePicker] = useState<"trial_date" | null>(null);

  // Tax Estimator State (synchronized with top bar via TaxEstimatorContext)
  const {
    taxEntityType,
    taxProfitBasis,
    customProfit: customProfitInput,
    customRate: customRateInput,
    additionalDeductions: additionalDeductionsInput,
    setAdditionalDeductions,
  } = useTaxEstimator();

  // Trial balance uses its own local date (not the shared global date) 
  // so switching tabs doesn't re-trigger the main data load.
  const todayStr = new Date().toISOString().split("T")[0];
  const [trialBalanceDate, setTrialBalanceDate] = useState(todayStr);
  const trialStart = "1970-01-01";

  const formatDateFriendly = (dateStr: string) => {
    if (!dateStr) return "";
    const parts = dateStr.split("-");
    if (parts.length !== 3) return dateStr;
    const year = parts[0];
    const monthIdx = parseInt(parts[1]) - 1;
    const day = parseInt(parts[2]);
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${monthNames[monthIdx]} ${day}, ${year}`;
  };

  const [ledgerLoading, setLedgerLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const cacheKey = `${startDate}_${endDate}`;
    const cached = reportsDataCache.get(cacheKey);

    if (cached) {
      setData(cached.data);
      setClients(cached.clients);
      setAccounts(cached.accounts);
      setPlan(cached.plan);
      setLoading(false);
      return;
    }

    setLoading(true);
    async function loadMain() {
      try {
        const [res, cls, accs, currentPlan] = await Promise.all([
          getReports(startDate, endDate),
          getClients(),
          import("../actions/accounts").then(m => m.getAccounts(startDate, endDate)),
          getTenantPlan()
        ]);
        if (!cancelled) {
          reportsDataCache.set(cacheKey, { data: res, clients: cls, accounts: accs, plan: currentPlan });
          setData(res);
          setClients(cls);
          setAccounts(accs);
          setPlan(currentPlan);
        }
      } catch (e) {
        console.error("Failed to load reports", e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadMain();
    return () => { cancelled = true; };
  }, [startDate, endDate]);

  const isLedgerTab = activeTab === "trial_balance" || activeTab === "general_ledger" || activeTab === "account_ledger";

  useEffect(() => {
    if (!isLedgerTab) return;

    let cancelled = false;
    const ledgerStart = activeTab === "trial_balance" ? trialStart : startDate;
    const ledgerEnd   = activeTab === "trial_balance" ? trialBalanceDate : endDate;
    const accountId   = activeTab === "account_ledger" ? selectedAccountId : null;
    const cacheKey    = `${activeTab}_${accountId ?? 'all'}_${ledgerStart}_${ledgerEnd}`;
    const cached      = ledgerDataCache.get(cacheKey);

    if (cached) {
      setTransactions(cached);
      setLedgerLoading(false);
      return;
    }

    setLedgerLoading(true);
    async function loadLedger() {
      try {
        const txs = await import("../actions/accounts").then(m => m.getLedger(accountId, ledgerStart, ledgerEnd));
        if (!cancelled) {
          ledgerDataCache.set(cacheKey, txs);
          setTransactions(txs);
        }
      } catch (e) {
        console.error("Failed to load ledger", e);
      } finally {
        if (!cancelled) setLedgerLoading(false);
      }
    }
    loadLedger();
    return () => { cancelled = true; };
  }, [startDate, endDate, activeTab, selectedAccountId, trialBalanceDate, isLedgerTab]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("reports:tab-change", { detail: activeTab }));
    const title = REPORT_TAB_TITLES[activeTab] || "Reports";
    window.dispatchEvent(new CustomEvent("update-title", { detail: title }));
  }, [activeTab]);

  useEffect(() => {
    // Broadcast the trial balance date for the top-bar display
    if (activeTab === "trial_balance") {
      window.dispatchEvent(new CustomEvent("reports:formatted-date", { detail: formatDateFriendly(trialBalanceDate) }));
    } else {
      window.dispatchEvent(new CustomEvent("reports:formatted-date", { detail: formatDateFriendly(endDate) }));
    }
  }, [endDate, trialBalanceDate, activeTab]);

  useEffect(() => {
    if (initialTab && initialTab !== activeTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  // Handle native browser back / forward navigation seamlessly
  useEffect(() => {
    const handlePopState = () => {
      const pathname = window.location.pathname;
      const match = pathname.match(/\/user\/reports\/?([^/]*)/);
      const slug = match ? match[1] : "";
      if (slug && SLUG_TO_REPORT_TAB[slug]) {
        setActiveTab(SLUG_TO_REPORT_TAB[slug]);
      } else {
        setActiveTab("overview");
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    const handleToggle = () => {
      setActivePicker(prev => prev === "trial_date" ? null : "trial_date");
    };
    window.addEventListener("reports:toggle-datepicker", handleToggle);
    return () => {
      window.removeEventListener("reports:toggle-datepicker", handleToggle);
    };
  }, []);



  if (loading || !data) {
    return (
      <div className="space-y-6">
        {/* Six Stats Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 animate-pulse">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="bg-card border border-border rounded-3xl p-4 sm:p-5 flex items-center gap-3.5 shadow-xs">
              <div className="w-11 h-11 rounded-2xl bg-black/5 dark:bg-white/5 shrink-0" />
              <div className="space-y-2 flex-1 min-w-0">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-16" />
                <div className="h-6 bg-black/10 dark:bg-white/10 rounded-full w-24" />
              </div>
            </div>
          ))}
        </div>

        {/* Tab Buttons Row */}
        <div className="flex flex-wrap items-center gap-2 animate-pulse mb-6">
          {[140, 110, 125, 105, 105, 95, 110, 115].map((w, i) => (
            <div
              key={i}
              className="h-9 bg-card border border-border rounded-full"
              style={{ width: `${w}px` }}
            />
          ))}
        </div>

        {/* 1. Hero Card: Cash Over Time */}
        <div className="bg-card border border-border rounded-3xl p-6 shadow-xs space-y-6 animate-pulse">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div className="h-6 bg-black/10 dark:bg-white/10 rounded-full w-36" />
            <div className="flex flex-wrap items-center gap-2">
              <div className="h-8 w-64 bg-black/5 dark:bg-white/5 border border-border rounded-2xl" />
              <div className="h-8 w-44 bg-black/5 dark:bg-white/5 border border-border rounded-2xl" />
            </div>
          </div>

          {/* Hero Chart Canvas Placeholder */}
          <div className="h-64 sm:h-72 lg:h-80 w-full rounded-2xl bg-black/[0.02] dark:bg-white/[0.02] border border-border/60 flex items-end justify-between gap-4 p-6">
            <div className="w-full h-full flex flex-col justify-between py-2">
              <div className="h-px bg-black/5 dark:bg-white/5 w-full" />
              <div className="h-px bg-black/5 dark:bg-white/5 w-full" />
              <div className="h-px bg-black/5 dark:bg-white/5 w-full" />
              <div className="h-px bg-black/5 dark:bg-white/5 w-full" />
            </div>
          </div>

          {/* Highlight Insights Footer: 3 Metric Columns */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-border pt-4">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-2">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-28" />
                <div className="h-5 bg-black/10 dark:bg-white/10 rounded-full w-24" />
                <div className="h-2.5 bg-black/5 dark:bg-white/5 rounded-full w-20" />
              </div>
            ))}
          </div>
        </div>

        {/* 2. Middle Row: Income & Expenses Breakdown (Monochromatic Donut Charts) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6 animate-pulse">
          {/* Income Breakdown Card */}
          <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between space-y-6">
            <div>
              <div className="flex justify-between items-center mb-6">
                <div className="h-5 bg-black/10 dark:bg-white/10 rounded-full w-24" />
                <div className="h-7 w-40 rounded-2xl bg-black/5 dark:bg-white/5 border border-border" />
              </div>

              {/* Donut Chart Skeleton */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-6 py-4">
                <div className="w-36 h-36 rounded-full border-[14px] border-black/10 dark:border-white/10 shrink-0 flex items-center justify-center">
                  <div className="w-12 h-3 bg-black/10 dark:bg-white/10 rounded-full" />
                </div>
                <div className="space-y-3 w-full sm:w-48">
                  {[...Array(3)].map((_, i) => (
                    <div key={i} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="w-2.5 h-2.5 rounded-full bg-black/15 dark:bg-white/15 shrink-0" />
                        <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-20" />
                      </div>
                      <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-10" />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Bottom Insight Footer */}
            <div className="grid grid-cols-2 gap-3 border-t border-border pt-4">
              <div className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-1.5">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-20" />
                <div className="h-4 bg-black/10 dark:bg-white/10 rounded-full w-16" />
              </div>
              <div className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-1.5">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-20" />
                <div className="h-4 bg-black/10 dark:bg-white/10 rounded-full w-16" />
              </div>
            </div>
          </div>

          {/* Expenses Breakdown Card */}
          <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between space-y-6">
            <div>
              <div className="flex justify-between items-center mb-6">
                <div className="h-5 bg-black/10 dark:bg-white/10 rounded-full w-28" />
                <div className="h-7 w-40 rounded-2xl bg-black/5 dark:bg-white/5 border border-border" />
              </div>

              {/* Donut Chart Skeleton */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-6 py-4">
                <div className="w-36 h-36 rounded-full border-[14px] border-black/10 dark:border-white/10 shrink-0 flex items-center justify-center">
                  <div className="w-12 h-3 bg-black/10 dark:bg-white/10 rounded-full" />
                </div>
                <div className="space-y-3 w-full sm:w-48">
                  {[...Array(3)].map((_, i) => (
                    <div key={i} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="w-2.5 h-2.5 rounded-full bg-black/15 dark:bg-white/15 shrink-0" />
                        <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-20" />
                      </div>
                      <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-10" />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Bottom Insight Footer */}
            <div className="grid grid-cols-2 gap-3 border-t border-border pt-4">
              <div className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-1.5">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-20" />
                <div className="h-4 bg-black/10 dark:bg-white/10 rounded-full w-16" />
              </div>
              <div className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-1.5">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-20" />
                <div className="h-4 bg-black/10 dark:bg-white/10 rounded-full w-16" />
              </div>
            </div>
          </div>
        </div>

        {/* 3. Bottom Row: Top Clients & Future Predictions */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6 animate-pulse">
          {/* Top Clients Card */}
          <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between space-y-6">
            <div>
              <div className="h-5 bg-black/10 dark:bg-white/10 rounded-full w-48 mb-6" />
              <div className="space-y-3">
                {[...Array(3)].map((_, i) => (
                  <div key={i} className="bg-black/[0.02] dark:bg-card border border-border rounded-2xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-32" />
                      <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-16" />
                    </div>
                    <div className="h-2 bg-black/5 dark:bg-white/5 rounded-full w-full" />
                  </div>
                ))}
              </div>
            </div>

            {/* Bottom Insight Footer */}
            <div className="grid grid-cols-2 gap-3 border-t border-border pt-4">
              <div className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-1.5">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-24" />
                <div className="h-4 bg-black/10 dark:bg-white/10 rounded-full w-16" />
              </div>
              <div className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-1.5">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-24" />
                <div className="h-4 bg-black/10 dark:bg-white/10 rounded-full w-16" />
              </div>
            </div>
          </div>

          {/* Future Predictions Card */}
          <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between space-y-6">
            <div>
              <div className="flex justify-between items-center mb-6">
                <div className="h-5 bg-black/10 dark:bg-white/10 rounded-full w-40" />
                <div className="h-4 w-32 rounded-full bg-black/5 dark:bg-white/5" />
              </div>

              {/* Area Chart Skeleton Canvas */}
              <div className="h-48 sm:h-56 lg:h-64 w-full rounded-2xl bg-black/[0.02] dark:bg-white/[0.02] border border-border/60 flex items-end justify-between gap-4 p-6">
                <div className="w-full h-full flex flex-col justify-between py-2">
                  <div className="h-px bg-black/5 dark:bg-white/5 w-full" />
                  <div className="h-px bg-black/5 dark:bg-white/5 w-full" />
                  <div className="h-px bg-black/5 dark:bg-white/5 w-full" />
                </div>
              </div>
            </div>

            {/* Bottom Insight Footer */}
            <div className="grid grid-cols-2 gap-3 border-t border-border pt-4">
              <div className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-1.5">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-24" />
                <div className="h-4 bg-black/10 dark:bg-white/10 rounded-full w-16" />
              </div>
              <div className="p-3 bg-black/[0.02] dark:bg-card border border-border rounded-2xl space-y-1.5">
                <div className="h-3 bg-black/10 dark:bg-white/10 rounded-full w-24" />
                <div className="h-4 bg-black/10 dark:bg-white/10 rounded-full w-16" />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Compute chronological running balance
  let runningBalance = 0;
  const journalEntriesWithBalance = [...(data.journalEntries || [])]
    .reverse() // older transactions first to compute running balance
    .map((entry: any) => {
      if (entry.type === "income") {
        runningBalance += entry.amount;
      } else {
        runningBalance -= entry.amount;
      }
      return {
        ...entry,
        runningBalance
      };
    })
    .reverse(); // back to latest first for display

  // Filter journal entries
  const filteredJournal = journalEntriesWithBalance
    .filter((entry: any) => {
      const matchesSearch = 
        entry.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
        entry.category.toLowerCase().includes(searchTerm.toLowerCase());
      
      if (journalFilter === "income") return matchesSearch && entry.type === "income";
      if (journalFilter === "expense") return matchesSearch && entry.type === "expense";
      return matchesSearch;
    });

  // Top stats calculations
  const totalIncome = Number(data?.totalIncome || 0);
  const totalExpenses = Number(data?.totalExpenses || 0);
  const netProfit = totalIncome - totalExpenses;
  const profitMargin =
    totalIncome > 0 ? ((netProfit / totalIncome) * 100).toFixed(1) : "0.0";
  const activeMonths = new Set<string>();
  for (const e of data?.journalEntries || []) {
    const d = new Date(e.date);
    if (isNaN(d.getTime())) continue;
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    activeMonths.add(`${year}-${month}`);
  }
  const monthCount = activeMonths.size;
  const avgMonthlyIncome = monthCount > 0 ? totalIncome / monthCount : 0;
  const avgMonthlyExpense = monthCount > 0 ? totalExpenses / monthCount : 0;

  // Top 5 clients by revenue for the chart
  const topClientsChart = [...clients]
    .filter((c) => c.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)
    .map((c) => ({ name: c.name, revenue: c.revenue }));

  const statCards = [
    {
      label: "Total Income",
      value: formatLKR(totalIncome),
      icon: MdTrendingUp,
      color: "text-emerald-700 dark:text-green-400",
      bg: "bg-emerald-100/70 dark:bg-green-400/10",
    },
    {
      label: "Total Expenses",
      value: formatLKR(totalExpenses),
      icon: MdTrendingDown,
      color: "text-red-700 dark:text-red-400",
      bg: "bg-red-100/70 dark:bg-red-400/10",
    },
    {
      label: "Net Profit",
      value: `${netProfit < 0 ? "-" : ""}${formatLKR(Math.abs(netProfit))}`,
      icon: MdAttachMoney,
      color: "text-brand-800 dark:text-brand-400",
      bg: "bg-brand-500/15 dark:bg-brand-400/10",
    },
    {
      label: "Profit Margin",
      value: `${profitMargin}%`,
      icon: Percent,
      color: "text-blue-700 dark:text-blue-400",
      bg: "bg-blue-100/70 dark:bg-blue-400/10",
    },
    {
      label: "Avg Monthly Income",
      value: formatLKR(avgMonthlyIncome),
      icon: MdTrendingUp,
      color: "text-emerald-700 dark:text-green-400",
      bg: "bg-emerald-100/70 dark:bg-green-400/10",
    },
    {
      label: "Avg Monthly Expense",
      value: formatLKR(avgMonthlyExpense),
      icon: MdTrendingDown,
      color: "text-red-700 dark:text-red-400",
      bg: "bg-red-100/70 dark:bg-red-400/10",
    },
  ];

  const content = (
    <div className="space-y-6 print:p-0 print:m-0">
      {/* 6 Stats Cards - Styled and sized to match other pages */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {statCards.map((stat, i) => (
          <div
            key={i}
            className="bg-card border border-border rounded-3xl p-4 sm:p-5 flex items-center gap-3.5 shadow-xs hover:shadow-md transition-all min-w-0"
          >
            <div
              className={`p-2.5 sm:p-3 rounded-2xl flex-shrink-0 ${stat.bg}`}
              style={stat.label === "Net Profit" ? { backgroundColor: `${accent}18`, color: accent } : undefined}
            >
              <stat.icon
                className={`w-5 h-5 ${stat.color}`}
                style={stat.label === "Net Profit" ? { color: accent } : undefined}
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-gray-600 dark:text-gray-400 text-xs sm:text-sm font-medium truncate mb-1" title={stat.label}>
                {stat.label}
              </p>
              <AutoFitStatNumber
                value={stat.value}
                maxFontSize={24}
                minFontSize={13}
                style={stat.label === "Net Profit" ? { color: accent } : undefined}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Tabs Row - Styled like Screenshot 5 */}
      <div className="relative flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6 print:hidden">
        {/* Main Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: "overview", label: "Overview Dashboard", icon: <MdShowChart className="w-4 h-4" /> },
            { id: "general_ledger", label: "General Ledger", icon: <MdMenuBook className="w-4 h-4" /> },
            { id: "account_ledger", label: "Account Ledgers", icon: <MdGroup className="w-4 h-4" /> },
            { id: "profit_loss", label: "Profit & Loss", icon: <MdTrendingUp className="w-4 h-4" /> },
            { id: "trial_balance", label: "Trial Balance", icon: <MdInsertDriveFile className="w-4 h-4" /> },
            { id: "cash_flow", label: "Cash Flow", icon: <MdAttachMoney className="w-4 h-4" /> },
            { id: "balance_sheet", label: "Balance Sheet", icon: <MdMenuBook className="w-4 h-4" /> },
            { id: "tax_summary", label: "Tax Estimator", icon: <Calculator className="w-4 h-4" /> },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => {
                const targetTab = t.id as ReportTab;
                setActiveTab(targetTab);
                if (targetTab === 'account_ledger' && accounts.length > 0 && !selectedAccountId) {
                  setSelectedAccountId(accounts[0].id);
                }
                if (targetTab === 'general_ledger') {
                  setSelectedAccountId(null);
                }
                window.history.pushState(null, '', `/user/reports/${REPORT_TAB_TO_SLUG[targetTab]}`);
              }}
              className={`px-5 py-2.5 rounded-full text-xs font-semibold transition-all cursor-pointer border ${
                activeTab === t.id
                  ? "bg-brand-500 text-accent-foreground border-brand-500 font-bold shadow-xs"
                  : "bg-card text-foreground border-border dark:border-white/10 dark:bg-white/5 dark:text-gray-300 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 shadow-2xs"
              }`}
              style={
                activeTab === t.id
                  ? { backgroundColor: accent, borderColor: accent, color: "var(--accent-foreground, #ffffff)" }
                  : undefined
              }
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Datepicker dropdown for trial balance (anchored here) */}
        {activePicker === "trial_date" && (
          <WheelDatePicker
            value={endDate}
            onChange={(date) => {
              setEndDate(date);
              setStartDate("1970-01-01");
            }}
            onClose={() => setActivePicker(null)}
            label="As of Date"
          />
        )}
      </div>

      {activeTab !== "overview" && activeTab !== "profit_loss" && plan !== "Pro Plus" ? (
        <UpgradeOverlay
          title="Advanced Stats & Analytics"
          description="Gain deep insights with general ledgers, trial balances, and detailed profit & loss reports. Upgrade to Pro Plus to unlock this feature."
          requiredPlan="Pro Plus"
        >
          <div />
        </UpgradeOverlay>
      ) : (
        <>
          {activeTab === "overview" && (
            <FinancialOverviewDashboard
              data={data}
              clients={clients}
              accounts={accounts}
            />
          )}

      {(activeTab === "general_ledger" || activeTab === "account_ledger") && (
        <div className="space-y-4">
          {activeTab === "account_ledger" && accounts.find(a => a.id === selectedAccountId) && (() => {
            const selectedAccount = accounts.find(a => a.id === selectedAccountId);
            const periodInflow = transactions.reduce((sum, t) => sum + t.debit, 0);
            const periodOutflow = transactions.reduce((sum, t) => sum + t.credit, 0);
            return (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-card border border-border p-6 rounded-3xl flex items-center gap-4 shadow-xs">
                  <div className="p-4 text-foreground flex shrink-0"><MdMenuBook className="w-6 h-6"/></div>
                  <div><p className="text-xs font-semibold text-gray-700 dark:text-gray-400 uppercase tracking-wider">Account Book Balance</p><p className="text-2xl font-bold text-foreground mt-0.5">{formatLKR(selectedAccount.currentBalance)}</p></div>
                </div>
                <div className="bg-card border border-border p-6 rounded-3xl flex items-center gap-4 shadow-xs">
                  <div className="p-4 text-emerald-700 dark:text-green-400 flex shrink-0"><MdCallMade className="w-6 h-6"/></div>
                  <div><p className="text-xs font-semibold text-gray-700 dark:text-gray-400 uppercase tracking-wider">Period Inflow (Debit)</p><p className="text-2xl font-bold text-emerald-600 dark:text-green-400 mt-0.5">+{formatLKR(periodInflow)}</p></div>
                </div>
                <div className="bg-card border border-border p-6 rounded-3xl flex items-center gap-4 shadow-xs">
                  <div className="p-4 text-rose-700 dark:text-red-400 flex shrink-0"><MdCallReceived className="w-6 h-6"/></div>
                  <div><p className="text-xs font-semibold text-gray-700 dark:text-gray-400 uppercase tracking-wider">Period Outflow (Credit)</p><p className="text-2xl font-bold text-rose-600 dark:text-red-400 mt-0.5">-{formatLKR(periodOutflow)}</p></div>
                </div>
              </div>
            );
          })()}

          <div className="bg-card border border-border rounded-3xl overflow-hidden shadow-xs">
            <div className="p-6 border-b border-border flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div className="flex items-center gap-3">
                {activeTab === 'general_ledger' && (
                  <h2 className="text-lg font-semibold text-foreground">Ledger: All Accounts</h2>
                )}
                {activeTab === 'account_ledger' && (
                  <select value={selectedAccountId || ""} onChange={e => setSelectedAccountId(parseInt(e.target.value))} className="bg-card border border-border rounded-xl px-4 py-2 text-sm outline-none text-foreground shadow-2xs">
                    {accounts.map(a => <option key={a.id} value={a.id} className="bg-card text-foreground">{a.name} ({a.type.split(' ')[0]})</option>)}
                  </select>
                )}
              </div>
              <div className="relative w-full sm:w-64">
                <MdSearch className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400" />
                <input type="text" placeholder="Search descriptions..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full bg-card border border-border rounded-xl pl-9 pr-4 py-2 text-sm outline-none focus:border-brand-500 transition-colors text-foreground placeholder:text-gray-500 dark:placeholder:text-gray-400 shadow-2xs" />
              </div>
            </div>
            
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[800px]">
                <thead>
                  <tr className="border-b border-border bg-slate-50/75 dark:bg-white/[0.02] text-xs text-gray-700 dark:text-gray-400 uppercase tracking-wider font-semibold">
                    <th className="p-4 font-semibold">Date</th>
                    {activeTab === 'general_ledger' && <th className="p-4 font-semibold">Account</th>}
                    <th className="p-4 font-semibold">Description</th>
                    <th className="p-4 font-semibold">Reference</th>
                    <th className="p-4 font-semibold text-right">Debit (+)</th>
                    <th className="p-4 font-semibold text-right">Credit (-)</th>
                    {activeTab === 'account_ledger' && <th className="p-4 font-semibold text-right">Running Balance</th>}
                  </tr>
                </thead>
                <tbody className="text-sm divide-y divide-border">
                  {ledgerLoading ? (
                    <tr><td colSpan={6} className="p-8 text-center text-gray-500 dark:text-gray-400">Loading ledger...</td></tr>
                  ) : transactions.filter(t => t.description.toLowerCase().includes(searchTerm.toLowerCase()) || t.referenceType.toLowerCase().includes(searchTerm.toLowerCase())).length === 0 ? (
                    <tr><td colSpan={6} className="p-8 text-center text-gray-500 dark:text-gray-400">No transactions found for this period.</td></tr>
                  ) : (
                    (() => {
                      let rb = activeTab === 'account_ledger' && selectedAccountId ? (accounts.find(a => a.id === selectedAccountId)?.initialBalance || 0) : 0;
                      
                      const filtered = transactions.filter(t => t.description.toLowerCase().includes(searchTerm.toLowerCase()) || t.referenceType.toLowerCase().includes(searchTerm.toLowerCase()));
                      
                      const withBalance = filtered.map(t => {
                        if (activeTab === 'account_ledger') {
                          rb += t.debit - t.credit;
                        }
                        return { ...t, rb };
                      });

                      return withBalance.reverse().map((t, i) => {
                        const accName = accounts.find(a => a.id === t.accountId)?.name || 'Unknown';
                        const relatedAccName = accounts.find(a => a.id === t.relatedAccountId)?.name || 'Unknown';
                        let displayAccount = accName;
                        if (activeTab === 'general_ledger' && t.referenceType === 'Transfer') {
                          displayAccount = `${accName} → ${relatedAccName}`;
                        }
                        return (
                          <tr key={i} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                            <td className="p-4 text-gray-700 dark:text-gray-300 font-medium">{new Date(t.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                            {activeTab === 'general_ledger' && <td className="p-4 text-gray-700 dark:text-gray-300 text-xs">{displayAccount}</td>}
                            <td className="p-4 text-foreground">{t.description || "-"}</td>
                            <td className="p-4">
                              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium ${t.referenceType === 'Income' ? 'bg-emerald-100/80 text-emerald-800 border border-emerald-200/60 dark:bg-emerald-500/20 dark:text-emerald-400 dark:border-transparent' : t.referenceType === 'Expense' ? 'bg-rose-100/80 text-rose-800 border border-rose-200/60 dark:bg-red-500/20 dark:text-red-500 dark:border-transparent' : 'bg-purple-100/80 text-purple-800 border border-purple-200/60 dark:bg-purple-500/20 dark:text-purple-400 dark:border-transparent'}`}>
                                {t.referenceType.toUpperCase()}
                              </span>
                            </td>
                            <td className="p-4 text-right text-emerald-600 dark:text-green-400 font-semibold">{t.debit > 0 ? `+${formatLKR(t.debit)}` : "-"}</td>
                            <td className="p-4 text-right text-rose-600 dark:text-red-400 font-semibold">{t.credit > 0 ? `-${formatLKR(t.credit)}` : "-"}</td>
                            {activeTab === 'account_ledger' && (
                              <td className={`p-4 text-right font-bold ${t.rb < 0 ? 'text-rose-600 dark:text-red-400' : 'text-emerald-600 dark:text-green-400'}`}>
                                {formatLKR(t.rb)}
                              </td>
                            )}
                          </tr>
                        );
                      });
                    })()
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === "profit_loss" && (
        <div className="space-y-4">
          {/* Income vs Expenses Cards */}
          <div className="bg-card border border-border rounded-3xl p-8 flex flex-col md:flex-row items-center justify-around gap-8 text-center shadow-xs">
            <div className="flex flex-col">
              <span className="text-gray-700 dark:text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2">Income</span>
              <span className="text-2xl font-bold text-emerald-600 dark:text-green-400">{formatLKR(data.totalIncome)}</span>
            </div>
            <div className="hidden md:block text-2xl text-gray-400 font-light">-</div>
            <div className="flex flex-col">
              <span className="text-gray-700 dark:text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2">Expenses</span>
              <span className="text-2xl font-bold text-rose-600 dark:text-red-400">{formatLKR(data.totalExpenses)}</span>
            </div>
            <div className="hidden md:block text-2xl text-gray-400 font-light">=</div>
            <div className="flex flex-col">
              <span className="text-gray-700 dark:text-gray-400 text-xs font-semibold uppercase tracking-wider mb-2">Net Profit</span>
              <span className={`text-2xl font-bold ${data.netProfit >= 0 ? "text-emerald-600 dark:text-green-400" : "text-rose-600 dark:text-red-400"}`}>
                {data.netProfit < 0 ? "-" : ""}{formatLKR(Math.abs(data.netProfit))}
              </span>
            </div>
          </div>

          {/* Accounts Breakdown Table */}
          <div className="bg-card border border-border rounded-3xl p-6 space-y-6 shadow-xs">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <h3 className="text-sm font-bold uppercase tracking-wider text-gray-700 dark:text-gray-400">Accounts</h3>
              <span className="text-xs text-gray-500 dark:text-gray-400 font-medium uppercase tracking-wider">
                {dateRange === "lifetime"
                  ? "Lifetime"
                  : `${new Date(startDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} to ${new Date(endDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`}
              </span>
            </div>

            <div className="space-y-4">
              {/* Income */}
              <div>
                <h4 className="text-sm font-bold text-foreground mb-3">Income</h4>
                <div className="divide-y divide-border pl-4">
                  {data.incomeByService.map((row: any, i: number) => (
                    <div key={i} className="flex justify-between py-3.5 text-sm">
                      <span className="text-gray-700 dark:text-gray-300 font-medium">{row.name}</span>
                      <span className="text-foreground font-semibold">{formatLKR(row.value)}</span>
                    </div>
                  ))}
                  {data.incomeByService.length === 0 && (
                    <div className="flex justify-between py-3.5 text-sm text-gray-500">
                      <span>No income recorded in this period</span>
                      <span>LKR 0.00</span>
                    </div>
                  )}
                  <div className="flex justify-between py-4 text-sm font-bold border-t border-border mt-2">
                    <span className="text-foreground">Total Income</span>
                    <span className="text-foreground">{formatLKR(data.totalIncome)}</span>
                  </div>
                </div>
              </div>

              {/* Expenses */}
              <div>
                <h4 className="text-sm font-bold text-foreground mb-3">Expenses</h4>
                <div className="divide-y divide-border pl-4">
                  {data.expensesBreakdown.map((row: any, i: number) => (
                    <div key={i} className="flex justify-between py-3.5 text-sm">
                      <span className="text-gray-700 dark:text-gray-300 font-medium">{row.name}</span>
                      <span className="text-foreground font-semibold">{formatLKR(row.value)}</span>
                    </div>
                  ))}
                  {data.expensesBreakdown.length === 0 && (
                    <div className="flex justify-between py-3.5 text-sm text-gray-500">
                      <span>No expenses recorded in this period</span>
                      <span>LKR 0.00</span>
                    </div>
                  )}
                  <div className="flex justify-between py-4 text-sm font-bold border-t border-border mt-2">
                    <span className="text-foreground">Total Expenses</span>
                    <span className="text-foreground">{formatLKR(data.totalExpenses)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Footer Margin */}
            <div className="bg-black/[0.02] dark:bg-card rounded-2xl p-5 flex justify-between items-center border border-border">
              <div>
                <div className="text-sm font-bold text-foreground">Net Profit</div>
                <div className="text-[10px] text-gray-500 dark:text-gray-400 uppercase tracking-wider mt-0.5">As a percentage of Total Income</div>
              </div>
              <div className="text-right">
                <div className={`text-lg font-bold ${data.netProfit >= 0 ? "text-emerald-600 dark:text-green-400" : "text-rose-600 dark:text-red-400"}`}>
                  {data.netProfit < 0 ? "-" : ""}{formatLKR(Math.abs(data.netProfit))}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-1 font-medium">{data.profitMargin}%</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === "trial_balance" && (
        <div className="bg-card border border-border rounded-3xl p-6 space-y-6 shadow-xs">
          <div className="flex items-center justify-between border-b border-border pb-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-gray-700 dark:text-gray-400">Accounts</h3>
            <span className="text-xs text-gray-500 dark:text-gray-400 font-medium uppercase tracking-wider">
              As of {new Date(trialBalanceDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border bg-slate-50/75 dark:bg-white/[0.02] text-gray-700 dark:text-gray-400 text-xs font-semibold uppercase tracking-wider">
                  <th className="py-3 px-4 w-1/2 font-semibold">Accounts</th>
                  <th className="py-3 px-4 text-right font-semibold">Debit</th>
                  <th className="py-3 px-4 text-right font-semibold">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-sm">
                {/* Assets Section */}
                <tr className="bg-slate-100/70 dark:bg-card font-bold">
                  <td colSpan={3} className="py-3 px-4 text-foreground text-xs uppercase tracking-wider">Accounts (Assets & Liabilities)</td>
                </tr>
                {accounts.map(acc => {
                  if (acc.currentBalance === 0) return null;
                  return (
                    <tr key={acc.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                      <td className="py-3.5 px-6 text-gray-700 dark:text-gray-300 pl-8 font-medium">
                        {false 
                          ? `${acc.currentBalance < 0 ? 'Capital' : 'Debt'} ${acc.name.replace(/Debts?\s*/i, '')}` 
                          : acc.name}
                      </td>
                      <td className="py-3.5 px-4 text-right text-foreground font-semibold">
                        {acc.currentBalance > 0 ? formatLKR(acc.currentBalance) : "-"}
                      </td>
                      <td className="py-3.5 px-4 text-right text-gray-500 dark:text-gray-400 font-medium">
                        {acc.currentBalance < 0 ? formatLKR(Math.abs(acc.currentBalance)) : "-"}
                      </td>
                    </tr>
                  );
                })}

                {/* Income Section */}
                <tr className="bg-slate-100/70 dark:bg-card font-bold">
                  <td colSpan={3} className="py-3 px-4 text-foreground text-xs uppercase tracking-wider">Income</td>
                </tr>
                {data.incomeByService.map((row: any, i: number) => (
                  <tr key={i} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                    <td className="py-3.5 px-6 text-gray-700 dark:text-gray-300 pl-8 font-medium">{row.name}</td>
                    <td className="py-3.5 px-4 text-right text-gray-400 font-medium">-</td>
                    <td className="py-3.5 px-4 text-right text-foreground font-semibold">{formatLKR(row.value)}</td>
                  </tr>
                ))}
                {data.incomeByService.length === 0 && (
                  <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                    <td className="py-3.5 px-6 text-gray-400 pl-8">No Income Category</td>
                    <td className="py-3.5 px-4 text-right text-gray-400 font-medium">-</td>
                    <td className="py-3.5 px-4 text-right text-gray-400 font-medium">-</td>
                  </tr>
                )}
                <tr className="font-semibold text-gray-700 dark:text-gray-300 bg-slate-50/50 dark:bg-transparent">
                  <td className="py-3.5 px-6 pl-8">Total Income</td>
                  <td className="py-3.5 px-4 text-right text-gray-400 font-medium">-</td>
                  <td className="py-3.5 px-4 text-right text-foreground font-bold">
                    {formatLKR(data.totalIncome)}
                  </td>
                </tr>

                {/* Expenses Section */}
                <tr className="bg-slate-100/70 dark:bg-card font-bold">
                  <td colSpan={3} className="py-3 px-4 text-foreground text-xs uppercase tracking-wider">Expenses</td>
                </tr>
                {data.expensesBreakdown.map((row: any, i: number) => (
                  <tr key={i} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                    <td className="py-3.5 px-6 text-gray-700 dark:text-gray-300 pl-8 font-medium">{row.name}</td>
                    <td className="py-3.5 px-4 text-right text-foreground font-semibold">{formatLKR(row.value)}</td>
                    <td className="py-3.5 px-4 text-right text-gray-400 font-medium">-</td>
                  </tr>
                ))}
                {data.expensesBreakdown.length === 0 && (
                  <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                    <td className="py-3.5 px-6 text-gray-400 pl-8">No Expense Category</td>
                    <td className="py-3.5 px-4 text-right text-gray-400 font-medium">-</td>
                    <td className="py-3.5 px-4 text-right text-gray-400 font-medium">-</td>
                  </tr>
                )}
                <tr className="font-semibold text-gray-700 dark:text-gray-300 bg-slate-50/50 dark:bg-transparent">
                  <td className="py-3.5 px-6 pl-8">Total Expenses</td>
                  <td className="py-3.5 px-4 text-right text-foreground font-bold">
                    {formatLKR(data.totalExpenses)}
                  </td>
                  <td className="py-3.5 px-4 text-right text-gray-400 font-medium">-</td>
                </tr>

                {/* Initial Capital / Opening Balance */}
                {(() => {
                  const totalInit = accounts.reduce((sum, a) => sum + (a.initialBalance || 0), 0);
                  if (totalInit === 0) return null;
                  return (
                    <tr className="font-semibold text-gray-700 dark:text-gray-300">
                      <td className="py-3.5 px-6 pl-8">Net Opening Balance</td>
                      <td className="py-3.5 px-4 text-right text-foreground font-medium">
                        {totalInit < 0 ? formatLKR(Math.abs(totalInit)) : "-"}
                      </td>
                      <td className="py-3.5 px-4 text-right text-foreground font-medium">
                        {totalInit > 0 ? formatLKR(totalInit) : "-"}
                      </td>
                    </tr>
                  );
                })()}

                {/* Grand Totals */}
                {(() => {
                  const totalAccountsDebit = accounts.reduce((sum, a) => sum + (a.currentBalance > 0 ? a.currentBalance : 0), 0);
                  const totalAccountsCredit = accounts.reduce((sum, a) => sum + (a.currentBalance < 0 ? Math.abs(a.currentBalance) : 0), 0);
                  const totalInit = accounts.reduce((sum, a) => sum + (a.initialBalance || 0), 0);
                  
                  const grandTotalDebit = totalAccountsDebit + data.totalExpenses + (totalInit < 0 ? Math.abs(totalInit) : 0);
                  const grandTotalCredit = totalAccountsCredit + data.totalIncome + (totalInit > 0 ? totalInit : 0);
                  return (
                    <tr className="bg-slate-100 dark:bg-white/10 font-bold border-t-2 border-slate-300 dark:border-white/20">
                      <td className="py-4 px-4 text-foreground uppercase tracking-wider">Total for all accounts</td>
                      <td className="py-4 px-4 text-right text-foreground text-base">{formatLKR(grandTotalDebit)}</td>
                      <td className="py-4 px-4 text-right text-foreground text-base">{formatLKR(grandTotalCredit)}</td>
                    </tr>
                  );
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "cash_flow" && data?.advanced && (
        <div className="bg-card border border-border rounded-3xl p-8 overflow-x-auto print:p-0 print:border-none shadow-xs">
          <h2 className="text-2xl font-bold mb-6 text-foreground">Statement of Cash Flows</h2>
          <table className="w-full text-sm text-left">
            <thead className="border-b border-border bg-slate-50/75 dark:bg-white/[0.02] text-gray-700 dark:text-gray-400">
              <tr>
                <th className="py-4 px-4 font-semibold uppercase tracking-wider">Description</th>
                <th className="py-4 px-4 font-semibold uppercase tracking-wider text-right">Amount (LKR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors group">
                <td className="py-4 px-4 font-medium text-foreground">Cash Inflow (Operating Activities)</td>
                <td className="py-4 px-4 text-right text-emerald-600 dark:text-green-400 font-semibold">{formatLKR(data.totalIncome)}</td>
              </tr>
              <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors group">
                <td className="py-4 px-4 font-medium text-foreground pl-8">Customer Payments & Sales</td>
                <td className="py-4 px-4 text-right text-gray-700 dark:text-gray-300">{formatLKR(data.totalIncome)}</td>
              </tr>
              <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors group">
                <td className="py-4 px-4 font-medium text-foreground">Cash Outflow (Operating Activities)</td>
                <td className="py-4 px-4 text-right text-rose-600 dark:text-red-400 font-semibold">({formatLKR(data.totalExpenses)})</td>
              </tr>
              <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors group">
                <td className="py-4 px-4 font-medium text-foreground pl-8">Operating Expenses & Purchases</td>
                <td className="py-4 px-4 text-right text-gray-700 dark:text-gray-300">({formatLKR(data.totalExpenses)})</td>
              </tr>
              <tr className="bg-slate-100 dark:bg-white/10 font-bold border-t-2 border-slate-300 dark:border-white/20">
                <td className="py-4 px-4 text-foreground uppercase tracking-wider">Net Cash Flow from Operations</td>
                <td className={`py-4 px-4 text-right text-base ${data.totalIncome - data.totalExpenses >= 0 ? 'text-emerald-600 dark:text-green-400' : 'text-rose-600 dark:text-red-400'}`}>
                  {formatLKR(data.totalIncome - data.totalExpenses)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {activeTab === "balance_sheet" && data?.advanced && (
        <div className="bg-card border border-border rounded-3xl p-8 overflow-x-auto print:p-0 print:border-none shadow-xs">
          <h2 className="text-2xl font-bold mb-6 text-foreground">Balance Sheet (Statement of Financial Position)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div>
              <h3 className="text-lg font-bold border-b border-border pb-2 mb-4 text-emerald-700 dark:text-brand-400">Assets</h3>
              <table className="w-full text-sm text-left">
                <tbody className="divide-y divide-border">
                  <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                    <td className="py-3 px-2 font-medium text-foreground">Cash and Cash Equivalents (Bank)</td>
                    <td className="py-3 px-2 text-right font-semibold text-foreground">{formatLKR(data.advanced.assets.bankBalance)}</td>
                  </tr>
                  <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                    <td className="py-3 px-2 font-medium text-foreground">Accounts Receivable (Unpaid Invoices)</td>
                    <td className="py-3 px-2 text-right font-semibold text-foreground">{formatLKR(data.advanced.assets.accountsReceivable)}</td>
                  </tr>
                  <tr className="font-bold border-t border-slate-300 dark:border-white/20 bg-slate-50 dark:bg-white/5">
                    <td className="py-3 px-2 text-foreground">Total Assets</td>
                    <td className="py-3 px-2 text-right text-foreground">{formatLKR(data.advanced.assets.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div>
              <h3 className="text-lg font-bold border-b border-border pb-2 mb-4 text-rose-700 dark:text-red-400">Liabilities & Equity</h3>
              <table className="w-full text-sm text-left">
                <tbody className="divide-y divide-border">
                  <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                    <td className="py-3 px-2 font-medium text-gray-700 dark:text-gray-400">Accounts Payable</td>
                    <td className="py-3 px-2 text-right text-gray-700 dark:text-gray-400 font-medium">{formatLKR(data.advanced.liabilities.accountsPayable)}</td>
                  </tr>
                  <tr className="font-bold border-t border-border text-gray-700 dark:text-gray-400">
                    <td className="py-3 px-2">Total Liabilities</td>
                    <td className="py-3 px-2 text-right">{formatLKR(data.advanced.liabilities.total)}</td>
                  </tr>
                  <tr className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors mt-4">
                    <td className="py-3 px-2 font-medium text-emerald-700 dark:text-brand-400">Owner's Equity / Retained Earnings</td>
                    <td className="py-3 px-2 text-right font-semibold text-emerald-700 dark:text-brand-400">{formatLKR(data.advanced.equity)}</td>
                  </tr>
                  <tr className="font-bold border-t border-slate-300 dark:border-white/20 bg-slate-50 dark:bg-white/5">
                    <td className="py-3 px-2 text-foreground">Total Liabilities & Equity</td>
                    <td className="py-3 px-2 text-right text-foreground">{formatLKR(data.advanced.liabilities.total + data.advanced.equity)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === "tax_summary" && (
        (() => {
          const getDays = (s?: string, e?: string) => {
            if (!s || !e) return 365;
            try {
              const d1 = new Date(s);
              const d2 = new Date(e);
              const diff = Math.ceil(Math.abs(d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24)) + 1;
              return diff > 0 ? diff : 365;
            } catch {
              return 365;
            }
          };

          const periodNetProfit = data?.netProfit ?? 0;

          let baseProfit = periodNetProfit;
          if (taxProfitBasis === "custom") {
            const parsed = parseFloat(customProfitInput);
            baseProfit = isNaN(parsed) ? 0 : parsed;
          }

          const additionalDeductions = Math.max(0, parseFloat(additionalDeductionsInput) || 0);
          const taxableProfit = Math.max(0, baseProfit - additionalDeductions);

          let totalEstimatedTax = 0;
          let breakdown: {
            tier: string;
            range: string;
            rate: number;
            taxableInTier: number;
            taxInTier: number;
          }[] = [];

          if (taxEntityType === "corporate") {
            const citRate = 30; // Standard Sri Lanka Corporate Income Tax (CIT)
            totalEstimatedTax = (taxableProfit * citRate) / 100;
            breakdown = [
              {
                tier: "Corporate Income Tax (CIT)",
                range: "Standard Flat Rate under Inland Revenue Act No. 45 of 2022",
                rate: citRate,
                taxableInTier: taxableProfit,
                taxInTier: totalEstimatedTax,
              }
            ];
          } else if (taxEntityType === "custom") {
            const parsedRate = Math.max(0, Math.min(100, parseFloat(customRateInput) || 0));
            totalEstimatedTax = (taxableProfit * parsedRate) / 100;
            breakdown = [
              {
                tier: "Concessionary / Custom Rate",
                range: `Special / Concessionary Sector Rate (${parsedRate}%)`,
                rate: parsedRate,
                taxableInTier: taxableProfit,
                taxInTier: totalEstimatedTax,
              }
            ];
          } else {
            // Sole Proprietor / Individual progressive slabs (Inland Revenue Act)
            let remaining = taxableProfit;
            for (const slab of SRI_LANKA_INDIVIDUAL_SLABS) {
              if (remaining <= 0) {
                breakdown.push({
                  tier: slab.name,
                  range: slab.rangeLabel,
                  rate: slab.rate,
                  taxableInTier: 0,
                  taxInTier: 0,
                });
                continue;
              }

              const taxableInTier = slab.limit === Infinity ? remaining : Math.min(remaining, slab.limit);
              const tierTax = (taxableInTier * slab.rate) / 100;
              totalEstimatedTax += tierTax;
              remaining -= taxableInTier;

              breakdown.push({
                tier: slab.name,
                range: slab.rangeLabel,
                rate: slab.rate,
                taxableInTier: taxableInTier,
                taxInTier: tierTax,
              });
            }
          }

          const effectiveRate = baseProfit > 0 ? ((totalEstimatedTax / baseProfit) * 100).toFixed(1) : "0.0";
          const netProfitAfterTax = baseProfit - totalEstimatedTax;
          const quarterlyTax = totalEstimatedTax / 4;

          return (
            <div className="space-y-6">
              {/* Important Sri Lankan Tax Disclaimer */}
              <div className="bg-amber-500/[0.05] border border-amber-500/20 rounded-2xl p-4 flex items-start gap-3">
                <Info className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed">
                  <strong className="text-foreground">Important Sri Lankan Tax Disclaimer:</strong> This tool calculates an indicative tax estimate using your net accounting profit (total revenue minus allowable expenses) based on the Inland Revenue Act No. 24 of 2017 (as amended by Act No. 45 of 2022). Actual taxable profit for Inland Revenue Department (IRD) returns (Form IT) may require tax adjustments for non-deductible accounting expenses (e.g., disallowed entertainment or motor vehicle lease limits) and capital allowances instead of accounting depreciation. Please consult a licensed Chartered Accountant or tax consultant before submitting your tax return.
                </div>
              </div>

              {/* Four Metric KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
                      Taxable Net Profit
                    </div>
                    <div className="text-2xl font-bold text-foreground">{formatLKR(taxableProfit)}</div>
                  </div>
                  <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 mt-3 pt-3 border-t border-border">
                    <span className="truncate">
                      {taxProfitBasis === "custom" ? "Custom target" : taxProfitBasis === "last year" ? "Last year's profit" : "This year's profit"}
                    </span>
                    <label className="flex items-center gap-1 shrink-0" title="Additional non-taxable exemptions or relief">
                      <span className="text-[10px] text-gray-500">Exemptions:</span>
                      <input
                        type="number"
                        min="0"
                        value={additionalDeductionsInput}
                        onChange={(e) => setAdditionalDeductions(e.target.value)}
                        className="w-16 px-1 py-0.5 rounded border border-border text-foreground text-[11px] font-semibold bg-transparent focus:outline-hidden focus:border-brand-500 text-right"
                        placeholder="0"
                      />
                    </label>
                  </div>
                </div>

                <div className="bg-card border border-amber-500/30 dark:border-amber-500/20 bg-amber-500/[0.03] rounded-3xl p-6 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider mb-2">
                      Estimated Tax Payable
                    </div>
                    <div className="text-2xl font-bold text-amber-600 dark:text-amber-400">{formatLKR(totalEstimatedTax)}</div>
                  </div>
                  <p className="text-xs text-amber-700/80 dark:text-amber-400/80 mt-3 pt-3 border-t border-border">
                    Estimated liability to IRD
                  </p>
                </div>

                <div className="bg-card border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
                      Effective Tax Rate
                    </div>
                    <div className="text-2xl font-bold text-foreground">{effectiveRate}%</div>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-3 pt-3 border-t border-border">
                    {taxEntityType === "corporate" ? "Flat 30% CIT" : taxEntityType === "individual" ? "Blended progressive slabs" : `${customRateInput}% custom`}
                  </p>
                </div>

                <div className="bg-card border border-emerald-500/30 dark:border-emerald-500/20 bg-emerald-500/[0.03] rounded-3xl p-6 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider mb-2">
                      Net Profit After Tax
                    </div>
                    <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{formatLKR(netProfitAfterTax)}</div>
                  </div>
                  <p className="text-xs text-emerald-700/80 dark:text-emerald-400/80 mt-3 pt-3 border-t border-border">
                    Retained business earnings
                  </p>
                </div>
              </div>

              {/* Slabs / Tax Calculation Breakdown Table */}
              <div className="bg-card border border-border rounded-3xl p-6 md:p-8 shadow-xs overflow-x-auto">
                <h3 className="text-lg font-bold text-foreground mb-4">Tax Calculation Breakdown</h3>

                <table className="w-full text-sm text-left">
                  <thead className="border-b border-border bg-slate-50/75 dark:bg-white/[0.02] text-gray-700 dark:text-gray-400">
                    <tr>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-xs">Bracket / Tier</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-xs">Threshold / IRD Range</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-xs text-center">Tax Rate</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-xs text-right">Taxable in Tier (LKR)</th>
                      <th className="py-3 px-4 font-semibold uppercase tracking-wider text-xs text-right">Tax Payable (LKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {breakdown.map((row, i) => (
                      <tr key={i} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.04] transition-colors">
                        <td className="py-3.5 px-4 font-medium text-foreground">{row.tier}</td>
                        <td className="py-3.5 px-4 text-gray-500 dark:text-gray-400 text-xs">{row.range}</td>
                        <td className="py-3.5 px-4 text-center font-semibold text-gray-700 dark:text-gray-300">
                          {row.rate === 0 ? "0% (Free)" : `${row.rate}%`}
                        </td>
                        <td className="py-3.5 px-4 text-right text-gray-700 dark:text-gray-300 font-medium">
                          {formatLKR(row.taxableInTier)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-semibold text-foreground">
                          {formatLKR(row.taxInTier)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-100/75 dark:bg-white/10 font-bold border-t-2 border-slate-300 dark:border-white/20">
                      <td colSpan={3} className="py-4 px-4 text-foreground uppercase tracking-wider text-xs">
                        Total Estimated Business Tax
                      </td>
                      <td className="py-4 px-4 text-right text-foreground font-bold">
                        {formatLKR(taxableProfit)}
                      </td>
                      <td className="py-4 px-4 text-right text-base text-amber-600 dark:text-amber-400 font-bold">
                        {formatLKR(totalEstimatedTax)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Quarterly Advance Tax Payment Schedule */}
              <div className="bg-card border border-border rounded-3xl p-6 md:p-8 shadow-xs">
                <h3 className="text-lg font-bold text-foreground mb-4">Quarterly Advance Tax Payment Schedule</h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
                  {[
                    { quarter: "Quarter 1", period: "1 Apr – 30 Jun", due: "15 August", amount: quarterlyTax },
                    { quarter: "Quarter 2", period: "1 Jul – 30 Sep", due: "15 November", amount: quarterlyTax },
                    { quarter: "Quarter 3", period: "1 Oct – 31 Dec", due: "15 February", amount: quarterlyTax },
                    { quarter: "Quarter 4", period: "1 Jan – 31 Mar", due: "15 May", amount: quarterlyTax },
                  ].map((q, idx) => (
                    <div key={idx} className="bg-slate-50 dark:bg-white/[0.02] border border-border rounded-2xl p-4 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-bold text-foreground uppercase tracking-wider">{q.quarter}</span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-600 dark:text-brand-400">
                            25%
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{q.period}</p>
                      </div>
                      <div className="mt-4 pt-3 border-t border-border">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Due Date: <strong className="text-foreground">{q.due}</strong></div>
                        <div className="text-base font-bold text-foreground mt-1">{formatLKR(q.amount)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })()
      )}
        </>
      )}
    </div>
  );

  return content;
}
