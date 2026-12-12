"use client";
import { Loader } from "@/components/ui/Loader";


import { useState, useEffect } from "react";
import { Send, Save, Loader2 } from "lucide-react";
import { MdAdd, MdDelete, MdArrowBack, MdErrorOutline } from "react-icons/md";
import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { updateQuotation, getQuotationById, getBankAccounts } from "../../../actions/actions";
import { getInvoiceLayouts, getCustomFields } from "../../../actions/invoice-layouts";
import { getTenantInfo } from "../../../actions/tenants";
import { InvoiceLayoutAndCustomFields } from "../../../invoices/components/InvoiceLayoutAndCustomFields";
import { InvoiceLayoutRecord, CustomFieldDefinition } from "@/lib/invoice-layout/types";
import {
  resolveCustomFieldsForDocument,
  seedDefaultCustomFieldValues,
  validateRequiredCustomFields,
} from "@/lib/invoice-layout/custom-fields";
import CategoryPicker from "../../../components/CategoryPicker";
import { useRole } from "../../../context/RoleContext";

/** Returns today's date as YYYY-MM-DD in local time (avoids UTC off-by-one). */
function localToday() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Formats a stored date (string or Date) as YYYY-MM-DD without UTC shifting. */
function toLocalDateInput(value: any) {
  if (!value) return localToday();
  const d = new Date(value);
  if (isNaN(d.getTime())) return localToday();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export default function EditQuotationPage() {
  const router = useRouter();
  const { quotation_id } = useParams();
  const { role, isViewer, canWrite } = useRole();

  useEffect(() => {
    if (role === 'Viewer' || isViewer || !canWrite) {
      router.replace('/user/quotations');
    }
  }, [role, isViewer, canWrite, router]);

  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quotationStatus, setQuotationStatus] = useState<string>("draft");

  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [layouts, setLayouts] = useState<InvoiceLayoutRecord[]>([]);
  const [selectedLayoutId, setSelectedLayoutId] = useState<string>("");
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, any>>({});
  const [missingCustomFieldKeys, setMissingCustomFieldKeys] = useState<string[]>([]);
  const [tenantPlan, setTenantPlan] = useState<string>("Free");

  const [formData, setFormData] = useState({
    clientId: "",
    clientName: "",
    company: "",
    userEmail: "",
    phone: "",
    // billing address is sourced from clients / users - written back on save
    billingAddress: "",
    projectName: "",
    description: "",
    date: localToday(),
    category: "Web dev",
    paymentMethod: "Bank Transfer",
    notes: "",
    taxRate: 0,
    discount: 0,
    advance: 0,
    bankAccountId: "",
    legalName: "",
    invoiceId: "",
  });

  const [lineItems, setLineItems] = useState([
    { id: 1, description: "", quantity: 1, rate: 0 },
  ]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);

    
  useEffect(() => {
    if (!quotation_id) return;
    const fetchQuotationAndBanks = async () => {
      try {
        const [data, banks, lyts, cFields, tInfo] = await Promise.all([
          getQuotationById(quotation_id as string),
          getBankAccounts(),
          getInvoiceLayouts(),
          getCustomFields(),
          getTenantInfo(),
        ]);
        if (!data) throw new Error("Quotation not found");

        setBankAccounts(banks);
        setLayouts(lyts);
        setCustomFields(cFields);
        const plan = tInfo?.plan || "Free";
        setTenantPlan(plan);
        setSelectedLayoutId(data.layout_id ? String(data.layout_id) : "");
        setCustomFieldValues(data.custom_field_values || {});
        setQuotationStatus(data.status || "draft");

        setFormData({
          clientId: "",
          clientName: data.client_name || "",
          company: data.company || "",
          userEmail: data.email || "",
          phone: data.phone || "",
          billingAddress: data.billing_address || "",
          projectName: data.project_name || "",
          description: data.description || "",
          date: toLocalDateInput(data.date),
          category: data.category || "Web dev",
          paymentMethod: data.payment_method || "Bank Transfer",
          invoiceId: data.invoice_id || "",
          notes: data.notes || "This quotation is valid for 14 days from the date of issue.",
          taxRate: 0,
          discount: Number(data.discount) || 0,
          advance: Number(data.advance) || 0,
          bankAccountId: data.bank_account_id ? String(data.bank_account_id) : "",
          legalName: data.legal_name || data.client_name || "",
        });

        // Seed multi-select from stored comma-separated value
        setSelectedCategories(
          (data.category || "Web dev").split(",").map((s: string) => s.trim()).filter(Boolean)
        );

        if (data.items && data.items.length > 0) {
          setLineItems(data.items.map((item: any, index: number) => ({
            id: index + 1,
            description: item.description || "",
            quantity: item.quantity || 1,
            rate: parseFloat(item.price ?? item.rate) || 0
          })));
        } else {
          setLineItems([{ id: 1, description: "", quantity: 1, rate: 0 }]);
        }
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };
    fetchQuotationAndBanks();
  }, [quotation_id]);

  const handleFormChange = (e: any) => {
    const { name, value } = e.target;
    setFormData(prev => {
      const next = { ...prev, [name]: value };
      if (name === "clientName" && prev.legalName === prev.clientName) {
        next.legalName = value;
      }
      return next;
    });
  };

  const activeLayout = layouts.find(l => l.id === selectedLayoutId) || (tenantPlan === "Pro Plus" ? layouts.find(l => l.document_type === "quotation" || l.document_type === "all" || l.document_type === "both") : null);
  const layoutMaxItems: number | null = (() => {
    if (!activeLayout?.definition) return null;
    if (typeof activeLayout.definition.lineItemsLimit === "number" && activeLayout.definition.lineItemsLimit > 0) {
      return activeLayout.definition.lineItemsLimit;
    }
    let blockMax: number | null = null;
    for (const sec of activeLayout.definition.sections || []) {
      for (const col of sec.columns || []) {
        for (const blk of col.blocks || []) {
          if (["items_table", "items_col_desc", "items_col_qty", "items_col_price", "items_col_amount"].includes(blk.type)) {
            if (typeof blk.props?.maxItems === "number" && blk.props.maxItems > 0) {
              if (blockMax === null || blk.props.maxItems < blockMax) {
                blockMax = blk.props.maxItems;
              }
            }
          }
        }
      }
    }
    return blockMax;
  })();

  const resolvedCustomFields = resolveCustomFieldsForDocument(activeLayout?.definition, customFields);

  useEffect(() => {
    if (loading || resolvedCustomFields.length === 0) return;
    setCustomFieldValues((prev) => {
      const { changed, values } = seedDefaultCustomFieldValues(resolvedCustomFields, prev);
      return changed ? values : prev;
    });
  }, [loading, activeLayout, customFields]);

  const handleLineItemChange = (id: number, field: string, value: any) => {
    setLineItems(prev => prev.map(item => 
      item.id === id ? { ...item, [field]: value } : item
    ));
  };

  const addLineItem = () => {
    if (layoutMaxItems && lineItems.length >= layoutMaxItems) {
      alert(`This quotation layout is limited to a maximum of ${layoutMaxItems} line item${layoutMaxItems > 1 ? "s" : ""}.`);
      return;
    }
    setLineItems(prev => [
      ...prev,
      { id: Date.now(), description: "", quantity: 1, rate: 0 }
    ]);
  };

  const removeLineItem = (id: number) => {
    if (lineItems.length > 1) {
      setLineItems(prev => prev.filter(item => item.id !== id));
    }
  };

  const subtotal = lineItems.reduce((sum, item) => sum + (item.quantity * item.rate), 0);
  const taxAmount = subtotal * (formData.taxRate / 100);
  const discount = Number(formData.discount) || 0;
  const total = subtotal + taxAmount - discount;
  const advance = Number(formData.advance) || 0;
  const totalDue = total - advance;

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-LK', {
      style: 'currency',
      currency: 'LKR',
    }).format(amount || 0);
  };

  const isConfirmed = quotationStatus === 'confirmed';

  const handleSave = async () => {
    if (!formData.clientName && !formData.userEmail) {
      alert("Please select or enter a client name/email.");
      return;
    }

    if (layoutMaxItems && lineItems.length > layoutMaxItems) {
      alert(`This quotation layout allows a maximum of ${layoutMaxItems} line item${layoutMaxItems > 1 ? "s" : ""}. Please remove extra items before saving.`);
      return;
    }

    if (lineItems.every(item => !item.description)) {
      alert("Please add at least one line item with description.");
      return;
    }

    const customValidation = validateRequiredCustomFields(resolvedCustomFields, customFieldValues);
    if (!customValidation.valid) {
      setMissingCustomFieldKeys(customValidation.missingKeys);
      alert(`Please input required custom field data for this quotation: ${customValidation.missingLabels.join(", ")}`);
      return;
    }
    const { values: finalCustomFieldValues } = seedDefaultCustomFieldValues(resolvedCustomFields, customFieldValues);
    
    setIsSubmitting(true);
    try {
      await updateQuotation(parseInt(quotation_id as string), {
        date: formData.date,
        amount: total,
        advance,
        discount,                                // ← now sent to DB
        totalDue,
        billingAddress: formData.billingAddress,
        clientId: formData.clientId,
        description: formData.projectName || formData.description,
        category: selectedCategories.join(", "),
        paymentMethod: formData.paymentMethod,
        invoiceId: formData.invoiceId || null,
        receiptUrl: null,
        bankAccountId: formData.bankAccountId ? parseInt(formData.bankAccountId) : null,
        notes: formData.notes || null,
        legalName: formData.legalName || null,
        layoutId: selectedLayoutId || null,
        customFieldValues: finalCustomFieldValues,
      }, lineItems);
      
      router.push("/quotations");
    } catch (e) {
      console.error(e);
      alert("Failed to update quotation");
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return <div className="flex justify-center items-center h-64"><Loader size="sm" /></div>;
  }

  if (error) {
    return <div className="text-center text-red-400 py-10">{error}</div>;
  }

  return (
    <div className="space-y-6 pb-20">
      <div className="flex items-center gap-4 mb-6">
        <Link href="/user/quotations" className="p-2 hover:bg-black/10 dark:hover:bg-white/10 rounded-full transition-colors text-gray-400 hover:text-foreground">
          <MdArrowBack className="w-5 h-5" />
        </Link>
        <h1 className="text-3xl font-bold">Edit Quotation</h1>
      </div>

      {isConfirmed && (
        <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-2xl p-4 flex items-start gap-3">
          <MdErrorOutline className="w-5 h-5 text-yellow-400 mt-0.5" />
          <div>
            <p className="font-semibold text-yellow-400">Quotation Confirmed</p>
            <p className="text-sm text-yellow-300 mt-1">This quotation has been confirmed and an invoice has been created. You cannot edit it.</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
        <div className="space-y-8">
          
          {/* Client Details */}
          <div className="bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
            <h2 className="text-xl font-semibold mb-4">Client Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Client Name</label>
                <input type="text" name="clientName" value={formData.clientName} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors disabled:opacity-50"
                  disabled={isConfirmed} />
              </div>
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Company</label>
                <input type="text" name="company" value={formData.company} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors disabled:opacity-50"
                  disabled={isConfirmed} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Email</label>
                <input type="email" name="userEmail" value={formData.userEmail} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors disabled:opacity-50"
                  disabled={isConfirmed} />
              </div>
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Phone</label>
                <input type="text" name="phone" value={formData.phone} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors disabled:opacity-50"
                  disabled={isConfirmed} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Client Name (Legal)</label>
                <input type="text" name="legalName" value={formData.legalName} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors disabled:opacity-50"
                  disabled={isConfirmed} placeholder="Legal company / individual name..." />
              </div>
              <div className="space-y-1">
                <label className="text-sm text-gray-400">
                  Address
                  <span className="ml-2 text-xs text-brand-400/70">(saved to client profile)</span>
                </label>
                <textarea name="billingAddress" value={formData.billingAddress} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors resize-none disabled:opacity-50"
                  rows={2} placeholder="Street Address, City, Country..." disabled={isConfirmed} />
              </div>
            </div>
          </div>

          {/* Quotation Details */}
          <div className="bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
            <h2 className="text-xl font-semibold mb-4">Quotation Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Project Name</label>
                <input type="text" name="projectName" value={formData.projectName} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors disabled:opacity-50"
                  disabled={isConfirmed} />
              </div>
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Date</label>
                <input type="date" name="date" value={formData.date} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors disabled:opacity-50"
                  disabled={isConfirmed} />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-sm text-gray-400">Description</label>
              <textarea name="description" value={formData.description} onChange={handleFormChange}
                className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors resize-none disabled:opacity-50"
                rows={3} placeholder="Project scope and details..." disabled={isConfirmed} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Categories</label>
                <CategoryPicker value={selectedCategories} onChange={setSelectedCategories} disabled={isConfirmed} type="income" />
              </div>
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Payment Method</label>
                <select name="paymentMethod" value={formData.paymentMethod} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors appearance-none disabled:opacity-50"
                  disabled={isConfirmed}>
                  <option className="bg-card text-foreground">Bank Transfer</option>
                  <option className="bg-card text-foreground">Cash</option>
                  <option className="bg-card text-foreground">PayPal</option>
                  <option className="bg-card text-foreground">Wise</option>
                </select>
              </div>
            </div>

            
            {/* Payment Bank Account - PDF only */}
            <div className="space-y-1">
              <label className="text-sm text-gray-500 dark:text-gray-400">
                Payment Bank Account
              </label>
              <select
                name="bankAccountId"
                value={formData.bankAccountId}
                onChange={handleFormChange}
                className="w-full bg-card border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors appearance-none disabled:opacity-50 shadow-2xs"
                disabled={isConfirmed}
              >
                <option value="" className="bg-card text-gray-400">- No bank account -</option>
                {bankAccounts.map(acc => (
                  <option key={acc.id} value={String(acc.id)} className="bg-card text-foreground">
                    {acc.name} · {acc.bank} · {acc.number}
                  </option>
                ))}
              </select>
            </div>

            <InvoiceLayoutAndCustomFields
              embedded
              documentType="quotation"
              selectedLayoutId={selectedLayoutId}
              onLayoutChange={setSelectedLayoutId}
              customFieldValues={customFieldValues}
              onCustomFieldChange={(key, value) => {
                setCustomFieldValues((prev) => ({ ...prev, [key]: value }));
                setMissingCustomFieldKeys((prev) => prev.filter((k) => k !== key));
              }}
              layouts={layouts}
              customFields={customFields}
              tenantPlan={tenantPlan}
              missingFieldKeys={missingCustomFieldKeys}
            />
          </div>

          {/* Notes */}
          <div className="bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
            <h2 className="text-xl font-semibold mb-4">Notes</h2>
            <textarea name="notes" value={formData.notes} onChange={handleFormChange}
              className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors resize-none disabled:opacity-50"
              rows={3} placeholder="Terms, conditions, or special notes..." disabled={isConfirmed} />
          </div>
        </div>

        {/* Right Column */}
        <div className="space-y-8">
          <div className="bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold">Services/Line Items</h2>
              {layoutMaxItems && (
                <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${
                  lineItems.length >= layoutMaxItems
                    ? "bg-amber-500/10 text-amber-500 border border-amber-500/20"
                    : "bg-muted text-muted-foreground"
                }`}>
                  {lineItems.length} / {layoutMaxItems} items max
                </span>
              )}
            </div>
            
            <div className="space-y-3">
              {lineItems.map((item) => (
                <div key={item.id} className="flex flex-col sm:flex-row items-stretch sm:items-start gap-2 sm:gap-3 p-3 sm:p-0 rounded-2xl sm:rounded-none bg-black/[0.03] dark:bg-white/[0.02] sm:bg-transparent border sm:border-0 border-border">
                  <div className="flex-1 space-y-1">
                    <input type="text" placeholder="Description" value={item.description}
                      onChange={(e) => handleLineItemChange(item.id, 'description', e.target.value)}
                      className="w-full bg-transparent border border-border rounded-xl px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm disabled:opacity-50"
                      disabled={isConfirmed} />
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-20 space-y-1">
                      <input type="number" placeholder="Qty" min="1" value={item.quantity}
                        onChange={(e) => handleLineItemChange(item.id, 'quantity', Number(e.target.value))}
                        className="w-full bg-transparent border border-border rounded-xl px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm disabled:opacity-50 text-center"
                        disabled={isConfirmed} />
                    </div>
                    <div className="w-28 space-y-1 flex-1 sm:flex-initial">
                      <input type="number" placeholder="Rate" min="0" step="0.01" value={item.rate || ""}
                        onChange={(e) => handleLineItemChange(item.id, 'rate', Number(e.target.value))}
                        className="w-full bg-transparent border border-border rounded-xl px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm disabled:opacity-50"
                        disabled={isConfirmed} />
                    </div>
                    <div className="w-24 py-2 text-right text-sm font-semibold shrink-0">
                      {formatCurrency(item.quantity * item.rate)}
                    </div>
                    <button onClick={() => removeLineItem(item.id)}
                      className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-400/10 rounded-xl transition-colors shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                      disabled={isConfirmed}>
                      <MdDelete className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {!isConfirmed && (
              <button
                onClick={addLineItem}
                disabled={Boolean(layoutMaxItems && lineItems.length >= layoutMaxItems)}
                className={`flex items-center gap-2 text-sm font-medium transition-colors mt-4 ${
                  layoutMaxItems && lineItems.length >= layoutMaxItems
                    ? "text-muted-foreground opacity-50 cursor-not-allowed"
                    : "text-brand-400 hover:text-brand-300 cursor-pointer"
                }`}
              >
                <MdAdd className="w-4 h-4" /> Add line item
              </button>
            )}

            <div className="border-t border-border mt-6 pt-4 space-y-3">
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Subtotal</span>
                <span>{formatCurrency(subtotal)}</span>
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Discount</span>
                <input type="number" name="discount" value={formData.discount || ""} onChange={handleFormChange} min="0" step="0.01"
                  className="w-24 bg-transparent border border-border rounded-lg px-3 py-1 outline-none focus:border-brand-500 transition-colors text-right text-sm disabled:opacity-50"
                  placeholder="0.00" disabled={isConfirmed} />
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Tax Rate (%)</span>
                <input type="number" name="taxRate" value={formData.taxRate || ""} onChange={handleFormChange} min="0" max="100" step="0.01"
                  className="w-24 bg-transparent border border-border rounded-lg px-3 py-1 outline-none focus:border-brand-500 transition-colors text-right text-sm disabled:opacity-50"
                  placeholder="0" disabled={isConfirmed} />
              </div>
              {formData.taxRate > 0 && (
                <div className="flex justify-between items-center text-sm">
                  <span className="text-gray-400">Tax Amount</span>
                  <span>{formatCurrency(taxAmount)}</span>
                </div>
              )}
              <div className="flex justify-between items-center text-lg font-semibold border-t border-border pt-3 text-brand-400">
                <span>Total Quotation</span>
                <span>{formatCurrency(total)}</span>
              </div>
            </div>
          </div>

          {/* Advance Payment */}
          <div className="bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
            <h2 className="text-xl font-semibold mb-1">Advance Payment</h2>
            <p className="text-sm text-gray-400 mb-4">Specify any upfront payment required before work begins.</p>
            <div className="flex justify-between items-center text-sm">
              <label className="text-gray-400">Advance Amount</label>
              <input type="number" name="advance" value={formData.advance || ""} onChange={handleFormChange} min="0" step="0.01"
                className="w-32 bg-transparent border border-border rounded-lg px-3 py-1.5 outline-none focus:border-brand-500 transition-colors text-right text-sm disabled:opacity-50"
                placeholder="0.00" disabled={isConfirmed} />
            </div>
            <div className="border-t border-border pt-4 space-y-3">
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Total Quotation</span>
                <span>{formatCurrency(total)}</span>
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Advance</span>
                <span className="text-green-400">− {formatCurrency(advance)}</span>
              </div>
              <div className="flex justify-between items-center text-lg font-semibold border-t border-border pt-3 text-brand-400">
                <span>Balance Due</span>
                <span>{formatCurrency(totalDue)}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <button className="flex items-center justify-center gap-2 px-6 py-3 bg-transparent border border-border hover:bg-black/10 dark:hover:bg-white/10 text-foreground rounded-3xl font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={isConfirmed}>
              <Save className="w-5 h-5" /> Save as Draft
            </button>
            <button onClick={handleSave} disabled={isSubmitting || isConfirmed}
              className="flex items-center justify-center gap-2 px-6 py-3 bg-brand-500 hover:bg-brand-400 text-brand-900 rounded-3xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
              {isSubmitting ? (
                <><Loader size="sm" /> Updating...</>
              ) : (
                <><Send className="w-5 h-5" /> Update Quotation</>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}