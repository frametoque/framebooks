"use client";
import { Loader } from "@/components/ui/Loader";


import { useEffect, useState, useMemo } from "react";
import { Edit2, Loader2, CheckCircle2, FolderOpen, Printer } from "lucide-react";
import { MdAccountBalanceWallet, MdTrendingUp, MdAdd, MdDelete, MdRemoveRedEye, MdClose, MdDownload } from "react-icons/md";
import Link from "next/link";
import { computeQuotationPdfAmounts } from "@/lib/invoice-layout/currency";
import { useRouter } from "next/navigation";
import { 
  getQuotations, 
  deleteQuotation, 
  confirmQuotation,
  getBankAccounts,
  getQuotationById
} from "../actions/actions";
import AnimatedNumber from "../components/AnimatedNumber";
import { useAdminDateRange } from "../context/AdminDateRangeContext";
import { useAppLock } from "../components/AppLockProvider";
import { useRole } from "../context/RoleContext";
import { getTenantInfo } from "../actions/tenants";
import { useConfirm } from '@/components/ui/ConfirmProvider';
import Image from "next/image";
import { categoryMatches } from "@/lib/categoryUtils";

const filters = ["All", "Web dev", "Graphic design", "Video editing", "Photography", "Videography"];

const formatLKR = (amount: number) => {
  const rounded = Math.round((amount || 0) * 100) / 100;
  const hasDecimals = Math.abs(rounded) % 1 !== 0;
  const num = new Intl.NumberFormat('en-LK', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rounded);
  return `${num} LKR`;
};

