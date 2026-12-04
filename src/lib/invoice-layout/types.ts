// src/lib/invoice-layout/types.ts

export type PageSize = 'A4' | 'Letter';
export type PageOrientation = 'portrait';

export type BlockType =
  // Business separate
  | 'business_header'
  | 'logo'
  | 'business_address'
  | 'business_phone'
  | 'business_email'
  | 'business_website'
  | 'business_info' // legacy grouped
  // Invoice meta separate
  | 'document_title'
  | 'invoice_number'
  | 'invoice_date'
  | 'due_date'
  | 'invoice_meta' // legacy grouped
  // Client separate
  | 'client_header'
  | 'client_name'
  | 'client_address'
  | 'client_email'
  | 'client_phone'
  | 'bill_to' // legacy grouped
  // Items table & separate columns
  | 'items_table'
  | 'items_col_desc'
  | 'items_col_qty'
  | 'items_col_price'
  | 'items_col_amount'
  // Totals separate
  | 'total_subtotal'
  | 'total_discount'
  | 'total_tax'
  | 'total_advance'
  | 'total_invoice'
  | 'total_due'
  | 'totals_summary' // legacy grouped
  | 'amount_due_callout' // legacy grouped
  // Payment / Bank separate
  | 'bank_name'
  | 'bank_acc_name'
  | 'bank_acc_number'
  | 'bank_branch'
  | 'bank_details' // legacy grouped
  | 'notes'
  | 'terms'
  | 'signature'
  | 'custom_field'
  | 'image_block'
  | 'divider'
  | 'spacer'
  | 'text_block';

export interface BlockStyle {
  fontSize?: number; // pt (min 8)
  fontWeight?: 'normal' | 'medium' | 'semibold' | 'bold';
  fontFamily?: string;
  fontStyle?: 'normal' | 'italic';
  color?: string; // hex
  align?: 'left' | 'center' | 'right';
  paddingTop?: number;
  paddingBottom?: number;
  borderBottom?: boolean;
  borderColor?: string;
  backgroundColor?: string;
}

export interface LayoutBlock {
  id: string;
  type: BlockType;
  isCompulsory?: boolean; // Cannot be deleted or hidden
  props: Record<string, any>;
  styles?: BlockStyle;
  x?: number; // X coordinate in mm (Photoshop freeform drag-and-drop)
  y?: number; // Y coordinate in mm (Photoshop freeform drag-and-drop)
  width?: number; // Width in mm
  height?: number; // Height in mm
  zIndex?: number;
}

export interface SectionColumn {
  id: string;
  widthRatio: number; // 1 to 12 grid span (sum in a row = 12)
  blocks: LayoutBlock[];
}

export interface SectionRow {
  id: string;
  name?: string;
  columns: SectionColumn[];
  paddingTop?: number;
  paddingBottom?: number;
}

export interface LayoutTheme {
  fontFamily: 'Helvetica' | 'Inter' | 'Product Sans' | 'Times' | 'Courier';
  baseFontSize: number; // pt, default 10, min 8, max 16
  primaryColor: string; // brand/header color hex
  textColor: string; // text body color hex
  accentColor: string; // highlight color hex
  backgroundColor: string; // default #ffffff
  backgroundImage?: string; // Data URL or Image URL for blank format overlay
  backgroundOpacity?: number; // 0 to 1, default 1
  backgroundFit?: 'cover' | 'contain' | 'fill';
  showCurrency?: boolean; // default true
  showCents?: boolean; // default true
}

export interface InvoiceLayoutDefinition {
  version: number;
  pageSize: PageSize;
  orientation: PageOrientation;
  margins: {
    top: number; // mm
    right: number;
    bottom: number;
    left: number;
  };
  theme: LayoutTheme;
  sections: SectionRow[];
  lineItemsLimit?: number | null;
}

export type CustomFieldType = 'text' | 'number' | 'date' | 'dropdown' | 'boolean';

export interface CustomFieldDefinition {
  id: string;
  tenant_id?: number;
  key: string;
  label: string;
  type: CustomFieldType;
  options?: string[];
  default_value?: string | null;
  placeholder?: string | null;
  is_required: boolean;
  sort_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ResolvedCustomField extends CustomFieldDefinition {
  fromLayout?: boolean;
}

export type LayoutDocumentType = 'invoice' | 'quotation' | 'receipt' | 'all' | 'both' | 'off';

export interface InvoiceLayoutRecord {
  id: string;
  tenant_id: number;
  name: string;
  document_type: LayoutDocumentType | string;
  page_size: PageSize;
  orientation: PageOrientation;
  definition: InvoiceLayoutDefinition;
  is_default: boolean;
  is_active: boolean;
  thumbnail_url?: string | null;
  version: number;
  created_by?: number | null;
  created_at: string;
  updated_at: string;
  usage_count?: number;
}
