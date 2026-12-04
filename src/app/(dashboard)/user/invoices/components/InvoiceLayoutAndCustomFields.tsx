// src/app/(dashboard)/user/invoices/components/InvoiceLayoutAndCustomFields.tsx
"use client";

import React from "react";
import Link from "next/link";
import { ArrowUpRight, AlertCircle } from "lucide-react";
import { InvoiceLayoutRecord, CustomFieldDefinition } from "@/lib/invoice-layout/types";
import { resolveCustomFieldsForDocument } from "@/lib/invoice-layout/custom-fields";

interface InvoiceLayoutAndCustomFieldsProps {
  selectedLayoutId?: string;
  onLayoutChange?: (layoutId: string) => void;
  customFieldValues: Record<string, any>;
  onCustomFieldChange: (key: string, value: any) => void;
  layouts?: InvoiceLayoutRecord[];
  customFields: CustomFieldDefinition[];
  tenantPlan: string;
  documentType?: 'invoice' | 'quotation';
  missingFieldKeys?: string[];
  embedded?: boolean;
}

export function InvoiceLayoutAndCustomFields({
  selectedLayoutId,
  customFieldValues,
  onCustomFieldChange,
  layouts = [],
  customFields = [],
  tenantPlan,
  documentType = 'invoice',
  missingFieldKeys = [],
  embedded = false,
}: InvoiceLayoutAndCustomFieldsProps) {
  const canCustomize = tenantPlan === "Pro Plus";
  const isQuotation = documentType === 'quotation';

  const activeLayout =
    (layouts || []).find((l) => l.id === selectedLayoutId) ||
    (canCustomize
      ? (layouts || []).find(
          (l) =>
            l.document_type === documentType ||
            l.document_type === "all" ||
            l.document_type === "both"
        )
      : undefined);

  const resolvedFields = resolveCustomFieldsForDocument(
    activeLayout?.definition,
    customFields
  );

  if (!resolvedFields || resolvedFields.length === 0) {
    return null;
  }

  const fieldsGrid = (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {resolvedFields.map((field) => {
        const isMissing = missingFieldKeys.includes(field.key);
        const val = customFieldValues[field.key] ?? field.default_value ?? "";

        if (field.type === "boolean") {
          const checked =
            customFieldValues[field.key] !== undefined
              ? Boolean(customFieldValues[field.key])
              : String(field.default_value || "").toLowerCase() === "true";
          return (
            <div
              key={field.key}
              className={`flex items-center justify-between p-3 border rounded-xl col-span-1 sm:col-span-2 transition-colors ${
                isMissing ? "border-red-500/70 bg-red-500/5" : "border-border"
              }`}
            >
              <div>
                <label className="text-sm text-gray-400">
                  {field.label}
                  {field.is_required && <span className="text-red-400 ml-1">*</span>}
                </label>
                {isMissing && (
                  <p className="text-[11px] text-red-400 mt-0.5 flex items-center gap-1">
                    <AlertCircle className="w-3 h-3" />
                    <span>Please confirm {field.label}</span>
                  </p>
                )}
              </div>
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => onCustomFieldChange(field.key, e.target.checked)}
                className="w-4 h-4 rounded text-brand-500 border-border focus:ring-brand-500 cursor-pointer"
              />
            </div>
          );
        }

        if (field.type === "dropdown") {
          const options = Array.isArray(field.options) ? field.options : [];
          return (
            <div key={field.key} className="space-y-1">
              <label className="text-sm text-gray-400">
                {field.label}
                {field.is_required && <span className="text-red-400 ml-1">*</span>}
              </label>
              <select
                value={String(val)}
                onChange={(e) => onCustomFieldChange(field.key, e.target.value)}
                className={`w-full bg-card border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors appearance-none shadow-2xs ${
                  isMissing ? "border-red-500/70" : "border-border"
                }`}
              >
                <option value="" className="bg-card text-gray-400">
                  - Select {field.label} -
                </option>
                {options.map((opt: string, idx: number) => (
                  <option key={idx} value={opt} className="bg-card text-foreground">
                    {opt}
                  </option>
                ))}
              </select>
              {isMissing && (
                <p className="text-[11px] text-red-400 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" />
                  <span>Please select {field.label}</span>
                </p>
              )}
            </div>
          );
        }

        return (
          <div key={field.key} className="space-y-1">
            <label className="text-sm text-gray-400">
              {field.label}
              {field.is_required && <span className="text-red-400 ml-1">*</span>}
            </label>
            <input
              type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
              value={val}
              onChange={(e) => onCustomFieldChange(field.key, e.target.value)}
              placeholder={
                field.type === "date"
                  ? undefined
                  : field.placeholder ||
                    `Enter ${field.label.toLowerCase()}...`
              }
              className={`w-full bg-transparent border rounded-xl px-4 py-2.5 outline-none focus:border-brand-500 transition-colors ${
                isMissing ? "border-red-500/70" : "border-border"
              }`}
            />
            {isMissing && (
              <p className="text-[11px] text-red-400 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                <span>Please input {field.label}</span>
              </p>
            )}
          </div>
        );
      })}
    </div>
  );

  if (embedded) {
    return <div className="pt-2 border-t border-border/60">{fieldsGrid}</div>;
  }

  return (
    <div className="space-y-6">
      <div className="bg-card border border-border rounded-3xl p-6 space-y-4 shadow-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">
            {isQuotation ? "Custom Quotation Fields" : "Custom Invoice Fields"}
          </h2>
          {canCustomize && (
            <Link
              href="/settings/invoice-layout"
              target="_blank"
              className="text-xs text-brand-400 hover:text-brand-300 flex items-center gap-1 transition-colors"
            >
              <span>Manage fields</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
        {fieldsGrid}
      </div>
    </div>
  );
}
