import test from "node:test";
import assert from "node:assert/strict";
import {
  slugifyCustomFieldKey,
  extractCustomFieldsFromLayout,
  resolveCustomFieldsForDocument,
  normalizeCustomFieldBlockKeys,
  seedDefaultCustomFieldValues,
  validateRequiredCustomFields,
} from "./custom-fields.ts";
import type { CustomFieldDefinition, InvoiceLayoutDefinition } from "./types.ts";

function makeLayout(blocks: any[]): InvoiceLayoutDefinition {
  return {
    version: 1,
    pageSize: "A4",
    orientation: "portrait",
    margins: { top: 15, right: 15, bottom: 15, left: 15 },
    theme: {
      fontFamily: "Helvetica",
      baseFontSize: 10,
      primaryColor: "#1A3A4A",
      textColor: "#222222",
      accentColor: "#00E35B",
      backgroundColor: "#ffffff",
    },
    sections: [
      {
        id: "sec_1",
        columns: [
          {
            id: "col_1",
            widthRatio: 12,
            blocks,
          },
        ],
      },
    ],
  };
}

test("Custom fields extraction, normalization, and validation", async (t) => {
  await t.test("slugifyCustomFieldKey produces clean snake_case keys", () => {
    assert.equal(slugifyCustomFieldKey("Purchase Order #"), "purchase_order");
    assert.equal(slugifyCustomFieldKey("  Vehicle No. 1 "), "vehicle_no_1");
    assert.equal(slugifyCustomFieldKey("---"), "");
  });

  await t.test("extractCustomFieldsFromLayout reads custom_field blocks directly from layout", () => {
    const layout = makeLayout([
      { id: "b1", type: "text_block", props: { content: "Static text" } },
      {
        id: "b2",
        type: "custom_field",
        props: {
          fieldKey: "po_number",
          label: "PO Number",
          fieldType: "text",
          isRequired: true,
          placeholder: "Enter PO#",
        },
      },
      {
        id: "b3",
        type: "custom_field",
        props: {
          fieldKey: "delivery_mode",
          label: "Delivery Mode",
          fieldType: "dropdown",
          options: ["Pickup", "Courier"],
          defaultValue: "Courier",
        },
      },
    ]);

    const extracted = extractCustomFieldsFromLayout(layout);
    assert.equal(extracted.length, 2);
    assert.equal(extracted[0].key, "po_number");
    assert.equal(extracted[0].label, "PO Number");
    assert.equal(extracted[0].type, "text");
    assert.equal(extracted[0].is_required, true);
    assert.equal(extracted[0].fromLayout, true);
    assert.equal(extracted[1].key, "delivery_mode");
    assert.equal(extracted[1].type, "dropdown");
    assert.deepEqual(extracted[1].options, ["Pickup", "Courier"]);
    assert.equal(extracted[1].default_value, "Courier");
  });

  await t.test("resolveCustomFieldsForDocument merges layout fields and workspace fields without duplicates", () => {
    const layout = makeLayout([
      {
        id: "b1",
        type: "custom_field",
        props: { fieldKey: "po_number", label: "PO Number" },
      },
    ]);

    const workspaceFields: CustomFieldDefinition[] = [
      {
        id: "wf_1",
        key: "po_number",
        label: "Purchase Order",
        type: "text",
        is_required: true,
        sort_order: 0,
        is_active: true,
      },
      {
        id: "wf_2",
        key: "warranty_months",
        label: "Warranty (Months)",
        type: "number",
        is_required: false,
        sort_order: 1,
        is_active: true,
      },
    ];

    const resolved = resolveCustomFieldsForDocument(layout, workspaceFields);
    assert.equal(resolved.length, 2);
    assert.equal(resolved[0].key, "po_number");
    assert.equal(resolved[0].fromLayout, true);
    assert.equal(resolved[0].is_required, true);
    assert.equal(resolved[1].key, "warranty_months");
    assert.equal(resolved[1].fromLayout, false);
  });

  await t.test("normalizeCustomFieldBlockKeys auto-generates unique keys when missing", () => {
    const layout = makeLayout([
      { id: "b1", type: "custom_field", props: { label: "Vehicle No" } },
      { id: "b2", type: "custom_field", props: { label: "" } },
    ]);

    const normalized = normalizeCustomFieldBlockKeys(layout);
    const blocks = normalized.sections[0].columns[0].blocks;
    assert.equal(blocks[0].props.fieldKey, "vehicle_no");
    assert.equal(blocks[1].props.fieldKey, "custom_field_1");
    assert.equal(blocks[1].props.label, "Custom Field 1");
  });

  await t.test("seedDefaultCustomFieldValues populates defaults only for unset keys", () => {
    const fields = extractCustomFieldsFromLayout(
      makeLayout([
        {
          id: "b1",
          type: "custom_field",
          props: { fieldKey: "terms", label: "Terms", defaultValue: "Net 30" },
        },
        {
          id: "b2",
          type: "custom_field",
          props: { fieldKey: "rush", label: "Rush Order", fieldType: "boolean", defaultValue: "true" },
        },
      ])
    );

    const seeded = seedDefaultCustomFieldValues(fields, { terms: "Net 15" });
    assert.equal(seeded.changed, true);
    assert.equal(seeded.values.terms, "Net 15");
    assert.equal(seeded.values.rush, true);
  });

  await t.test("validateRequiredCustomFields detects missing required text and boolean fields", () => {
    const fields = extractCustomFieldsFromLayout(
      makeLayout([
        {
          id: "b1",
          type: "custom_field",
          props: { fieldKey: "po_number", label: "PO Number", isRequired: true },
        },
        {
          id: "b2",
          type: "custom_field",
          props: { fieldKey: "notes_opt", label: "Optional", isRequired: false },
        },
        {
          id: "b3",
          type: "custom_field",
          props: { fieldKey: "confirmed", label: "Confirmed", fieldType: "boolean", isRequired: true },
        },
      ])
    );

    const fail = validateRequiredCustomFields(fields, { po_number: "  ", confirmed: false });
    assert.equal(fail.valid, false);
    assert.deepEqual(fail.missingKeys, ["po_number", "confirmed"]);
    assert.deepEqual(fail.missingLabels, ["PO Number", "Confirmed"]);

    const pass = validateRequiredCustomFields(fields, { po_number: "PO-99", confirmed: true });
    assert.equal(pass.valid, true);
    assert.deepEqual(pass.missingKeys, []);
  });

  await t.test("date custom field type is preserved and inherits workspace date type when block is not explicitly overridden", () => {
    const layout = makeLayout([
      {
        id: "b1",
        type: "custom_field",
        props: { fieldKey: "event_date", label: "Event Date", fieldType: "date" },
      },
      {
        id: "b2",
        type: "custom_field",
        props: { fieldKey: "delivery_date", label: "Delivery Date", fieldType: "text" },
      },
    ]);

    const workspaceFields: CustomFieldDefinition[] = [
      {
        id: "wf_1",
        key: "delivery_date",
        label: "Delivery Date",
        type: "date",
        is_required: false,
        sort_order: 0,
        is_active: true,
      },
    ];

    const resolved = extractCustomFieldsFromLayout(layout, workspaceFields);
    assert.equal(resolved[0].type, "date");
    assert.equal(resolved[1].type, "date");
  });
});
