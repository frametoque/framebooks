"use client";
import { Loader } from "@/components/ui/Loader";


import { useState, useEffect } from "react";
import { Send, Save, Loader2 } from "lucide-react";
import { MdAdd, MdDelete, MdArrowBack } from "react-icons/md";
import ClientCombobox from "../../../components/ClientCombobox";
import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { updateInvoice, getInvoiceByIdAdmin, getClients, createClient, getBankAccounts } from "../../../actions/actions";
import { getInvoiceLayouts, getCustomFields } from "../../../actions/invoice-layouts";
import { getTenantInfo } from "../../../actions/tenants";
import { InvoiceLayoutAndCustomFields } from "../../components/InvoiceLayoutAndCustomFields";
import { InvoiceLayoutRecord, CustomFieldDefinition } from "@/lib/invoice-layout/types";
import {
  resolveCustomFieldsForDocument,
  seedDefaultCustomFieldValues,
  validateRequiredCustomFields,
} from "@/lib/invoice-layout/custom-fields";
import CategoryPicker from "../../../components/CategoryPicker";
import { useRole } from "../../../context/RoleContext";


const parseCategories = (raw: string | undefined): string[] => {
  if (!raw) return ["Web dev"];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
};

export default function EditInvoicePage() {
  const router = useRouter();
  const { invoice_id } = useParams();
  const { role, isViewer, canWrite } = useRole();

  useEffect(() => {
    if (role === 'Viewer' || isViewer || !canWrite) {
      router.replace(invoice_id ? `/user/invoice/${invoice_id}` : '/user/invoices');
    }
  }, [role, isViewer, canWrite, invoice_id, router]);

  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clients, setClients] = useState<any[]>([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [showNewClientForm, setShowNewClientForm] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [newClientData, setNewClientData] = useState({
    name: "", email: "", company: "", phone: "", address: "", legalName: ""
  });

  const [formData, setFormData] = useState({
    clientId: "",
    clientName: "",
    company: "",
    userEmail: "",
    phone: "",
    billingAddress: "",
    projectName: "",
    date: new Date().toISOString().split("T")[0],
    currency: "LKR",
    notes: "",
    taxRate: 0,
    discount: 0,
    advance: 0,
    paymentStatus: "unpaid",
    bankAccountId: "",
    legalName: "",
  });

  const [lineItems, setLineItems] = useState([
    { id: 1, description: "", quantity: 1, rate: 0 },
  ]);

  // Invoice Layout & Custom Fields
  const [layouts, setLayouts] = useState<InvoiceLayoutRecord[]>([]);
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
  const [selectedLayoutId, setSelectedLayoutId] = useState<string>("");
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, any>>({});
  const [missingCustomFieldKeys, setMissingCustomFieldKeys] = useState<string[]>([]);
  const [tenantPlan, setTenantPlan] = useState<string>("Free");

  useEffect(() => {
    if (!invoice_id) return;
    const fetchInvoice = async () => {
      try {
        const [data, allClients, allBankAccounts, lyts, cFields, tInfo] = await Promise.all([
          getInvoiceByIdAdmin(invoice_id as string),
          getClients(),
          getBankAccounts(),
          getInvoiceLayouts(),
          getCustomFields(),
          getTenantInfo(),
        ]);

        if (!data) throw new Error("Invoice not found");

        setClients(allClients);
        setBankAccounts(allBankAccounts);
        setLayouts(lyts);
        setCustomFields(cFields);

        const plan = tInfo?.plan || "Free";
        setTenantPlan(plan);
        setSelectedLayoutId(data.layout_id ? String(data.layout_id) : "");
        setCustomFieldValues(data.custom_field_values || {});
        setClientsLoading(false);

        let formattedDate = "";
        try { formattedDate = new Date(data.date).toISOString().split("T")[0]; } catch (e) {}

        const matched = allClients.find(
          (c: any) => c.email?.toLowerCase() === (data.user_email || "").toLowerCase()
        );

        setFormData({
          clientId: matched?.id || "",
          clientName: matched?.name || "",
          company: matched?.company || "",
          userEmail: data.user_email || "",
          phone: matched?.phone || "",
          billingAddress: data.billing_address || matched?.address || "",
          projectName: data.project_name || "",
          date: formattedDate || new Date().toISOString().split("T")[0],
          currency: data.currency || "LKR",
          notes: "",
          taxRate: parseFloat(data.tax_rate) || 0,
          discount: parseFloat(data.discount) || 0,
          advance: parseFloat(data.advance) || 0,
          
          paymentStatus: data.payment_status || "unpaid",
          bankAccountId: data.bank_account_id ? String(data.bank_account_id) : "",
          legalName: data.legal_name || matched?.legalName || matched?.name || "",
        });

        // Seed categories from stored value
        setSelectedCategories(parseCategories(data.category));

        if (data.items && data.items.length > 0) {
          setLineItems(data.items.map((item: any, index: number) => ({
            id: index + 1,
            description: item.description || "",
            quantity: item.quantity || 1,
            rate: parseFloat(item.price) || 0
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
    fetchInvoice();
  }, [invoice_id]);

  const handleFormChange = (e: any) => {
    const { name, value } = e.target;
    setFormData(prev => {
      const next = { ...prev, [name]: value };
      if (name === "clientName" && prev.legalName === prev.clientName) {
        next.legalName = value;
      }
      return next;
    });

    if (name === "clientId" && value && value !== "new") {
      const selected = clients.find(c => c.id === value);
      if (selected) {
        setFormData(prev => ({
          ...prev,
          clientId: value,
          clientName: selected.name || "",
          company: selected.company || "",
          userEmail: selected.email || "",
          phone: selected.phone || "",
          billingAddress: selected.address || "",
          legalName: selected.legalName || selected.name || "",
        }));
      }
    } else if (name === "clientId" && value === "new") {
      setShowNewClientForm(true);
    }
  };

  const handleNewClientChange = (e: any) => {
    const { name, value } = e.target;
    setNewClientData(prev => {
      const next = { ...prev, [name]: value };
      if (name === "name" && prev.legalName === prev.name) {
        next.legalName = value;
      }
      return next;
    });
  };

  const handleCreateNewClient = async () => {
    if (!newClientData.name && !newClientData.email) {
      alert("Please enter client name or email");
      return;
    }
    try {
      const clientId = await createClient({
        name: newClientData.name,
        email: newClientData.email,
        company: newClientData.company || null,
        phone: newClientData.phone || null,
        address: newClientData.address || null,
        legal_name: newClientData.legalName || null
      });
      const newClient = {
        id: clientId,
        name: newClientData.name,
        email: newClientData.email,
        company: newClientData.company,
        phone: newClientData.phone,
        address: newClientData.address,
        legalName: newClientData.legalName || newClientData.name
      };
      setClients(prev => [...prev, newClient]);
      setFormData(prev => ({
        ...prev,
        clientId,
        clientName: newClientData.name,
        company: newClientData.company,
        userEmail: newClientData.email,
        phone: newClientData.phone,
        billingAddress: newClientData.address,
        legalName: newClientData.legalName || newClientData.name
      }));
      setShowNewClientForm(false);
      setNewClientData({ name: "", email: "", company: "", phone: "", address: "", legalName: "" });
    } catch (e) {
      alert("Failed to create client");
    }
  };

  const activeLayout = layouts.find(l => l.id === selectedLayoutId) || (tenantPlan === "Pro Plus" ? layouts.find(l => l.document_type === "invoice" || l.document_type === "all" || l.document_type === "both") : null);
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
      alert(`This invoice layout is limited to a maximum of ${layoutMaxItems} line item${layoutMaxItems > 1 ? "s" : ""}.`);
      return;
    }
    setLineItems(prev => [...prev, { id: Date.now(), description: "", quantity: 1, rate: 0 }]);
  };

  const removeLineItem = (id: number) => {
    if (lineItems.length > 1) setLineItems(prev => prev.filter(item => item.id !== id));
  };

  const subtotal = lineItems.reduce((sum, item) => sum + item.quantity * item.rate, 0);
  const taxAmount = subtotal * (formData.taxRate / 100);
  const total = subtotal + taxAmount - formData.discount;
  const totalDue = total - formData.advance;

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat(formData.currency === "LKR" ? "en-LK" : "en-US", {
      style: "currency", currency: formData.currency,
    }).format(amount || 0);

  const handleSave = async () => {
    if (!formData.clientName && !formData.userEmail) { alert("Please select or enter a client name/email."); return; }
    if (layoutMaxItems && lineItems.length > layoutMaxItems) {
      alert(`This invoice layout allows a maximum of ${layoutMaxItems} line item${layoutMaxItems > 1 ? "s" : ""}. Please remove extra items before saving.`);
      return;
    }
    const customValidation = validateRequiredCustomFields(resolvedCustomFields, customFieldValues);
    if (!customValidation.valid) {
      setMissingCustomFieldKeys(customValidation.missingKeys);
      alert(`Please input required custom field data for this invoice: ${customValidation.missingLabels.join(", ")}`);
      return;
    }
    const { values: finalCustomFieldValues } = seedDefaultCustomFieldValues(resolvedCustomFields, customFieldValues);
    setIsSubmitting(true);
    try {
      await updateInvoice(invoice_id as string, {
        ...formData,
        category: selectedCategories.join(", "),
        subtotal, total, totalDue,
        layoutId: selectedLayoutId || null,
        customFieldValues: finalCustomFieldValues,
      }, lineItems);
      router.push("/invoices");
    } catch (e) {
      console.error(e);
      alert("Failed to update invoice: " + (e instanceof Error ? e.message : String(e)));
      setIsSubmitting(false);
    }
  };

  if (loading) return <div className="flex justify-center items-center h-64"><Loader size="sm" /></div>;
  if (error) return <div className="text-center text-red-400 py-10">{error}</div>;

  return (
    <div className="space-y-6 pb-20">
      <div className="flex items-center gap-4 mb-6">
        <Link href="/user/invoices" className="p-2 hover:bg-black/10 dark:hover:bg-white/10 rounded-full transition-colors text-gray-400 hover:text-foreground">
          <MdArrowBack className="w-5 h-5" />
        </Link>
        <h1 className="text-3xl font-bold">Edit Invoice</h1>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
        {/* Left Column */}
        <div className="space-y-8">

          {/* Client Details */}
          <div className="relative z-20 bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
            <h2 className="text-xl font-semibold mb-4">Client Details</h2>

            <div className="space-y-1">
              <label className="text-sm text-gray-400">Select Client</label>
              <ClientCombobox name="clientId" value={String(formData.clientId || "")} onChange={handleFormChange} clients={clients} loading={clientsLoading} />
            </div>

            {showNewClientForm && (
              <div className="p-4 bg-black-500/10 border border-border rounded-xl space-y-3">
                <h3 className="text-sm font-semibold text-brand-400">New Client Details</h3>
                <input type="text" name="name" placeholder="Client Name" value={newClientData.name} onChange={handleNewClientChange}
                  className="w-full bg-transparent border border-border rounded-lg px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm" />
                <input type="email" name="email" placeholder="Email" value={newClientData.email} onChange={handleNewClientChange}
                  className="w-full bg-transparent border border-border rounded-lg px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm" />
                <input type="text" name="company" placeholder="Company (Optional)" value={newClientData.company} onChange={handleNewClientChange}
                  className="w-full bg-transparent border border-border rounded-lg px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm" />
                <input type="text" name="legalName" placeholder="Client Name (Legal) (Optional)" value={newClientData.legalName} onChange={handleNewClientChange}
                  className="w-full bg-transparent border border-border rounded-lg px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm" />
                <input type="text" name="phone" placeholder="Phone (Optional)" value={newClientData.phone} onChange={handleNewClientChange}
                  className="w-full bg-transparent border border-border rounded-lg px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm" />
                <textarea name="address" placeholder="Billing Address (Optional)" value={newClientData.address} onChange={handleNewClientChange}
                  className="w-full bg-transparent border border-border rounded-lg px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm resize-none" rows={2} />
                <div className="flex gap-2 pt-2">
                  <button onClick={handleCreateNewClient}
                    className="flex-1 px-4 py-2 bg-brand-500 hover:bg-brand-400 text-brand-900 rounded-lg text-sm font-bold transition-colors">
                    Create Client
                  </button>
                  <button onClick={() => { setShowNewClientForm(false); setFormData(prev => ({ ...prev, clientId: "" })); }}
                    className="flex-1 px-4 py-2 bg-transparent border border-border hover:bg-black/10 dark:hover:bg-white/10 rounded-lg text-sm font-medium transition-colors">
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {formData.clientId && !showNewClientForm && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-sm text-gray-400">Client Name</label>
                    <input type="text" name="clientName" value={formData.clientName} onChange={handleFormChange}
                      className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-sm text-gray-400">Company</label>
                    <input type="text" name="company" value={formData.company} onChange={handleFormChange}
                      className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-sm text-gray-400">Email</label>
                    <input type="email" name="userEmail" value={formData.userEmail} onChange={handleFormChange}
                      className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors" required />
                  </div>
                  <div className="space-y-1">
                    <label className="text-sm text-gray-400">Phone</label>
                    <input type="text" name="phone" value={formData.phone} onChange={handleFormChange}
                      className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-sm text-gray-400">Client Name (Legal)</label>
                    <input type="text" name="legalName" value={formData.legalName} onChange={handleFormChange}
                      className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors"
                      placeholder="Legal company / individual name..." />
                  </div>
                  <div className="space-y-1">
                    <label className="text-sm text-gray-400">
                      Address
                      <span className="ml-2 text-xs text-brand-400/70">(saved to client profile)</span>
                    </label>
                    <textarea name="billingAddress" value={formData.billingAddress} onChange={handleFormChange}
                      className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors resize-none"
                      rows={2} placeholder="Street Address, City, Country..." />
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Invoice Details */}
          <div className="bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
            <h2 className="text-xl font-semibold mb-4">Invoice Details</h2>
            <div className="grid grid-cols-1 gap-4">
              <div className="space-y-1">
                <label className="text-sm text-gray-400">Date</label>
                <input type="date" name="date" value={formData.date} onChange={handleFormChange}
                  className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors" />
              </div>
            </div>

            {/* Categories - full width */}
            <div className="space-y-1">
              <label className="text-sm text-gray-400">Categories</label>
              <CategoryPicker value={selectedCategories} onChange={setSelectedCategories} type="income" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-sm text-gray-500 dark:text-gray-400">Currency</label>
                <select name="currency" value={formData.currency} onChange={handleFormChange}
                  className="w-full bg-card border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors appearance-none shadow-2xs">
                  <option value="LKR" className="bg-card text-foreground">LKR (₨)</option>
                  <option value="USD" className="bg-card text-foreground">USD ($)</option>
                </select>
              </div>
              
              <div className="space-y-1">
                <label className="text-sm text-gray-500 dark:text-gray-400">Payment Status</label>
                <select name="paymentStatus" value={formData.paymentStatus} onChange={handleFormChange}
                  className="w-full bg-card border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors appearance-none shadow-2xs">
                  <option value="unpaid" className="bg-card text-foreground">Unpaid</option>
                  <option value="partially paid" className="bg-card text-foreground">Partially Paid</option>
                  <option value="advance-paid" className="bg-card text-foreground">Advance Paid</option>
                  <option value="overdue" className="bg-card text-foreground">Overdue</option>
                  <option value="fully paid" className="bg-card text-foreground">Fully Paid</option>
                  <option value="cancelled" className="bg-card text-foreground">Cancelled</option>
                  <option value="refunded" className="bg-card text-foreground">Refunded</option>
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
                className="w-full bg-card border border-border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors appearance-none shadow-2xs"
              >
                <option value="" className="bg-card text-gray-400">- No bank account -</option>
                {bankAccounts.map(acc => (
                  <option key={acc.id} value={String(acc.id)} className="bg-card text-foreground">
                    {acc.name} | {acc.bank} | {acc.number}
                  </option>
                ))}
              </select>
            </div>

            <InvoiceLayoutAndCustomFields
              embedded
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
        </div>

        {/* Right Column: Line Items & Actions */}
        <div className="space-y-8">
          <div className="bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold">Line Items</h2>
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
                      onChange={(e) => handleLineItemChange(item.id, "description", e.target.value)}
                      className="w-full bg-transparent border border-border rounded-xl px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm" />
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-20">
                      <input type="number" placeholder="Qty" min="1" value={item.quantity}
                        onChange={(e) => handleLineItemChange(item.id, "quantity", Number(e.target.value))}
                        className="w-full bg-transparent border border-border rounded-xl px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm text-center" />
                    </div>
                    <div className="w-28 flex-1 sm:flex-initial">
                      <input type="number" placeholder="Rate" min="0" step="0.01" value={item.rate || ""}
                        onChange={(e) => handleLineItemChange(item.id, "rate", Number(e.target.value))}
                        className="w-full bg-transparent border border-border rounded-xl px-4 py-2 outline-none focus:border-brand-500 transition-colors text-sm" />
                    </div>
                    <div className="w-24 py-2 text-right text-sm font-semibold shrink-0">
                      {formatCurrency(item.quantity * item.rate)}
                    </div>
                    <button onClick={() => removeLineItem(item.id)}
                      className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-400/10 rounded-xl transition-colors shrink-0">
                      <MdDelete className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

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

            <div className="border-t border-border mt-6 pt-4 space-y-3">
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Subtotal</span>
                <span>{formatCurrency(subtotal)}</span>
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Discount</span>
                <input type="number" name="discount" value={formData.discount || ""} onChange={handleFormChange} min="0" step="0.01"
                  className="w-24 bg-transparent border border-border rounded-lg px-3 py-1 outline-none focus:border-brand-500 transition-colors text-right text-sm" placeholder="0.00" />
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="text-gray-400">Tax Rate (%)</span>
                <input type="number" name="taxRate" value={formData.taxRate || ""} onChange={handleFormChange} min="0" max="100" step="0.01"
                  className="w-24 bg-transparent border border-border rounded-lg px-3 py-1 outline-none focus:border-brand-500 transition-colors text-right text-sm" placeholder="0" />
              </div>
              {formData.taxRate > 0 && (
                <div className="flex justify-between items-center text-sm">
                  <span className="text-gray-400">Tax Amount</span>
                  <span>{formatCurrency(taxAmount)}</span>
                </div>
              )}
              <div className="flex justify-between items-center text-lg font-semibold border-t border-border pt-3">
                <span>Total</span>
                <span className="text-brand-400">{formatCurrency(total)}</span>
              </div>
              <div className="flex justify-between items-center text-sm mt-3">
                <span className="text-gray-400">Advance Paid</span>
                <input type="number" name="advance" value={formData.advance || ""} onChange={handleFormChange} min="0" step="0.01"
                  className="w-24 bg-transparent border border-border rounded-lg px-3 py-1 outline-none focus:border-brand-500 transition-colors text-right text-sm" placeholder="0.00" />
              </div>
              <div className="flex justify-between items-center text-xl font-bold border-t border-border pt-3 text-foreground">
                <span>Total Due</span>
                <span className="text-red-400">{formatCurrency(totalDue)}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {/* Removed Save Draft */}
            <button onClick={handleSave} disabled={isSubmitting}
              className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-6 py-3 bg-brand-500 hover:bg-brand-400 text-brand-900 rounded-3xl font-bold transition-colors ml-auto disabled:opacity-50 disabled:cursor-not-allowed">
              <Save className="w-5 h-5" /> {isSubmitting ? "Updating..." : "Update Invoice"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}