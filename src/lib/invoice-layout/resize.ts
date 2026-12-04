// src/lib/invoice-layout/resize.ts
import type { LayoutBlock } from "./types";

export const PX_PER_MM = 3.779527559;

export const GROUPED_ITEM_COLUMN_TYPES = [
  "items_col_desc",
  "items_col_qty",
  "items_col_price",
  "items_col_amount",
] as const;

export function isItemColumnBlock(block: Pick<LayoutBlock, "type">): boolean {
  return (GROUPED_ITEM_COLUMN_TYPES as readonly string[]).includes(block.type);
}

export function isGroupedItemColumnBlock(block: Pick<LayoutBlock, "type" | "props">): boolean {
  return isItemColumnBlock(block) && block.props?.itemIndex === undefined;
}

export function getVisibleItemRowCount(
  block: Pick<LayoutBlock, "props">,
  layoutLineItemsLimit: number | null | undefined,
  sampleItemsCount: number
): number {
  const limit = block.props?.maxItems ?? layoutLineItemsLimit;
  const effectiveLimit =
    typeof limit === "number" && limit > 0 ? Math.min(limit, sampleItemsCount) : sampleItemsCount;
  return Math.max(1, effectiveLimit);
}

export function calculateRowHeightFromTotalHeight(
  totalRowsHeightMm: number,
  visibleRowCount: number
): number {
  const safeCount = Math.max(1, visibleRowCount);
  const raw = totalRowsHeightMm / safeCount;
  return Math.max(2, Math.min(50, Math.round(raw * 100) / 100));
}

export interface DiagonalResizeInput {
  block: LayoutBlock;
  dxMm: number;
  dyMm: number;
  startWidthMm: number;
  startHeightMm: number;
  headerHeightMm: number;
  visibleRowCount: number;
  paperWidthMm: number;
  paperHeightMm: number;
  didResizeY: boolean;
  pxPerMm?: number;
}

export interface DiagonalResizeResult {
  width: number;
  height?: number;
  props?: Record<string, any>;
}

/**
 * Computes updated block width, height, and/or rowHeightMm from a diagonal corner drag.
 * For grouped item columns and tables, vertical resizing adjusts rowHeightMm across all
 * currently visible rows so text aligns 1:1 with pre-printed blank format tables.
 */
export function calculateDiagonalResize({
  block,
  dxMm,
  dyMm,
  startWidthMm,
  startHeightMm,
  headerHeightMm,
  visibleRowCount,
  paperWidthMm,
  paperHeightMm,
  didResizeY,
  pxPerMm = PX_PER_MM,
}: DiagonalResizeInput): DiagonalResizeResult {
  const blockX = block.x ?? 0;
  const blockY = block.y ?? 0;
  const maxWidthMm = Math.max(8, paperWidthMm - blockX);
  const width = Math.round(Math.max(8, Math.min(maxWidthMm, startWidthMm + dxMm)) * 10) / 10;

  if (!didResizeY) {
    return { width };
  }

  const isGroupedCol = isGroupedItemColumnBlock(block);
  const isItemsTable = block.type === "items_table";
  const isSingleItem = isItemColumnBlock(block) && block.props?.itemIndex !== undefined;

  if (isGroupedCol || isItemsTable) {
    const safeRows = Math.max(1, visibleRowCount);
    const startRowsHeightMm = Math.max(2, startHeightMm - headerHeightMm);
    const maxRowsHeightMm = Math.max(safeRows * 2, paperHeightMm - blockY - headerHeightMm);
    const newRowsHeightMm = Math.max(
      safeRows * 2,
      Math.min(maxRowsHeightMm, startRowsHeightMm + dyMm)
    );
    const rowHeightMm = calculateRowHeightFromTotalHeight(newRowsHeightMm, safeRows);

    return {
      width,
      props: {
        ...(block.props || {}),
        rowHeightMm,
      },
    };
  }

  if (isSingleItem) {
    const maxH = Math.max(2, paperHeightMm - blockY);
    const height = Math.round(Math.max(2, Math.min(maxH, startHeightMm + dyMm)) * 10) / 10;
    return {
      width,
      height,
      props: {
        ...(block.props || {}),
        rowHeightMm: height,
      },
    };
  }

  if (block.type === "spacer") {
    const startPx = Number(block.props?.height) || Math.round(startHeightMm * pxPerMm);
    const nextPx = Math.round(Math.max(4, Math.min(400, startPx + dyMm * pxPerMm)));
    return {
      width,
      props: {
        ...(block.props || {}),
        height: nextPx,
      },
    };
  }

  if (block.type === "logo" || block.type === "image_block") {
    const maxH = Math.max(5, paperHeightMm - blockY);
    const height = Math.round(Math.max(5, Math.min(maxH, startHeightMm + dyMm)) * 10) / 10;
    const nextProps: Record<string, any> = {
      ...(block.props || {}),
      maxHeight: Math.round(height * pxPerMm),
    };
    if (block.type === "image_block") {
      nextProps.maxWidth = Math.round(width * pxPerMm);
    }
    return {
      width,
      height,
      props: nextProps,
    };
  }

  const maxH = Math.max(4, paperHeightMm - blockY);
  const height = Math.round(Math.max(4, Math.min(maxH, startHeightMm + dyMm)) * 10) / 10;
  return {
    width,
    height,
  };
}