export default function QuotationsPage() {
  const { confirm } = useConfirm();
  const router = useRouter();
  const { requireAuth } = useAppLock();
  const { role } = useRole();
  const [activeFilter, setActiveFilter] = useState("All");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [viewingReceipt, setViewingReceipt] = useState<any | null>(null);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [confirmingLoading, setConfirmingLoading] = useState(false);
  const { startDate, endDate } = useAdminDateRange();

  // Project name modal state
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [pendingConfirmRow, setPendingConfirmRow] = useState<any | null>(null);
  const [projectNameInput, setProjectNameInput] = useState("");
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [selectedBankAccountId, setSelectedBankAccountId] = useState<string>("");

  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [tenantPlan, setTenantPlan] = useState<string>("Free");
  const [tenantInfo, setTenantInfo] = useState<any>(null);

  const handleDownloadPDF = async (row: any) => {
    setDownloadingId(row.id);
    try {
      const [q, tInfo] = await Promise.all([
        getQuotationById(row.id.toString()),
        getTenantInfo(),
      ]);
      if (!q) {
        alert("Failed to load quotation details");
        return;
      }

      const layoutDef = q.layout_snapshot || q.active_layout_definition;
      const qNum = q.quotation_number || q.quotationNumber || `QT-${String(q.id).padStart(4, "0")}`;
      const amounts = computeQuotationPdfAmounts(q);
      if (layoutDef) {
        const { downloadInvoiceWithLayout } = await import("@/lib/invoice-layout/export-pdf");
        await downloadInvoiceWithLayout({
          invoice: {
            ...q,
            invoice_id: qNum,
            quotation_id: qNum,
            ...amounts,
          },
          tenantInfo: tInfo,
          plan: tInfo?.plan || "Free",
          layoutDef,
          fileName: `${qNum}.pdf`,
        });
        return;
      }
      
      // Create a temporary hidden div
      const element = document.createElement("div");
      element.style.position = "absolute";
      element.style.left = "-9999px";
      element.style.top = "-9999px";
      element.style.width = "800px";
      element.style.padding = "40px";
      element.style.background = "#ffffff";
      element.style.color = "#000000";
      element.style.fontFamily = "sans-serif";
      
      const esc = (v: unknown) =>
        String(v ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");

      // Basic HTML for the quotation (all dynamic values HTML-escaped)
      element.innerHTML = `
        <h1 style="font-size: 24px; font-weight: bold; margin-bottom: 20px;">Quotation ${esc(qNum)}</h1>
        <p><strong>Project:</strong> ${esc(q.description || "Project")}</p>
        <p><strong>Date:</strong> ${esc(new Date(q.date).toLocaleDateString())}</p>
        <p><strong>Client Name:</strong> ${esc(q.client_name || "")}</p>
        <p><strong>Client Email:</strong> ${esc(q.email || "")}</p>
        <br/><br/>
        <table style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr style="border-bottom: 1px solid #ccc; text-align: left;">
              <th style="padding: 8px;">Description</th>
              <th style="padding: 8px;">Qty</th>
              <th style="padding: 8px;">Rate</th>
              <th style="padding: 8px;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${(q.items || []).map((item: any) => `
              <tr style="border-bottom: 1px solid #eee;">
                <td style="padding: 8px;">${esc(item.description)}</td>
                <td style="padding: 8px;">${esc(item.quantity)}</td>
                <td style="padding: 8px;">${esc(parseFloat(item.rate ?? item.price ?? 0).toFixed(2))}</td>
                <td style="padding: 8px;">${esc(parseFloat(item.total ?? 0).toFixed(2))}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <br/>
        <div style="text-align: right;">
          <p><strong>Subtotal:</strong> ${amounts.subtotal.toFixed(2)}</p>
          <p><strong>Discount:</strong> ${amounts.discount.toFixed(2)}</p>
          <p><strong>Total:</strong> ${amounts.total.toFixed(2)}</p>
          <p><strong>Total Due:</strong> ${amounts.total_due.toFixed(2)}</p>
        </div>
      `;
      
      document.body.appendChild(element);
      
      const [{ default: domtoimage }, { jsPDF }] = await Promise.all([
        import('dom-to-image-more'),
        import('jspdf'),
      ]);

      const imgData = await domtoimage.toJpeg(element, {
        bgcolor: '#ffffff',
        quality: 1.0,
        width: 800 * 2,
        height: element.offsetHeight * 2,
        style: {
          transform: 'scale(2)',
          transformOrigin: 'top left',
          width: '800px',
          height: element.offsetHeight + 'px'
        }
      });
      document.body.removeChild(element);
      
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = (element.offsetHeight * 2 * pdfWidth) / (800 * 2);
      
      pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
      pdf.save(`${qNum}.pdf`);
    } catch (err) {
      console.error("PDF generation failed:", err);
      alert("Failed to generate PDF. Please try again.");
    } finally {
      setDownloadingId(null);
    }
  };

  const handlePrintQuotation = async (row: any) => {
    setPrintingId(row.id);
    try {
      let tInfo = tenantInfo;
      let tPlan = tenantPlan;
      if (!tInfo) {
        tInfo = await getTenantInfo();
        setTenantInfo(tInfo);
        tPlan = tInfo?.plan || "Free";
        setTenantPlan(tPlan);
      }

      const q = await getQuotationById(row.id.toString());
      if (!q) {
        alert("Failed to load quotation details for printing");
        return;
      }

      const layoutDef = q.layout_snapshot || q.active_layout_definition;
      const qNum = q.quotation_number || q.quotationNumber || `QT-${String(q.id).padStart(4, "0")}`;
      const amounts = computeQuotationPdfAmounts(q);
      if (layoutDef) {
        const { printInvoiceWithLayout } = await import("@/lib/invoice-layout/export-pdf");
        await printInvoiceWithLayout({
          invoice: {
            ...q,
            invoice_id: qNum,
            quotation_id: qNum,
            ...amounts,
          },
          tenantInfo: tInfo,
          plan: tPlan,
          layoutDef,
        });
        return;
      }

      // Fallback: render HTML and print
      const element = document.createElement("div");
      element.style.position = "absolute";
      element.style.left = "-9999px";
      element.style.top = "-9999px";
      element.style.width = "800px";
      element.style.padding = "40px";
      element.style.background = "#ffffff";
      element.style.color = "#000000";
      element.style.fontFamily = "sans-serif";

      const esc = (v: unknown) =>
        String(v ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");

      const itemsHtml = (q.items && q.items.length > 0) ? q.items.map((item: any) => `
        <tr style="border-bottom: 1px solid #e5e7eb;">
          <td style="padding: 12px 0;">${esc(item.description)}</td>
          <td style="padding: 12px 0; text-align: center;">${esc(item.quantity)}</td>
          <td style="padding: 12px 0; text-align: right;">${esc(formatLKR(item.rate))}</td>
          <td style="padding: 12px 0; text-align: right; font-weight: bold;">${esc(formatLKR(item.quantity * item.rate))}</td>
        </tr>
      `).join("") : `
        <tr style="border-bottom: 1px solid #e5e7eb;">
          <td style="padding: 12px 0;">${esc(q.description || 'Services')}</td>
          <td style="padding: 12px 0; text-align: center;">1</td>
          <td style="padding: 12px 0; text-align: right;">${esc(formatLKR(q.amount))}</td>
          <td style="padding: 12px 0; text-align: right; font-weight: bold;">${esc(formatLKR(q.amount))}</td>
        </tr>
      `;

      element.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 40px;">
          <div>
            <h1 style="font-size: 28px; font-weight: bold; margin: 0; color: #111827;">QUOTATION</h1>
            <p style="color: #6b7280; margin: 4px 0 0 0;">QT-${esc(String(q.id).padStart(5, '0'))}</p>
          </div>
          <div style="text-align: right;">
            <p style="font-weight: bold; margin: 0; font-size: 16px;">${esc(tInfo?.company_name || 'FrameBooks')}</p>
            <p style="color: #6b7280; margin: 4px 0 0 0;">Date: ${esc(q.date)}</p>
          </div>
        </div>
        <div style="margin-bottom: 40px; background: #f9fafb; padding: 20px; border-radius: 8px;">
          <p style="color: #6b7280; font-size: 12px; text-transform: uppercase; margin: 0 0 8px 0; font-weight: bold;">Quotation For:</p>
          <p style="font-size: 16px; font-weight: bold; margin: 0 0 4px 0;">${esc(q.client_name || (q as any).client || 'Client')}</p>
          ${q.billing_address ? `<p style="color: #4b5563; margin: 0; white-space: pre-line;">${esc(q.billing_address)}</p>` : ''}
        </div>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 40px;">
          <thead>
            <tr style="border-bottom: 2px solid #e5e7eb; color: #4b5563; font-size: 14px;">
              <th style="text-align: left; padding: 8px 0;">Description</th>
              <th style="text-align: center; padding: 8px 0; width: 80px;">Qty</th>
              <th style="text-align: right; padding: 8px 0; width: 120px;">Rate</th>
              <th style="text-align: right; padding: 8px 0; width: 140px;">Amount</th>
            </tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <div style="display: flex; justify-content: flex-end;">
          <div style="width: 250px;">
            <div style="display: flex; justify-content: space-between; padding: 8px 0; border-top: 2px solid #111827; font-weight: bold; font-size: 16px;">
              <span>Total:</span>
              <span>${esc(formatLKR(q.amount))}</span>
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(element);

      const [{ default: domtoimage }, { jsPDF }] = await Promise.all([
        import('dom-to-image-more'),
        import('jspdf'),
      ]);

      const imgData = await domtoimage.toPng(element, { quality: 1.0 });
      document.body.removeChild(element);

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = (element.offsetHeight * 2 * pdfWidth) / (800 * 2);
      pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
      pdf.autoPrint();
      const blob = pdf.output('blob');
      const { printPdfBlob } = await import("@/lib/invoice-layout/export-pdf");
      printPdfBlob(blob);
    } catch (err: any) {
      console.error("Direct quotation print failed:", err);
      alert("Failed to print quotation: " + (err?.message || String(err)));
    } finally {
      setPrintingId(null);
    }
  };

  const loadData = async (showSkeleton = false) => {
    if (showSkeleton) setLoading(true);
    try {
      const res = await getQuotations(startDate, endDate);
      setData(res);
    } catch (e) {
      console.error("Failed to load quotations", e);
    } finally {
      if (showSkeleton) setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await getQuotations(startDate, endDate);
        if (!cancelled) setData(res);
      } catch (e) {
        console.error("Failed to load quotations", e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [startDate, endDate]);

  useEffect(() => {
    async function init() {
      try {
        const [banks, tInfo] = await Promise.all([
          getBankAccounts(),
          getTenantInfo(),
        ]);
        setBankAccounts(banks);
        if (banks.length > 0) {
          const def = banks.find((a: any) => a.is_default === 1) || banks[0];
          setSelectedBankAccountId(def.id.toString());
        }
        setTenantInfo(tInfo);
        setTenantPlan(tInfo?.plan || "Free");
      } catch (e) {
        console.error("Failed to load initial data", e);
      }
    }
    init();
  }, []);

  // Step 1: open modal to ask for project name
  const handleConfirmProject = (quotationId: number, quotationData: any) => {
    setPendingConfirmRow({ id: quotationId, ...quotationData });
    setProjectNameInput(quotationData.desc || "");
    setShowProjectModal(true);
  };

  // Step 2: submit after admin enters project name
  const handleConfirmSubmit = async () => {
    if (!pendingConfirmRow) return;
    if (!projectNameInput.trim()) {
      alert("Please enter a project name.");
      return;
    }
    setConfirmingId(pendingConfirmRow.id);
    setConfirmingLoading(true);
    setShowProjectModal(false);
    try {
      const bankId = selectedBankAccountId ? parseInt(selectedBankAccountId) : null;
      await confirmQuotation(pendingConfirmRow.id, pendingConfirmRow, projectNameInput.trim(), bankId);
      await loadData();
      alert("Quotation confirmed! Invoice has been created.");
    } catch (e) {
      console.error("Failed to confirm quotation", e);
      alert("Failed to confirm quotation");
    } finally {
      setConfirmingLoading(false);
      setConfirmingId(null);
      setPendingConfirmRow(null);
      setProjectNameInput("");
    }
  };

const handleDelete = async (id: number) => {
  const quotation = data.items.find((q: any) => q.id === id);
  const isConfirmed = quotation?.status === 'confirmed';
  const message = isConfirmed
    ? "This quotation has a linked invoice. Deleting it will also delete the invoice. Are you sure?"
    : "Are you sure you want to delete this quotation?";

  if (await confirm(message)) {
    requireAuth(async () => {
      try {
        await deleteQuotation(id);
        await loadData();
      } catch (e) {
        console.error("Failed to delete", e);
        alert("Failed to delete quotation");
      }
    });
  }
};

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="bg-transparent border border-border rounded-3xl p-7 flex items-center gap-4 animate-pulse">
              <div className="p-3 rounded-2xl bg-card w-12 h-12" />
              <div className="space-y-2 flex-1">
                <div className="h-4 bg-card rounded-full w-24" />
                <div className="h-6 bg-white/10 rounded-full w-32" />
              </div>
            </div>
          ))}
        </div>
        
        <div className="bg-transparent border border-border rounded-3xl p-6 animate-pulse space-y-4">
          <div className="h-6 bg-white/10 rounded-full w-48 mb-6" />
          {[...Array(5)].map((_, i) => (
            <div key={i} className="flex justify-between items-center py-4 border-b border-border last:border-0">
              <div className="space-y-2 flex-1">
                <div className="h-4 bg-white/10 rounded-full w-1/3" />
                <div className="h-3 bg-card rounded-full w-1/4" />
              </div>
              <div className="h-6 bg-white/10 rounded-full w-20" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const stats = [
    { label: "Total Quotations", value: data.items.length.toString(), icon: MdAccountBalanceWallet, color: "text-blue-600 dark:text-blue-400", bg: "bg-blue-100/70 dark:bg-blue-400/10" },
    { label: "Confirmed", value: data.confirmedCount.toString(), icon: CheckCircle2, color: "text-emerald-700 dark:text-green-400", bg: "bg-emerald-100/70 dark:bg-green-400/10" },
    { label: "Total Value", value: formatLKR(data.totalValue), icon: MdTrendingUp, color: "text-emerald-700 dark:text-brand-400", bg: "bg-emerald-100/70 dark:bg-brand-400/10" },
  ];

  const filteredQuotations = data.items.filter((row: any) => 
    categoryMatches(row.category, activeFilter)
  );

  const getStatusColor = (status: string) => {
    switch(status) {
      case 'confirmed': return 'bg-emerald-100/70 border-emerald-200/60 text-emerald-700 dark:bg-green-500/10 dark:border-green-500/30 dark:text-green-400';
      case 'sent': return 'bg-blue-100/70 border-blue-200/60 text-blue-700 dark:bg-blue-500/10 dark:border-blue-500/30 dark:text-blue-400';
      case 'draft': return 'bg-slate-100 border-slate-200/80 text-slate-700 dark:bg-gray-500/10 dark:border-gray-500/30 dark:text-gray-400';
      default: return 'bg-slate-100 border-slate-200/80 text-slate-700 dark:bg-gray-500/10 dark:border-gray-500/30 dark:text-gray-400';
    }
  };

  return (
    <div className="space-y-4">
      
      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {stats.map((stat, i) => (
          <div key={i} className="bg-card border border-border rounded-3xl p-7 flex items-center gap-4 shadow-xs hover:shadow-md transition-all">
            <div className={`p-3 rounded-2xl ${stat.bg}`}>
              <stat.icon className={`w-5 h-5 ${stat.color}`} />
            </div>
            <div>
              <p className="text-gray-500 dark:text-gray-400 text-sm">{stat.label}</p>
              <p className="text-2xl font-bold text-foreground tracking-tight">
                <AnimatedNumber value={stat.value} />
              </p>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        {/* Filters */}
        <div className="flex flex-wrap gap-2">
          {filters.map((f) => (
            <button
              key={f}
              onClick={() => setActiveFilter(f)}
              className={`px-4 py-2 rounded-full text-sm font-medium transition-all border ${
                activeFilter.trim().toLowerCase() === f.trim().toLowerCase() 
                  ? "bg-brand-500 text-brand-950 border-brand-500 font-bold shadow-xs" 
                  : "bg-card text-foreground border-border hover:bg-black/5 dark:hover:bg-white/5 shadow-2xs"
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        {role !== 'Viewer' && (
          <Link
            href="/user/quotations/new"
            prefetch={false}
            className="flex items-center justify-center gap-2 px-6 py-2.5 bg-brand-500 hover:bg-brand-400 text-brand-900 rounded-3xl font-bold transition-colors w-full sm:w-auto shadow-xs"
          >
            <MdAdd className="w-5 h-5" />
            New Quotation
          </Link>
        )}
      </div>

      {/* Table & Mobile Cards */}
      <div className="bg-card border border-border rounded-3xl overflow-hidden shadow-xs">
        {/* Desktop / Tablet Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-black/[0.02] dark:bg-white/[0.02] border-b border-border text-gray-600 dark:text-gray-400 text-sm">
                <th className="p-4 font-medium">Quotation #</th>
                <th className="p-4 font-medium">Date</th>
                <th className="p-4 font-medium">Amount</th>
                <th className="p-4 font-medium">Client</th>
                <th className="p-4 font-medium">Project</th>
                <th className="p-4 font-medium">Category</th>
                <th className="p-4 font-medium">Status</th>
                <th className="p-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredQuotations.map((row: any) => (
                <tr key={row.id} className="hover:bg-black/[0.02] dark:hover:bg-card transition-colors">
                  <td className="p-4 font-semibold text-brand-700 dark:text-brand-400">
                    {row.quotationNumber || `QT-${String(row.id).padStart(4, '0')}`}
                  </td>
                  <td className="p-4 text-sm">{row.date}</td>
                  <td className="p-4 font-semibold text-blue-600 dark:text-blue-400">{formatLKR(row.amount)}</td>
                  <td className="p-4">
                    <div className="text-sm font-medium text-foreground">{row.client || '-'}</div>
                    {row.clientEmail && (
                      <div className="text-xs text-gray-500 mt-0.5">{row.clientEmail}</div>
                    )}
                  </td>
                  <td className="p-4 text-sm text-gray-600 dark:text-gray-300">{row.desc}</td>
                  <td className="p-4">
                    <span className="px-2.5 py-1 text-xs font-medium rounded-full bg-slate-100 text-slate-700 border border-slate-200/80 dark:bg-white/10 dark:text-gray-200 dark:border-border">
                      {row.category}
                    </span>
                  </td>
                  <td className="p-4">
                    <span className={`px-3 py-1 text-xs font-medium rounded-full border capitalize ${getStatusColor(row.status)}`}>
                      {row.status}
                    </span>
                  </td>
                  <td className="p-4 flex items-center justify-end gap-2">
                    {role !== 'Viewer' && row.status !== 'confirmed' && (
                      <button 
                        onClick={() => handleConfirmProject(row.id, row)}
                        className="p-2 hover:bg-emerald-500/10 rounded-xl transition-colors text-gray-400 hover:text-emerald-600 dark:hover:text-green-400 disabled:opacity-50"
                        title="Confirm project & create invoice"
                      >
                        {confirmingLoading && confirmingId === row.id ? (
                          <Loader size="sm" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    {row.status === 'confirmed' && (
                      <span className="p-2 text-emerald-600 dark:text-green-400">
                        <CheckCircle2 className="w-4 h-4" />
                      </span>
                    )}
                    {row.receiptUrl && (
                      <button onClick={() => setViewingReceipt(row)} className="p-2 hover:bg-black/10 dark:hover:bg-white/10 rounded-xl transition-colors text-blue-600 dark:text-blue-400 hover:text-blue-500">
                        <MdRemoveRedEye className="w-4 h-4" />
                      </button>
                    )}
                    <button 
                      onClick={() => handleDownloadPDF(row)}
                      disabled={downloadingId === row.id}
                      className="p-2 hover:bg-black/10 dark:hover:bg-white/10 rounded-xl transition-colors text-gray-400 hover:text-foreground disabled:opacity-50"
                      title="Download PDF"
                    >
                      {downloadingId === row.id ? (
                        <Loader size="sm" />
                      ) : (
                        <MdDownload className="w-4 h-4" />
                      )}
                    </button>
                    {tenantPlan === "Pro Plus" && (
                      <button
                        onClick={() => handlePrintQuotation(row)}
                        disabled={printingId === row.id}
                        className="p-2 hover:bg-brand-500/10 rounded-xl transition-colors text-gray-400 hover:text-brand-600 dark:hover:text-brand-400 disabled:opacity-50"
                        title="Direct Print Quotation"
                      >
                        {printingId === row.id ? (
                          <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
                        ) : (
                          <Printer className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    {role !== 'Viewer' && (
                      <>
                        <button 
                          onClick={() => router.push(`/user/quotations/${row.id}/edit`)}
                          className="p-2 hover:bg-black/10 dark:hover:bg-white/10 rounded-xl transition-colors text-gray-400 hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed" 
                          disabled={row.status === 'confirmed'}
                          title={row.status === 'confirmed' ? 'Confirmed quotations cannot be edited' : 'Edit quotation'}
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button 
                          onClick={() => handleDelete(row.id)} 
                          className="p-2 hover:bg-red-500/10 rounded-xl transition-colors text-gray-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-50 disabled:cursor-not-allowed" 
                          disabled={row.status === 'confirmed'}
                          title={row.status === 'confirmed' ? 'Confirmed quotations cannot be deleted' : 'Delete quotation'}
                        >
                          <MdDelete className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {filteredQuotations.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-gray-500">No quotations found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards (Phones & Small Screens) */}
        <div className="md:hidden divide-y divide-border">
          {filteredQuotations.map((row: any) => (
            <div key={row.id} className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-brand-700 dark:text-brand-400">
                  {row.quotationNumber || `QT-${String(row.id).padStart(4, '0')}`}
                </span>
                <span className={`px-2.5 py-0.5 text-xs font-medium rounded-full border capitalize ${getStatusColor(row.status)}`}>
                  {row.status}
                </span>
              </div>

              <div className="flex justify-between items-start gap-2">
                <div>
                  <div className="text-sm font-semibold text-foreground">{row.client || '-'}</div>
                  {row.clientEmail && (
                    <div className="text-xs text-gray-500">{row.clientEmail}</div>
                  )}
                  {row.desc && (
                    <div className="text-xs text-gray-600 dark:text-gray-300 mt-1 line-clamp-1">{row.desc}</div>
                  )}
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className="text-xs text-gray-500">{row.date}</span>
                    {row.category && (
                      <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-700 border border-slate-200/80 dark:bg-white/10 dark:text-gray-200 dark:border-border">
                        {row.category}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-blue-600 dark:text-blue-400">{formatLKR(row.amount)}</div>
                </div>
              </div>

              {/* Mobile Actions Bar */}
              <div className="flex items-center justify-end gap-1 pt-2 border-t border-border/50">
                {role !== 'Viewer' && row.status !== 'confirmed' && (
                  <button 
                    onClick={() => handleConfirmProject(row.id, row)}
                    className="p-2.5 hover:bg-emerald-500/10 rounded-xl transition-colors text-emerald-600 dark:text-green-400 disabled:opacity-50"
                    title="Confirm project & create invoice"
                  >
                    {confirmingLoading && confirmingId === row.id ? (
                      <Loader size="sm" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                  </button>
                )}
                {row.status === 'confirmed' && (
                  <span className="p-2.5 text-emerald-600 dark:text-green-400">
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                )}
                {row.receiptUrl && (
                  <button onClick={() => setViewingReceipt(row)} className="p-2.5 hover:bg-black/10 dark:hover:bg-white/10 rounded-xl transition-colors text-blue-600 dark:text-blue-400">
                    <MdRemoveRedEye className="w-4 h-4" />
                  </button>
                )}
                <button 
                  onClick={() => handleDownloadPDF(row)}
                  disabled={downloadingId === row.id}
                  className="p-2.5 hover:bg-black/10 dark:hover:bg-white/10 rounded-xl transition-colors text-gray-500 dark:text-gray-400 disabled:opacity-50"
                  title="Download PDF"
                >
                  {downloadingId === row.id ? (
                    <Loader size="sm" />
                  ) : (
                    <MdDownload className="w-4 h-4" />
                  )}
                </button>
                {tenantPlan === "Pro Plus" && (
                  <button
                    onClick={() => handlePrintQuotation(row)}
                    disabled={printingId === row.id}
                    className="p-2.5 hover:bg-brand-500/10 rounded-xl transition-colors text-gray-500 dark:text-gray-400 disabled:opacity-50"
                    title="Direct Print Quotation"
                  >
                    {printingId === row.id ? (
                      <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
                    ) : (
                      <Printer className="w-4 h-4" />
                    )}
                  </button>
                )}
                {role !== 'Viewer' && (
                  <>
                    <button 
                      onClick={() => router.push(`/user/quotations/${row.id}/edit`)}
                      className="p-2.5 hover:bg-black/10 dark:hover:bg-white/10 rounded-xl transition-colors text-gray-500 dark:text-gray-400 disabled:opacity-50 disabled:cursor-not-allowed" 
                      disabled={row.status === 'confirmed'}
                      title={row.status === 'confirmed' ? 'Confirmed quotations cannot be edited' : 'Edit quotation'}
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button 
                      onClick={() => handleDelete(row.id)} 
                      className="p-2.5 hover:bg-red-500/10 rounded-xl transition-colors text-red-500 disabled:opacity-50 disabled:cursor-not-allowed" 
                      disabled={row.status === 'confirmed'}
                      title={row.status === 'confirmed' ? 'Confirmed quotations cannot be deleted' : 'Delete quotation'}
                    >
                      <MdDelete className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
          {filteredQuotations.length === 0 && (
            <div className="p-6 text-center text-gray-500">No quotations found.</div>
          )}
        </div>
      </div>

      {/* Receipt Viewer Modal */}
      {viewingReceipt && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md" onClick={() => setViewingReceipt(null)}>
          <div className="relative flex flex-col md:flex-row bg-card border border-border rounded-3xl overflow-hidden max-w-5xl w-full max-h-[90vh] shadow-2xl" onClick={e => e.stopPropagation()}>
            <button className="absolute top-4 right-4 z-10 p-2 bg-black/10 dark:bg-black/50 hover:bg-black/20 dark:hover:bg-white/20 rounded-full text-foreground transition-colors backdrop-blur-md" onClick={() => setViewingReceipt(null)}>
              ✕
            </button>
            
            <div className="w-full md:w-1/3 bg-card p-6 sm:p-8 flex flex-col gap-6 border-b md:border-b-0 md:border-r border-border overflow-y-auto">
              <div>
                <h3 className="text-xl font-bold text-foreground mb-1">Quotation Details</h3>
                <p className="text-sm text-gray-500 dark:text-gray-400">Quote Information</p>
              </div>
              
              <div className="space-y-5">
                <div>
                  <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold mb-1">Amount</p>
                  <p className="text-3xl font-bold text-blue-600 dark:text-blue-400">{formatLKR(viewingReceipt.amount)}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold mb-1">Date</p>
                  <p className="text-sm font-medium text-foreground">{viewingReceipt.date}</p>
                </div>
                {viewingReceipt.client && (
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold mb-1">Client</p>
                    <p className="text-sm font-medium text-foreground">{viewingReceipt.client}</p>
                  </div>
                )}
                <div>
                  <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold mb-1">Category</p>
                  <span className="px-3 py-1 text-xs font-medium rounded-full bg-slate-100 text-slate-700 border border-slate-200/80 dark:bg-white/10 dark:text-gray-200 dark:border-border inline-block">
                    {viewingReceipt.category}
                  </span>
                </div>
                <div>
                  <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold mb-1">Status</p>
                  <span className={`px-3 py-1 text-xs font-medium rounded-full border capitalize inline-block ${getStatusColor(viewingReceipt.status)}`}>
                    {viewingReceipt.status}
                  </span>
                </div>
                {viewingReceipt.desc && (
                  <div>
                    <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold mb-1">Description</p>
                    <p className="text-sm font-medium text-gray-700 dark:text-gray-300">{viewingReceipt.desc}</p>
                  </div>
                )}
              </div>
            </div>

            <div className="w-full md:w-2/3 bg-black/5 dark:bg-black/50 flex items-center justify-center p-6 min-h-[300px] overflow-hidden">
              <Image 
                src={viewingReceipt.receiptUrl} 
                alt="Quotation Attachment" 
                className="max-w-full max-h-full object-contain rounded-xl shadow-lg border border-border"
               width={800} height={800} unoptimized={true} />
            </div>
          </div>
        </div>
      )}

      {/* Project Name Modal */}
      {showProjectModal && pendingConfirmRow && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          onClick={() => setShowProjectModal(false)}
        >
          <div
            className="relative bg-card border border-border rounded-3xl p-8 w-full max-w-md shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Close */}
            <button
              onClick={() => setShowProjectModal(false)}
              className="absolute top-4 right-4 p-2 hover:bg-black/10 dark:hover:bg-white/10 rounded-full text-gray-400 hover:text-foreground transition-colors"
            >
              <MdClose className="w-4 h-4" />
            </button>

            {/* Icon + heading */}
            <div className="flex items-center gap-3 mb-6">
              <div className="text-foreground flex shrink-0">
                <FolderOpen className="w-6 h-6 text-foreground" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-foreground">Confirm Quotation</h2>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">Enter a project name to proceed</p>
              </div>
            </div>

            {/* Quotation summary */}
            <div className="mb-6 p-4 rounded-2xl bg-black/[0.03] dark:bg-card border border-border space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-500 dark:text-gray-400">Client</span>
                <span className="text-foreground font-medium">{pendingConfirmRow.client || '-'}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500 dark:text-gray-400">Quotation</span>
                <span className="text-foreground font-medium">{pendingConfirmRow.desc || '-'}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500 dark:text-gray-400">Amount</span>
                <span className="text-blue-600 dark:text-blue-400 font-semibold">{formatLKR(pendingConfirmRow.amount)}</span>
              </div>
            </div>

            {/* Project name input */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Project Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={projectNameInput}
                onChange={(e) => setProjectNameInput(e.target.value)}
                placeholder="e.g. Company Website Redesign"
                autoFocus
                className="w-full bg-card border border-border rounded-xl px-4 py-3 text-foreground placeholder-gray-400 outline-none focus:border-brand-500 transition-colors text-sm shadow-2xs"
              />
            </div>

            {/* Bank account select */}
            <div className="mb-6">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Bank Account
              </label>
              <select
                value={selectedBankAccountId}
                onChange={(e) => setSelectedBankAccountId(e.target.value)}
                className="w-full bg-card border border-border rounded-xl px-4 py-3 text-foreground outline-none focus:border-brand-500 transition-colors text-sm shadow-2xs"
              >
                <option value="" className="bg-card text-gray-400">Select Bank Account</option>
                {bankAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id} className="bg-card text-foreground">
                    {acc.name} - {acc.number} ({acc.bank})
                  </option>
                ))}
              </select>
            </div>

            {/* Actions */}
            <div className="flex gap-3">
              <button
                onClick={() => setShowProjectModal(false)}
                className="flex-1 py-3 rounded-xl border border-border text-gray-700 dark:text-gray-300 hover:bg-black/5 dark:hover:bg-card transition-colors text-sm font-medium"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmSubmit}
                disabled={!projectNameInput.trim()}
                className="flex-1 py-3 rounded-xl bg-brand-500 hover:bg-brand-400 disabled:opacity-50 disabled:cursor-not-allowed text-brand-950 transition-colors text-sm font-bold flex items-center justify-center gap-2 shadow-xs"
              >
                <CheckCircle2 className="w-4 h-4" />
                Confirm & Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}