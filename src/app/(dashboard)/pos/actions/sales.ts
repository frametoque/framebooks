"use server";

import sql from "@/lib/db";
import { revalidatePath } from "next/cache";
import { requirePosPermission } from "@/app/(dashboard)/user/actions/rbac";
import { recordStockMovements, getPosSettings } from "@/lib/pos/stock-service";
import { logSystemAction } from "@/lib/logger";

export interface CartItem {
  id: number; // inventory id
  name: string;
  sku: string;
  price: number;
  costPrice?: number;
  quantity: number;
  taxRate?: number;
  discount?: number; // item-level discount percentage or amount
  discountType?: 'percent' | 'fixed';
  discountReason?: string;
  brand?: string | null;
  category?: string;
  unit?: string;
}

export interface CheckoutPayload {
  items: CartItem[];
  customerName?: string;
  customerPhone?: string;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  paymentMethod: 'Cash' | 'Card' | 'Bank Transfer' | 'Split';
  amountTendered: number;
  changeReturned: number;
  notes?: string;
}

/**
 * Helper to generate unique order number like ORD-YYYYMMDD-XXXX
 */
async function generateOrderNumber(tenantId: number): Promise<string> {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const prefix = `REC-${dateStr}`;

  const lastOrder = await sql`
    SELECT order_number FROM pos_orders 
    WHERE tenant_id = ${tenantId} AND (order_number LIKE ${prefix + '%'} OR order_number LIKE ${`POS-${dateStr}%`})
    ORDER BY id DESC LIMIT 1
  `;

  let nextSeq = 1;
  if (lastOrder.length > 0) {
    const parts = lastOrder[0].order_number.split('-');
    const lastNum = parseInt(parts[parts.length - 1] || '0', 10);
    if (!isNaN(lastNum)) nextSeq = lastNum + 1;
  }

  return `${prefix}-${nextSeq.toString().padStart(4, '0')}`;
}

/**
 * Helper to generate invoice id like INV-XXXX
 */
async function generateInvoiceId(tenantId: number): Promise<string> {
  const existingRows = await sql`SELECT invoice_id FROM invoices WHERE tenant_id = ${tenantId}`;
  const numbers = new Set<number>();
  for (const row of existingRows) {
    const match = row.invoice_id?.match(/^INV-(\d+)$/i);
    if (match) numbers.add(parseInt(match[1], 10));
  }
  let nextNum = 1;
  while (numbers.has(nextNum)) nextNum++;
  return `INV-${String(nextNum).padStart(4, '0')}`;
}

/**
 * Open or retrieve active shift for current cashier/user on a specific counter.
 */
export async function getOrCreateShiftAction(openingCash: number = 0, notes?: string, counterId?: number) {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error, shift: null };
  }

  const tenantId = Number(perm.context.tenantId);
  const userId = Number(perm.context.userId);

  try {
    // Resolve counter
    let resolvedCounterId: number | null = counterId ? Number(counterId) : null;
    let resolvedCounterName: string = "Counter 1";

    if (counterId) {
      const cRows = await sql`
        SELECT id, name FROM pos_counters 
        WHERE id = ${counterId} AND tenant_id = ${tenantId}
        LIMIT 1
      `;
      if (cRows.length > 0) {
        resolvedCounterId = Number(cRows[0].id);
        resolvedCounterName = cRows[0].name;
      }
    } else {
      // Find first active counter or default Counter 1
      const defaultCRows = await sql`
        SELECT id, name FROM pos_counters 
        WHERE tenant_id = ${tenantId} AND is_active = true
        ORDER BY id ASC LIMIT 1
      `;
      if (defaultCRows.length > 0) {
        resolvedCounterId = Number(defaultCRows[0].id);
        resolvedCounterName = defaultCRows[0].name;
      } else {
        const created = await sql`
          INSERT INTO pos_counters (tenant_id, name, code, is_active)
          VALUES (${tenantId}, 'Counter 1', 'C1', true)
          ON CONFLICT (tenant_id, name) DO UPDATE SET is_active = true
          RETURNING id, name
        `;
        resolvedCounterId = Number(created[0].id);
        resolvedCounterName = created[0].name;
      }
    }

    // Check for open shift on this specific counter (or user)
    const openShifts = await sql`
      SELECT id, tenant_id, user_id, user_name, shift_number, counter_id, counter_name, opened_at, opening_cash, status, notes
      FROM pos_shifts
      WHERE tenant_id = ${tenantId} 
        AND status = 'open'
        AND (${resolvedCounterId ? sql`counter_id = ${resolvedCounterId}` : sql`user_id = ${userId}`})
      ORDER BY id DESC LIMIT 1
    `;

    if (openShifts.length > 0) {
      return { success: true, shift: openShifts[0] };
    }

    // Fetch user name
    const userRow = await sql`SELECT full_name FROM users WHERE id = ${userId} LIMIT 1`;
    const userName = userRow[0]?.full_name || 'Cashier';

    // Calculate next sequential shift number for this specific tenant
    const countRows = await sql`
      SELECT COALESCE(MAX(shift_number), 0) + 1 AS next_num
      FROM pos_shifts
      WHERE tenant_id = ${tenantId}
    `;
    const shiftNumber = Number(countRows[0]?.next_num || 1);

    // Create new shift
    const newShift = await sql`
      INSERT INTO pos_shifts (
        tenant_id, user_id, user_name, shift_number, counter_id, counter_name, opened_at, opening_cash, status, notes
      ) VALUES (
        ${tenantId}, ${userId}, ${userName}, ${shiftNumber}, ${resolvedCounterId}, ${resolvedCounterName}, NOW(), ${openingCash}, 'open', ${notes || null}
      )
      RETURNING id, tenant_id, user_id, user_name, shift_number, counter_id, counter_name, opened_at, opening_cash, status, notes
    `;

    await logSystemAction(`Cashier ${userName} opened POS Shift #${shiftNumber} on ${resolvedCounterName} with cash ${openingCash}`);
    return { success: true, shift: newShift[0] };
  } catch (err: any) {
    return { success: false, error: err.message, shift: null };
  }
}

