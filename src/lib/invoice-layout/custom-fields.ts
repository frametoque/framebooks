// src/lib/invoice-layout/custom-fields.ts
import type {
  CustomFieldDefinition,
  CustomFieldType,
  InvoiceLayoutDefinition,
  LayoutBlock,
  ResolvedCustomField,
} from "./types";

const VALID_FIELD_TYPES: CustomFieldType[] = [
  "text",
  "number",
  "date",
  "dropdown",
  "boolean",
];

/**
 * Convert a human-readable label into a clean snake_case custom field key.
 */
export function slugifyCustomFieldKey(input: string): string {
  return String(input || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Safely parse a layout definition that may arrive as JSON string or object.
 */
export function parseLayoutDefinition(def: unknown): InvoiceLayoutDefinition | null {
  if (!def) return null;
  if (typeof def === "string") {
    try {
      const parsed = JSON.parse(def);
      return parsed && typeof parsed === "object" ? (parsed as InvoiceLayoutDefinition) : null;
    } catch {
      return null;
    }
  }
  if (typeof def === "object") {
    return def as InvoiceLayoutDefinition;
  }
  return null;
}

function normalizeFieldType(raw: unknown): CustomFieldType {
  if (typeof raw === "string" && VALID_FIELD_TYPES.includes(raw as CustomFieldType)) {
    return raw as CustomFieldType;
  }
  return "text";
}

function normalizeOptions(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Extract all `custom_field` blocks from a layout definition as resolved field metadata.
 * Enriches block-level settings with any matching workspace custom field definition.
 */
export function extractCustomFieldsFromLayout(
  def: unknown,
  workspaceFields: CustomFieldDefinition[] = []
): ResolvedCustomField[] {
  const parsed = parseLayoutDefinition(def);
  if (!parsed || !Array.isArray(parsed.sections)) return [];

  const workspaceByKey = new Map<string, CustomFieldDefinition>();
  for (const wf of workspaceFields || []) {
    if (wf?.key) {
      workspaceByKey.set(wf.key.trim().toLowerCase(), wf);
    }
  }

  const seen = new Map<string, ResolvedCustomField>();
  let order = 0;

  for (const section of parsed.sections) {
    if (!Array.isArray(section?.columns)) continue;
    for (const col of section.columns) {
      if (!Array.isArray(col?.blocks)) continue;
      for (const block of col.blocks) {
        if (!block || block.type !== "custom_field") continue;

        const props = block.props || {};
        const rawKey = typeof props.fieldKey === "string" ? props.fieldKey.trim() : "";
        const rawLabel = typeof props.label === "string" ? props.label.trim() : "";
        const derivedKey = rawKey
          ? slugifyCustomFieldKey(rawKey) || rawKey
          : slugifyCustomFieldKey(rawLabel) || `custom_field_${slugifyCustomFieldKey(block.id) || order + 1}`;

        const wsMatch = workspaceByKey.get(derivedKey.toLowerCase());
        const label = rawLabel || wsMatch?.label || derivedKey.replace(/_/g, " ");
        const rawBlockType = props.fieldType ?? props.type;
        const type =
          rawBlockType && (props.fieldTypeExplicit || !wsMatch?.type || rawBlockType !== "text")
            ? normalizeFieldType(rawBlockType)
            : normalizeFieldType(wsMatch?.type ?? rawBlockType);
        const blockOptions = normalizeOptions(props.options);
        const options = blockOptions.length > 0 ? blockOptions : normalizeOptions(wsMatch?.options);
        const defaultValue =
          props.defaultValue !== undefined && props.defaultValue !== null && String(props.defaultValue) !== ""
            ? String(props.defaultValue)
            : wsMatch?.default_value ?? null;
        const placeholder =
          typeof props.placeholder === "string" && props.placeholder.trim()
            ? props.placeholder.trim()
            : wsMatch?.placeholder ?? null;
        const isRequired = Boolean(props.isRequired ?? wsMatch?.is_required);

        const existing = seen.get(derivedKey);
        if (existing) {
          existing.is_required = existing.is_required || isRequired;
          if (!existing.options?.length && options.length > 0) existing.options = options;
          if (!existing.default_value && defaultValue) existing.default_value = defaultValue;
          if (!existing.placeholder && placeholder) existing.placeholder = placeholder;
          continue;
        }

        seen.set(derivedKey, {
          id: wsMatch?.id || `layout_${block.id}`,
          key: derivedKey,
          label,
          type,
          options,
          default_value: defaultValue,
          placeholder,
          is_required: isRequired,
          sort_order: order++,
          is_active: true,
          fromLayout: true,
        });
      }
    }
  }

  return Array.from(seen.values());
}

/**
 * Merge custom fields defined on the active layout with workspace-wide custom fields.
 * Layout fields come first and take precedence on matching keys.
 */
export function resolveCustomFieldsForDocument(
  def: unknown,
  workspaceFields: CustomFieldDefinition[] = []
): ResolvedCustomField[] {
  const layoutFields = extractCustomFieldsFromLayout(def, workspaceFields);
  const byKey = new Map<string, ResolvedCustomField>();

  for (const lf of layoutFields) {
    byKey.set(lf.key.toLowerCase(), lf);
  }

  for (const wf of workspaceFields || []) {
    if (!wf?.key || wf.is_active === false) continue;
    const normKey = wf.key.trim().toLowerCase();
    if (!byKey.has(normKey)) {
      byKey.set(normKey, {
        ...wf,
        type: normalizeFieldType(wf.type),
        options: normalizeOptions(wf.options),
        fromLayout: false,
      });
    }
  }

  return Array.from(byKey.values());
}

/**
 * Ensure every `custom_field` block in a layout definition has a clean, non-empty `fieldKey` and `label`.
 */
export function normalizeCustomFieldBlockKeys(
  def: InvoiceLayoutDefinition
): InvoiceLayoutDefinition {
  if (!def || !Array.isArray(def.sections)) return def;

  const usedKeyLabels = new Map<string, string>();
  let fallbackCounter = 1;

  const nextSections = def.sections.map((section) => {
    if (!Array.isArray(section.columns)) return section;
    return {
      ...section,
      columns: section.columns.map((col) => {
        if (!Array.isArray(col.blocks)) return col;
        return {
          ...col,
          blocks: col.blocks.map((block: LayoutBlock) => {
            if (!block || block.type !== "custom_field") return block;

            const props = { ...(block.props || {}) };
            const label =
              typeof props.label === "string" && props.label.trim()
                ? props.label.trim()
                : typeof props.fieldKey === "string" && props.fieldKey.trim()
                ? props.fieldKey.trim().replace(/_/g, " ")
                : `Custom Field ${fallbackCounter}`;

            let key =
              typeof props.fieldKey === "string" && props.fieldKey.trim()
                ? slugifyCustomFieldKey(props.fieldKey)
                : slugifyCustomFieldKey(label);

            if (!key) {
              key = `custom_field_${fallbackCounter++}`;
            }

            // If key wasn't explicitly set by user and collides with a different label, disambiguate
            if (!props.fieldKey?.trim()) {
              const baseKey = key;
              let suffix = 2;
              while (
                usedKeyLabels.has(key) &&
                usedKeyLabels.get(key) !== label.toLowerCase()
              ) {
                key = `${baseKey}_${suffix++}`;
              }
            }

            usedKeyLabels.set(key, label.toLowerCase());

            return {
              ...block,
              props: {
                ...props,
                fieldKey: key,
                label,
                fieldType: normalizeFieldType(props.fieldType ?? props.type),
                options: normalizeOptions(props.options),
                showLabel: props.showLabel !== false,
                isRequired: Boolean(props.isRequired),
              },
            };
          }),
        };
      }),
    };
  });

  return { ...def, sections: nextSections };
}

/**
 * Seed default values into `currentValues` for any resolved fields not yet populated.
 */
export function seedDefaultCustomFieldValues(
  fields: ResolvedCustomField[],
  currentValues: Record<string, any>
): { changed: boolean; values: Record<string, any> } {
  let changed = false;
  const next = { ...(currentValues || {}) };

  for (const field of fields) {
    if (!field.key) continue;
    if (next[field.key] === undefined && field.default_value !== undefined && field.default_value !== null && field.default_value !== "") {
      next[field.key] =
        field.type === "boolean"
          ? String(field.default_value).toLowerCase() === "true"
          : field.default_value;
      changed = true;
    }
  }

  return { changed, values: next };
}

/**
 * Validate that all required custom fields have a non-empty value.
 */
export function validateRequiredCustomFields(
  fields: ResolvedCustomField[],
  values: Record<string, any>
): { valid: boolean; missingKeys: string[]; missingLabels: string[] } {
  const missingKeys: string[] = [];
  const missingLabels: string[] = [];

  for (const field of fields) {
    if (!field.is_required) continue;
    const rawVal = values?.[field.key];
    const effectiveVal =
      rawVal !== undefined && rawVal !== null && rawVal !== ""
        ? rawVal
        : field.default_value;

    const isMissing =
      field.type === "boolean"
        ? effectiveVal !== true && effectiveVal !== "true"
        : effectiveVal === undefined ||
          effectiveVal === null ||
          String(effectiveVal).trim() === "";

    if (isMissing) {
      missingKeys.push(field.key);
      missingLabels.push(field.label || field.key);
    }
  }

  return {
    valid: missingKeys.length === 0,
    missingKeys,
    missingLabels,
  };
}
