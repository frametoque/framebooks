// src/lib/invoice-layout/resize.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateDiagonalResize,
  calculateRowHeightFromTotalHeight,
  getVisibleItemRowCount,
} from "./resize.ts";
import { SAMPLE_INVOICE_DATA } from "./sample-data.ts";
import {
  computeQuotationPdfAmounts,
  formatInvoiceAmount,
  getInvoiceCurrencyParts,
} from "./currency.ts";
import type { LayoutBlock } from "./types.ts";

describe("SAMPLE_INVOICE_DATA", () => {
  it("contains more than 10 line items (up to 20) for pre-printed table alignment", () => {
    assert.equal(SAMPLE_INVOICE_DATA.items.length, 20);
  });
});

describe("getVisibleItemRowCount", () => {
  it("uses block maxItems when set, falling back to layout limit, then sample count", () => {
    assert.equal(getVisibleItemRowCount({ props: { maxItems: 16 } }, 10, 20), 16);
    assert.equal(getVisibleItemRowCount({ props: { maxItems: null } }, 14, 20), 14);
    assert.equal(getVisibleItemRowCount({ props: {} }, null, 20), 20);
  });
});

describe("calculateRowHeightFromTotalHeight", () => {
  it("divides height evenly with 0.01mm precision and clamps bounds", () => {
    assert.equal(calculateRowHeightFromTotalHeight(97, 15), 6.47);
    assert.equal(calculateRowHeightFromTotalHeight(10, 20), 2);
    assert.equal(calculateRowHeightFromTotalHeight(500, 5), 50);
  });
});

describe("calculateDiagonalResize", () => {
  it("updates width and rowHeightMm when diagonally resizing a grouped items column", () => {
    const block: LayoutBlock = {
      id: "b1",
      type: "items_col_desc",
      x: 15,
      y: 90,
      width: 80,
      props: { rowHeightMm: 8, maxItems: 15, showHeader: false },
    };

    const res = calculateDiagonalResize({
      block,
      dxMm: 12.4,
      dyMm: -22.5,
      startWidthMm: 80,
      startHeightMm: 120,
      headerHeightMm: 0,
      visibleRowCount: 15,
      paperWidthMm: 210,
      paperHeightMm: 297,
      didResizeY: true,
    });

    assert.equal(res.width, 92.4);
    assert.equal(res.height, undefined);
    assert.equal(res.props?.rowHeightMm, 6.5);
  });

  it("does not alter rowHeightMm during horizontal-only drag", () => {
    const block: LayoutBlock = {
      id: "b1",
      type: "items_col_qty",
      x: 100,
      y: 90,
      width: 15,
      props: { rowHeightMm: 6.5, maxItems: 15 },
    };

    const res = calculateDiagonalResize({
      block,
      dxMm: -3,
      dyMm: 0.2,
      startWidthMm: 15,
      startHeightMm: 97.5,
      headerHeightMm: 0,
      visibleRowCount: 15,
      paperWidthMm: 210,
      paperHeightMm: 297,
      didResizeY: false,
    });

    assert.equal(res.width, 12);
    assert.equal(res.props, undefined);
  });

  it("allows narrow widths down to 8mm for Qty columns", () => {
    const block: LayoutBlock = {
      id: "b_qty",
      type: "items_col_qty",
      x: 110,
      y: 90,
      width: 20,
      props: { rowHeightMm: 8 },
    };

    const res = calculateDiagonalResize({
      block,
      dxMm: -15,
      dyMm: 0,
      startWidthMm: 20,
      startHeightMm: 80,
      headerHeightMm: 0,
      visibleRowCount: 10,
      paperWidthMm: 210,
      paperHeightMm: 297,
      didResizeY: false,
    });

    assert.equal(res.width, 8);
  });

  it("updates both width and height on single-item and generic text blocks", () => {
    const single: LayoutBlock = {
      id: "s1",
      type: "items_col_desc",
      x: 15,
      y: 90,
      width: 75,
      height: 8,
      props: { itemIndex: 0, rowHeightMm: 8 },
    };

    const singleRes = calculateDiagonalResize({
      block: single,
      dxMm: 10,
      dyMm: -1.5,
      startWidthMm: 75,
      startHeightMm: 8,
      headerHeightMm: 0,
      visibleRowCount: 1,
      paperWidthMm: 210,
      paperHeightMm: 297,
      didResizeY: true,
    });

    assert.equal(singleRes.width, 85);
    assert.equal(singleRes.height, 6.5);
    assert.equal(singleRes.props?.rowHeightMm, 6.5);

    const textBlock: LayoutBlock = {
      id: "t1",
      type: "text_block",
      x: 20,
      y: 30,
      width: 100,
      props: { content: "Hello" },
    };

    const textRes = calculateDiagonalResize({
      block: textBlock,
      dxMm: 20,
      dyMm: 15,
      startWidthMm: 100,
      startHeightMm: 10,
      headerHeightMm: 0,
      visibleRowCount: 1,
      paperWidthMm: 210,
      paperHeightMm: 297,
      didResizeY: true,
    });

    assert.equal(textRes.width, 120);
    assert.equal(textRes.height, 25);
  });
});

describe("currency and cents formatting", () => {
  it("shows Rs. and cents by default", () => {
    assert.equal(formatInvoiceAmount(180000, "LKR"), "Rs. 180,000.00");
    assert.deepEqual(getInvoiceCurrencyParts(180000, "LKR"), {
      symbol: "Rs.",
      formatted: "180,000.00",
    });
  });

  it("hides Rs. when showCurrency is false", () => {
    assert.equal(formatInvoiceAmount(180000, "LKR", false, true), "180,000.00");
    assert.deepEqual(getInvoiceCurrencyParts(180000, "LKR", false, true), {
      symbol: "",
      formatted: "180,000.00",
    });
  });

  it("hides cents when showCents is false", () => {
    assert.equal(formatInvoiceAmount(180000, "LKR", true, false), "Rs. 180,000");
    assert.equal(formatInvoiceAmount(180000, "LKR", false, false), "180,000");
    assert.deepEqual(getInvoiceCurrencyParts(180000, "LKR", false, false), {
      symbol: "",
      formatted: "180,000",
    });
  });

  it("computes pre-discount subtotal and post-discount total for quotation PDFs", () => {
    const summary = computeQuotationPdfAmounts({
      amount: 235000,
      discount: 5000,
      advance: 0,
      total_due: 235000,
      items: [
        { quantity: 1, rate: 50000, total: 50000 },
        { quantity: 3, rate: 30000, total: 90000 },
        { quantity: 1, rate: 100000, total: 100000 },
      ],
    });
    assert.deepEqual(summary, {
      subtotal: 240000,
      discount: 5000,
      advance: 0,
      total: 235000,
      total_due: 235000,
    });

    const fallbackSummary = computeQuotationPdfAmounts({
      amount: 235000,
      discount: 5000,
      advance: 50000,
      items: [],
    });
    assert.deepEqual(fallbackSummary, {
      subtotal: 240000,
      discount: 5000,
      advance: 50000,
      total: 235000,
      total_due: 185000,
    });
  });
});