/**
 * Fetch shift summary metrics (sales, cash, orders).
 */
export async function getShiftSummaryAction(shiftId: number) {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error };
  }

  const tenantId = Number(perm.context.tenantId);

  try {
    const shiftRows = await sql`
      SELECT * FROM pos_shifts WHERE id = ${shiftId} AND tenant_id = ${tenantId} LIMIT 1
    `;
    if (shiftRows.length === 0) return { success: false, error: "Shift not found" };

    const shift = shiftRows[0];

    const orderStats = await sql`
      SELECT 
        COUNT(*) as total_orders,
        COALESCE(SUM(total_amount), 0) as total_sales,
        COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN total_amount ELSE 0 END), 0) as cash_sales,
        COALESCE(SUM(CASE WHEN payment_method = 'Card' THEN total_amount ELSE 0 END), 0) as card_sales,
        COALESCE(SUM(CASE WHEN payment_method = 'Bank Transfer' THEN total_amount ELSE 0 END), 0) as transfer_sales
      FROM pos_orders
      WHERE tenant_id = ${tenantId} AND shift_id = ${shiftId} AND status = 'completed'
    `;

    const stats = orderStats[0];
    const openingCash = parseFloat(shift.opening_cash || 0);
    const cashSales = parseFloat(stats.cash_sales || 0);
    const expectedCash = openingCash + cashSales;

    return {
      success: true,
      shift,
      metrics: {
        totalOrders: parseInt(stats.total_orders || '0'),
        totalSales: parseFloat(stats.total_sales || 0),
        cashSales,
        cardSales: parseFloat(stats.card_sales || 0),
        transferSales: parseFloat(stats.transfer_sales || 0),
        openingCash,
        expectedCash,
      }
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Close POS Shift and reconcile cash drawer.
 */
export async function closeShiftAction(shiftId: number, closingCash: number, notes?: string) {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error };
  }

  const tenantId = Number(perm.context.tenantId);

  try {
    const summary = await getShiftSummaryAction(shiftId);
    if (!summary.success || !summary.metrics) {
      return { success: false, error: "Unable to calculate shift reconciliation metrics." };
    }

    const expectedCash = summary.metrics.expectedCash;

    await sql`
      UPDATE pos_shifts SET
        closed_at = NOW(),
        closing_cash = ${closingCash},
        expected_cash = ${expectedCash},
        notes = ${notes || null},
        status = 'closed'
      WHERE id = ${shiftId} AND tenant_id = ${tenantId}
    `;

    await logSystemAction(
      `Closed POS shift #${shiftId}: counted cash ${closingCash}, expected ${expectedCash} (variance: ${closingCash - expectedCash})`
    );

    return { success: true, variance: closingCash - expectedCash };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Core Checkout Service:
 * 1. Decrements stock in atomic DB transaction.
 * 2. Creates accounting invoice in `invoices` and `invoice_items`.
 * 3. Creates income entry in `incomes` (posted directly to existing ledger).
 * 4. Records POS receipt in `pos_orders`.
 */
export async function checkoutPosOrderAction(payload: CheckoutPayload, shiftId?: number | null) {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error };
  }

  const tenantId = Number(perm.context.tenantId);
  const userId = Number(perm.context.userId);

  if (!payload.items || payload.items.length === 0) {
    return { success: false, error: "Cart is empty." };
  }

  try {
    // 1. Resolve User Name
    const userRow = await sql`SELECT full_name FROM users WHERE id = ${userId} LIMIT 1`;
    const userName = userRow[0]?.full_name || 'Cashier';

    // 2. Generate unique order number and invoice number
    const orderNumber = await generateOrderNumber(tenantId);
    const invoiceId = await generateInvoiceId(tenantId);

    // 3. Resolve customer / client in clients
    const customerName = (payload.customerName || 'Walk-in Customer').trim();
    const customerPhone = payload.customerPhone?.trim() || null;

    let clientId: string | null = null;
    const clientRows = await sql`
      SELECT id FROM clients 
      WHERE tenant_id = ${tenantId} AND (LOWER(full_name) = LOWER(${customerName}))
      LIMIT 1
    `;
    if (clientRows.length > 0) {
      clientId = clientRows[0].id;
    } else {
      clientId = 'C-POS-' + Date.now();
      const { encryptField, blindIndex } = await import("@/lib/security/crypto");
      const cPhoneEnc = customerPhone
        ? encryptField(customerPhone, { tenantId, table: "clients", column: "phone", recordId: clientId })
        : null;
      const cPhoneBidx = customerPhone ? blindIndex(customerPhone, tenantId) : null;
      await sql`
        INSERT INTO clients (id, full_name, phone, phone_enc, phone_bidx, active, tenant_id)
        VALUES (${clientId}, ${customerName}, ${customerPhone}, ${cPhoneEnc}, ${cPhoneBidx}, true, ${tenantId})
      `;
    }

    // 4. Resolve default account for income posting
    const settings = await getPosSettings(tenantId);
    let accountId = settings.default_account_id;
    if (!accountId) {
      const accRows = await sql`
        SELECT id FROM accounts 
        WHERE tenant_id = ${tenantId} 
        ORDER BY CASE WHEN LOWER(type) = 'cash' THEN 1 WHEN LOWER(name) LIKE '%cash%' THEN 2 ELSE 3 END ASC 
        LIMIT 1
      `;
      if (accRows.length > 0) accountId = accRows[0].id;
    }

    // Resolve Counter details from shift if shiftId is provided
    let counterId: number | null = null;
    let counterName: string | null = null;
    if (shiftId) {
      const shiftRows = await sql`
        SELECT counter_id, counter_name FROM pos_shifts WHERE id = ${shiftId} LIMIT 1
      `;
      if (shiftRows.length > 0) {
        counterId = shiftRows[0].counter_id ? Number(shiftRows[0].counter_id) : null;
        counterName = shiftRows[0].counter_name || null;
      }
    }

    // 5. Execute stock decrement and accounting records in an atomic transaction
    const updatedStockItems: Array<{
      inventoryId: number;
      newQuantity: number;
      reason: string;
      name?: string;
      sku?: string;
      previousQty?: number;
    }> = [];

    const canApplyDiscount = await (await import("@/app/(dashboard)/user/actions/rbac"))
      .hasGranularPermission(perm.context.role, "pos.discount", tenantId);

    // Validate positive quantities
    for (const item of payload.items) {
      if (!Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0) {
        return { success: false, error: "Item quantity must be greater than zero." };
      }
    }

    const transactionResult = await sql.begin(async (trx) => {
      // a. Decrement stock for every line item & verify prices against DB
      const stockMovements = payload.items.map(item => ({
        inventoryId: item.id,
        changeQty: -Math.abs(Number(item.quantity)),
        reason: 'sale' as const,
        referenceType: 'pos_order',
        referenceId: orderNumber,
        notes: `POS sale ${orderNumber}`,
      }));

      let verifiedSubtotal = 0;
      const verifiedItems: typeof payload.items = [];

      // Stock decrement with concurrency check
      for (let i = 0; i < stockMovements.length; i++) {
        const mov = stockMovements[i];
        const reqItem = payload.items[i];
        const itemRows = await trx`
          SELECT id, item_name, quantity, sku, selling_price, unit_price
          FROM inventory
          WHERE id::text = ${String(mov.inventoryId)} AND tenant_id::text = ${String(tenantId)}
          FOR UPDATE
        `;

        if (itemRows.length === 0) {
          throw new Error(`Inventory item #${mov.inventoryId} not found.`);
        }

        const currentItem = itemRows[0];
        const previousQty = parseFloat(currentItem.quantity || 0);
        const newQty = previousQty + mov.changeQty;

        if (newQty < 0 && !settings.allow_negative_stock) {
          throw new Error(
            `Insufficient stock for "${currentItem.item_name}" (${currentItem.sku || 'No SKU'}). In stock: ${previousQty}, requested: ${Math.abs(mov.changeQty)}`
          );
        }

        const dbPrice = Number(currentItem.selling_price ?? currentItem.unit_price ?? reqItem.price ?? 0);
        const requestedPrice = Number(reqItem.price);
        const finalPrice =
          Number.isFinite(requestedPrice) && requestedPrice >= 0 && (canApplyDiscount || Math.abs(requestedPrice - dbPrice) < 0.01)
            ? requestedPrice
            : dbPrice;
        const qty = Number(reqItem.quantity);
        verifiedSubtotal += qty * finalPrice;
        verifiedItems.push({ ...reqItem, price: finalPrice });

        await trx`
          UPDATE inventory
          SET quantity = ${newQty},
              status = ${newQty <= 0 ? 'Out of Stock' : 'Available'},
              updated_at = NOW()
          WHERE id::text = ${String(currentItem.id)} AND tenant_id::text = ${String(tenantId)}
        `;

        await trx`
          INSERT INTO stock_movements (
            tenant_id, inventory_id, change_qty, previous_qty, new_qty, reason, reference_type, reference_id, user_id, user_name, notes, created_at
          ) VALUES (
            ${tenantId}, ${currentItem.id}, ${mov.changeQty}, ${previousQty}, ${newQty}, ${mov.reason},
            ${mov.referenceType}, ${mov.referenceId}, ${userId}, ${userName}, ${mov.notes}, NOW()
          )
        `;

        updatedStockItems.push({
          inventoryId: Number(currentItem.id),
          name: currentItem.item_name,
          sku: currentItem.sku || 'No SKU',
          previousQty,
          newQuantity: newQty,
          reason: 'sale',
        });
      }

      const rawDiscount = Math.max(0, Number(payload.discountAmount || 0));
      const finalDiscount = canApplyDiscount ? Math.min(rawDiscount, verifiedSubtotal) : 0;
      const finalTax = Math.max(0, Number(payload.taxAmount || 0));
      const finalTotal = Math.max(0, Math.round((verifiedSubtotal - finalDiscount + finalTax) * 100) / 100);

      // b. Insert Invoice into existing `invoices` table
      const today = new Date().toISOString().split('T')[0];
      await trx`
        INSERT INTO invoices (
          invoice_id, client_id, project_name, date,
          subtotal, discount, total, advance, total_due,
          work_status, payment_status, currency, category, bank_account_id,
          tax_rate, legal_name, tenant_id
        ) VALUES (
          ${invoiceId}, ${clientId}, ${`POS Sale: ${orderNumber}`}, ${today},
          ${verifiedSubtotal}, ${finalDiscount}, ${finalTotal}, ${finalTotal}, 0,
          'completed', 'fully paid', 'LKR', 'POS', ${accountId || null},
          ${finalTax > 0 ? (finalTax / (verifiedSubtotal || 1)) * 100 : 0}, ${customerName}, ${tenantId}
        )
      `;

      // c. Insert Invoice Line Items into `invoice_items`
      for (const item of verifiedItems) {
        const qty = item.quantity;
        const price = item.price;
        const lineTotal = qty * price;
        await trx`
          INSERT INTO invoice_items (invoice_id, description, quantity, price, total, tenant_id)
          VALUES (${invoiceId}, ${`${item.name} (${item.sku})`}, ${qty}, ${price}, ${lineTotal}, ${tenantId})
        `;
      }

      // d. Insert Income into existing `incomes` table
      await trx`
        INSERT INTO incomes (
          date, amount, description, category, payment_method, invoice_id, client_id, account_id, tenant_id
        ) VALUES (
          ${today}, ${finalTotal}, ${`POS Sale #${orderNumber}`}, 'Sales', ${payload.paymentMethod},
          ${invoiceId}, ${clientId}, ${accountId || null}, ${tenantId}
        )
      `;

      // e. Insert into `pos_orders`
      const orderRow = await trx`
        INSERT INTO pos_orders (
          tenant_id, order_number, invoice_id, shift_id, counter_id, counter_name, user_id, user_name,
          customer_name, customer_phone, subtotal, discount_amount, tax_amount,
          total_amount, payment_method, amount_tendered, change_returned,
          status, items_json, created_at, updated_at
        ) VALUES (
          ${tenantId}, ${orderNumber}, ${invoiceId}, ${shiftId || null}, ${counterId}, ${counterName}, ${userId}, ${userName},
          ${customerName}, ${customerPhone}, ${verifiedSubtotal}, ${finalDiscount}, ${finalTax},
          ${finalTotal}, ${payload.paymentMethod}, ${payload.amountTendered}, ${Math.max(0, Number(payload.amountTendered || 0) - finalTotal)},
          'completed', ${sql.json(verifiedItems as any)}, NOW(), NOW()
        )
        RETURNING *
      `;

      return orderRow[0];
    });

    // Push updated stock to WooCommerce immediately so online store reflects real-time quantity
    try {
      const { enqueueWooStockPush } = await import("@/lib/woocommerce/push-service");
      await enqueueWooStockPush(
        tenantId,
        updatedStockItems,
        { source: 'pos', immediate: true }
      );
    } catch (pushErr) {
      console.warn("[POS Checkout WooCommerce Push Error]", pushErr);
    }

    // Instantly notify all cashiers and counters for this tenant across different physical devices
    try {
      const { notifyTenantStockUpdate } = await import("@/lib/pos/server-events");
      notifyTenantStockUpdate(tenantId, {
        source: 'pos_checkout',
        items: updatedStockItems.map((it) => ({
          id: it.inventoryId,
          newQuantity: it.newQuantity,
        })),
      });
    } catch (sseErr) {
      console.warn("[POS Checkout SSE Event Error]", sseErr);
    }

    await logSystemAction(`Completed POS sale #${orderNumber} for LKR ${payload.totalAmount} (${payload.paymentMethod})`);

    revalidatePath("/pos");
    revalidatePath("/user/stock");
    revalidatePath("/user/invoices");
    revalidatePath("/user/income");
    revalidatePath("/user/inventory");
    revalidatePath("/user/dashboard");

    return {
      success: true,
      order: transactionResult,
      orderNumber,
      invoiceId,
      updatedStockItems,
    };
  } catch (err: any) {
    console.error("checkoutPosOrderAction error:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Refund POS Order and restore inventory stock.
 */
export async function refundPosOrderAction(orderId: number, reason: string = 'Customer return') {
  const perm = await requirePosPermission('pos.refund');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error };
  }

  const tenantId = Number(perm.context.tenantId);
  const userId = Number(perm.context.userId);

  try {
    const orderRows = await sql`
      SELECT * FROM pos_orders WHERE id = ${orderId} AND tenant_id = ${tenantId} LIMIT 1
    `;
    if (orderRows.length === 0) return { success: false, error: "Order not found." };

    const order = orderRows[0];
    if (order.status === 'refunded') {
      return { success: false, error: "Order is already refunded." };
    }

    const items: CartItem[] = typeof order.items_json === 'string' ? JSON.parse(order.items_json) : (order.items_json || []);
    const restoredItems: Array<{
      inventoryId: number;
      newQuantity: number;
      reason: string;
      name?: string;
      sku?: string;
      previousQty?: number;
    }> = [];

    await sql.begin(async (trx) => {
      // 1. Restore stock
      for (const item of items) {
        const itemRows = await trx`
          SELECT id, quantity FROM inventory WHERE id::text = ${String(item.id)} AND (tenant_id::text = ${String(tenantId)} OR tenant_id IS NULL) FOR UPDATE
        `;
        if (itemRows.length > 0) {
          const curQty = parseFloat(itemRows[0].quantity || 0);
          const newQty = curQty + item.quantity;
          await trx`
            UPDATE inventory
            SET quantity = ${newQty}, status = 'Available', updated_at = NOW()
            WHERE id::text = ${String(item.id)} AND (tenant_id::text = ${String(tenantId)} OR tenant_id IS NULL)
          `;
          await trx`
            INSERT INTO stock_movements (
              tenant_id, inventory_id, change_qty, previous_qty, new_qty, reason, reference_type, reference_id, user_id, notes, created_at
            ) VALUES (
              ${tenantId}, ${item.id}, ${item.quantity}, ${curQty}, ${newQty}, 'refund',
              'pos_refund', ${order.order_number}, ${userId}, ${reason}, NOW()
            )
          `;
          restoredItems.push({
            inventoryId: Number(item.id),
            name: item.name || 'Product',
            sku: item.sku || 'No SKU',
            previousQty: curQty,
            newQuantity: newQty,
            reason: 'refund',
          });
        }
      }

      // 2. Mark order as refunded
      await trx`
        UPDATE pos_orders SET status = 'refunded', updated_at = NOW() WHERE id = ${orderId} AND tenant_id = ${tenantId}
      `;

      // 3. Update invoice payment status if present
      if (order.invoice_id) {
        await trx`
          UPDATE invoices SET payment_status = 'refunded' WHERE invoice_id = ${order.invoice_id} AND tenant_id = ${tenantId}
        `;
      }

      // 4. Remove income record from incomes so refunded POS sale is removed from income
      await trx`
        DELETE FROM incomes
        WHERE tenant_id = ${tenantId}
          AND (
            (invoice_id IS NOT NULL AND invoice_id = ${order.invoice_id || ''})
            OR description = ${`POS Sale #${order.order_number}`}
          )
      `;
    });

    // Push restored stock to WooCommerce immediately
    try {
      const { enqueueWooStockPush } = await import("@/lib/woocommerce/push-service");
      await enqueueWooStockPush(
        tenantId,
        restoredItems,
        { source: 'pos_refund', immediate: true }
      );
    } catch (pushErr) {
      console.warn("[POS Refund WooCommerce Push Error]", pushErr);
    }

    // Instantly notify all cashiers and counters for this tenant across different physical devices
    try {
      const { notifyTenantStockUpdate } = await import("@/lib/pos/server-events");
      notifyTenantStockUpdate(tenantId, {
        source: 'pos_refund',
        items: restoredItems.map((it) => ({
          id: it.inventoryId,
          newQuantity: it.newQuantity,
        })),
      });
    } catch (sseErr) {
      console.warn("[POS Refund SSE Event Error]", sseErr);
    }

    await logSystemAction(`Refunded POS order #${order.order_number}: ${reason}`);
    revalidatePath("/pos");
    revalidatePath("/user/stock");
    revalidatePath("/user/invoices");
    revalidatePath("/user/income");
    revalidatePath("/user/dashboard");
    revalidatePath("/user/accounts");
    revalidatePath("/user/reports");
    revalidatePath("/user/inventory");
    return { success: true, restoredItems };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Void POS Order and restore inventory stock.
 */
export async function voidPosOrderAction(orderId: number, reason: string = 'Voided by manager') {
  const perm = await requirePosPermission('pos.void');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error };
  }

  const tenantId = Number(perm.context.tenantId);
  const userId = Number(perm.context.userId);

  try {
    const orderRows = await sql`
      SELECT * FROM pos_orders WHERE id = ${orderId} AND tenant_id = ${tenantId} LIMIT 1
    `;
    if (orderRows.length === 0) return { success: false, error: "Order not found." };

    const order = orderRows[0];
    if (order.status === 'voided') {
      return { success: false, error: "Order is already voided." };
    }

    const items: CartItem[] = typeof order.items_json === 'string' ? JSON.parse(order.items_json) : (order.items_json || []);
    const voidRestoredItems: Array<{
      inventoryId: number;
      newQuantity: number;
      reason: string;
      name?: string;
      sku?: string;
      previousQty?: number;
    }> = [];

    await sql.begin(async (trx) => {
      // 1. Restore stock
      for (const item of items) {
        const itemRows = await trx`
          SELECT id, quantity FROM inventory WHERE id::text = ${String(item.id)} AND (tenant_id::text = ${String(tenantId)} OR tenant_id IS NULL) FOR UPDATE
        `;
        if (itemRows.length > 0) {
          const curQty = parseFloat(itemRows[0].quantity || 0);
          const newQty = curQty + item.quantity;
          await trx`
            UPDATE inventory
            SET quantity = ${newQty}, status = 'Available', updated_at = NOW()
            WHERE id::text = ${String(item.id)} AND (tenant_id::text = ${String(tenantId)} OR tenant_id IS NULL)
          `;
          await trx`
            INSERT INTO stock_movements (
              tenant_id, inventory_id, change_qty, previous_qty, new_qty, reason, reference_type, reference_id, user_id, notes, created_at
            ) VALUES (
              ${tenantId}, ${item.id}, ${item.quantity}, ${curQty}, ${newQty}, 'void',
              'pos_void', ${order.order_number}, ${userId}, ${reason}, NOW()
            )
          `;
          voidRestoredItems.push({
            inventoryId: Number(item.id),
            name: item.name || 'Product',
            sku: item.sku || 'No SKU',
            previousQty: curQty,
            newQuantity: newQty,
            reason: 'void',
          });
        }
      }

      // 2. Mark order as voided
      await trx`
        UPDATE pos_orders SET status = 'voided', updated_at = NOW() WHERE id = ${orderId} AND tenant_id = ${tenantId}
      `;

      // 3. Mark invoice as cancelled
      if (order.invoice_id) {
        await trx`
          UPDATE invoices SET payment_status = 'cancelled' WHERE invoice_id = ${order.invoice_id} AND tenant_id = ${tenantId}
        `;
      }

      // 4. Remove income record from incomes so voided POS sale is removed from income
      await trx`
        DELETE FROM incomes
        WHERE tenant_id = ${tenantId}
          AND (
            (invoice_id IS NOT NULL AND invoice_id = ${order.invoice_id || ''})
            OR description = ${`POS Sale #${order.order_number}`}
          )
      `;
    });

    // Push restored stock to WooCommerce immediately
    try {
      const { enqueueWooStockPush } = await import("@/lib/woocommerce/push-service");
      await enqueueWooStockPush(
        tenantId,
        voidRestoredItems,
        { source: 'pos_void', immediate: true }
      );
    } catch (pushErr) {
      console.warn("[POS Void WooCommerce Push Error]", pushErr);
    }

    // Instantly notify all cashiers and counters for this tenant across different physical devices
    try {
      const { notifyTenantStockUpdate } = await import("@/lib/pos/server-events");
      notifyTenantStockUpdate(tenantId, {
        source: 'pos_void',
        items: voidRestoredItems.map((it) => ({
          id: it.inventoryId,
          newQuantity: it.newQuantity,
        })),
      });
    } catch (sseErr) {
      console.warn("[POS Void SSE Event Error]", sseErr);
    }

    await logSystemAction(`Voided POS order #${order.order_number}: ${reason}`);
    revalidatePath("/pos");
    revalidatePath("/user/stock");
    revalidatePath("/user/invoices");
    revalidatePath("/user/income");
    revalidatePath("/user/dashboard");
    revalidatePath("/user/accounts");
    revalidatePath("/user/reports");
    revalidatePath("/user/inventory");
    return { success: true, restoredItems: voidRestoredItems };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Load recent POS orders list.
 */
export async function loadPosOrdersAction(options?: {
  shiftId?: number;
  limit?: number;
  page?: number;
  search?: string;
}) {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error, orders: [], total: 0 };
  }

  const tenantId = Number(perm.context.tenantId);
  const limit = options?.limit ?? 50;
  const page = options?.page ?? 1;
  const offset = (page - 1) * limit;

  try {
    const shiftFilter = options?.shiftId
      ? sql`AND shift_id = ${options.shiftId}`
      : sql``;
    const searchFilter = options?.search?.trim()
      ? sql`AND (order_number ILIKE ${`%${options.search.trim()}%`} OR customer_name ILIKE ${`%${options.search.trim()}%`})`
      : sql``;

    const orders = await sql`
      SELECT *
      FROM pos_orders
      WHERE tenant_id = ${tenantId}
        ${shiftFilter}
        ${searchFilter}
      ORDER BY created_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;

    const countRows = await sql`
      SELECT COUNT(*) as count
      FROM pos_orders
      WHERE tenant_id = ${tenantId}
        ${shiftFilter}
        ${searchFilter}
    `;

    return {
      success: true,
      orders: orders.map((o: any) => ({
        ...o,
        subtotal: parseFloat(o.subtotal || 0),
        discount_amount: parseFloat(o.discount_amount || 0),
        tax_amount: parseFloat(o.tax_amount || 0),
        total_amount: parseFloat(o.total_amount || 0),
        amount_tendered: parseFloat(o.amount_tendered || 0),
        change_returned: parseFloat(o.change_returned || 0),
        items: typeof o.items_json === 'string' ? JSON.parse(o.items_json) : (o.items_json || []),
        created_at: new Date(o.created_at).toISOString(),
      })),
      total: parseInt(countRows[0]?.count || '0'),
    };
  } catch (err: any) {
    return { success: false, error: err.message, orders: [], total: 0 };
  }
}

/**
 * Edit POS Order items (quantity adjustment, replacement, or item removal)
 * without full refund and re-entry.
 * Automatically recalculates inventory delta, updates stock_movements,
 * updates pos_orders, linked invoices, and incomes.
 */
export async function editPosOrderAction(
  orderId: number,
  updatedItems: CartItem[],
  reason: string = 'Order items modified'
) {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error };
  }

  const tenantId = Number(perm.context.tenantId);
  const userId = Number(perm.context.userId);

  if (!updatedItems || updatedItems.length === 0) {
    return { success: false, error: "Order must have at least one item. To cancel the entire order, please use Refund or Void." };
  }

  try {
    const userRow = await sql`SELECT full_name FROM users WHERE id = ${userId} LIMIT 1`;
    const userName = userRow[0]?.full_name || 'Cashier';

    const orderRows = await sql`
      SELECT * FROM pos_orders WHERE id = ${orderId} AND tenant_id = ${tenantId} LIMIT 1
    `;
    if (orderRows.length === 0) return { success: false, error: "Order not found." };

    const order = orderRows[0];
    if (order.status !== 'completed') {
      return { success: false, error: `Only completed orders can be edited. Current status is "${order.status}".` };
    }

    const { getPosSettings } = await import("@/lib/pos/stock-service");
    const settings = await getPosSettings(tenantId);

    const oldItems: CartItem[] = typeof order.items_json === 'string'
      ? JSON.parse(order.items_json)
      : (order.items_json || []);

    // Calculate item deltas
    // old item qty per inventory id
    const oldQtyMap = new Map<number, number>();
    for (const it of oldItems) {
      const id = Number(it.id);
      oldQtyMap.set(id, (oldQtyMap.get(id) || 0) + (Number(it.quantity) || 0));
    }

    // new item qty per inventory id
    const newQtyMap = new Map<number, number>();
    for (const it of updatedItems) {
      const id = Number(it.id);
      newQtyMap.set(id, (newQtyMap.get(id) || 0) + (Number(it.quantity) || 0));
    }

    // Union of all inventory IDs involved
    const allIds = new Set<number>([...oldQtyMap.keys(), ...newQtyMap.keys()]);
    const inventoryAdjustments: Array<{
      inventoryId: number;
      delta: number; // positive = stock returned to store (+qty), negative = stock taken from store (-qty)
    }> = [];

    for (const id of allIds) {
      const oldQty = oldQtyMap.get(id) || 0;
      const newQty = newQtyMap.get(id) || 0;
      const delta = oldQty - newQty; // If old was 3, new is 2 => delta = +1 (1 unit returned to stock)
      if (delta !== 0) {
        inventoryAdjustments.push({ inventoryId: id, delta });
      }
    }

    const updatedStockItems: Array<{
      inventoryId: number;
      name?: string;
      sku?: string;
      previousQty?: number;
      newQuantity: number;
      reason: string;
    }> = [];

    // Financial calculations
    const newSubtotal = updatedItems.reduce((acc, it) => acc + ((Number(it.price) || 0) * (Number(it.quantity) || 0)), 0);
    const oldSubtotal = parseFloat(order.subtotal || 0);
    const oldDiscount = parseFloat(order.discount_amount || 0);
    const oldTax = parseFloat(order.tax_amount || 0);

    // Scale discount proportionally if original had discount
    let newDiscount = 0;
    if (oldSubtotal > 0 && oldDiscount > 0) {
      const discountRatio = oldDiscount / oldSubtotal;
      newDiscount = Math.round(newSubtotal * discountRatio * 100) / 100;
    }

    let newTax = 0;
    if (oldSubtotal > 0 && oldTax > 0) {
      const taxable = Math.max(0, newSubtotal - newDiscount);
      const oldTaxable = Math.max(0, oldSubtotal - oldDiscount);
      const taxRatio = oldTax / (oldTaxable || 1);
      newTax = Math.round(taxable * taxRatio * 100) / 100;
    }

    const newTotal = Math.max(0, Math.round((newSubtotal - newDiscount + newTax) * 100) / 100);

    await sql.begin(async (trx) => {
      // 1. Apply stock adjustments with row-level locks
      for (const adj of inventoryAdjustments) {
        const itemRows = await trx`
          SELECT id, item_name, quantity, sku
          FROM inventory
          WHERE id::text = ${String(adj.inventoryId)} AND (tenant_id::text = ${String(tenantId)} OR tenant_id IS NULL)
          FOR UPDATE
        `;

        if (itemRows.length > 0) {
          const currentItem = itemRows[0];
          const previousQty = parseFloat(currentItem.quantity || 0);
          const newQty = previousQty + adj.delta;

          if (newQty < 0 && !settings.allow_negative_stock && adj.delta < 0) {
            throw new Error(
              `Insufficient stock for "${currentItem.item_name}" (${currentItem.sku || 'No SKU'}). In stock: ${previousQty}, requested additional: ${Math.abs(adj.delta)}`
            );
          }

          await trx`
            UPDATE inventory
            SET quantity = ${newQty},
                status = ${newQty <= 0 ? 'Out of Stock' : 'Available'},
                updated_at = NOW()
            WHERE id::text = ${String(currentItem.id)} AND (tenant_id::text = ${String(tenantId)} OR tenant_id IS NULL)
          `;

          await trx`
            INSERT INTO stock_movements (
              tenant_id, inventory_id, change_qty, previous_qty, new_qty, reason, reference_type, reference_id, user_id, user_name, notes, created_at
            ) VALUES (
              ${tenantId}, ${currentItem.id}, ${adj.delta}, ${previousQty}, ${newQty},
              ${adj.delta > 0 ? 'edit_return' : 'edit_exchange'},
              'pos_order', ${order.order_number}, ${userId}, ${userName},
              ${`Order #${order.order_number} modified: ${reason}`}, NOW()
            )
          `;

          updatedStockItems.push({
            inventoryId: Number(currentItem.id),
            name: currentItem.item_name,
            sku: currentItem.sku || 'No SKU',
            previousQty,
            newQuantity: newQty,
            reason: 'pos_edit',
          });
        }
      }

      // 2. Update pos_orders
      await trx`
        UPDATE pos_orders SET
          items_json = ${sql.json(updatedItems as any)},
          subtotal = ${newSubtotal},
          discount_amount = ${newDiscount},
          tax_amount = ${newTax},
          total_amount = ${newTotal},
          updated_at = NOW()
        WHERE id = ${orderId} AND tenant_id = ${tenantId}
      `;

      // 3. Update invoices and invoice_items if invoice_id is present
      if (order.invoice_id) {
        await trx`
          UPDATE invoices SET
            subtotal = ${newSubtotal},
            discount = ${newDiscount},
            total = ${newTotal},
            advance = ${newTotal}
          WHERE invoice_id = ${order.invoice_id} AND tenant_id = ${tenantId}
        `;

        await trx`
          DELETE FROM invoice_items WHERE invoice_id = ${order.invoice_id} AND tenant_id = ${tenantId}
        `;

        for (const item of updatedItems) {
          const qty = Number(item.quantity) || 1;
          const price = Number(item.price) || 0;
          const lineTotal = qty * price;
          await trx`
            INSERT INTO invoice_items (invoice_id, description, quantity, price, total, tenant_id)
            VALUES (${order.invoice_id}, ${`${item.name} (${item.sku || 'No SKU'})`}, ${qty}, ${price}, ${lineTotal}, ${tenantId})
          `;
        }
      }

      // 4. Update incomes amount
      await trx`
        UPDATE incomes SET
          amount = ${newTotal}
        WHERE tenant_id = ${tenantId}
          AND (
            (invoice_id IS NOT NULL AND invoice_id = ${order.invoice_id || ''})
            OR description = ${`POS Sale #${order.order_number}`}
          )
      `;
    });

    // 5. Push updated stock to WooCommerce
    if (updatedStockItems.length > 0) {
      try {
        const { enqueueWooStockPush } = await import("@/lib/woocommerce/push-service");
        await enqueueWooStockPush(
          tenantId,
          updatedStockItems,
          { source: 'pos_edit', immediate: true }
        );
      } catch (pushErr) {
        console.warn("[POS Edit Order WooCommerce Push Error]", pushErr);
      }
    }

    // Instantly notify all cashiers and counters for this tenant across different physical devices
    try {
      const { notifyTenantStockUpdate } = await import("@/lib/pos/server-events");
      notifyTenantStockUpdate(tenantId, {
        source: 'pos_edit',
        items: updatedStockItems.map((it) => ({
          id: it.inventoryId,
          newQuantity: it.newQuantity,
        })),
      });
    } catch (sseErr) {
      console.warn("[POS Edit Order SSE Event Error]", sseErr);
    }

    await logSystemAction(
      `Edited POS order #${order.order_number}: updated from LKR ${order.total_amount} to LKR ${newTotal} (${reason})`
    );

    revalidatePath("/pos");
    revalidatePath("/user/stock");
    revalidatePath("/user/invoices");
    revalidatePath("/user/income");
    revalidatePath("/user/dashboard");
    revalidatePath("/user/accounts");
    revalidatePath("/user/reports");
    revalidatePath("/user/inventory");

    return {
      success: true,
      updatedStockItems,
      newTotal,
      diff: newTotal - parseFloat(order.total_amount || 0)
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
