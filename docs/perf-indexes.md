# Proposed Additive Database Performance Indexes

Review these indexes carefully and apply them manually outside a transaction (one `CONCURRENTLY` statement at a time in `psql` or the Supabase SQL Editor). Verify existing index names first via `\d+ <table>`.

```sql
-- Core tenant + date ordering indexes (dashboard, invoices, reports, income, expenses)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoices_tenant_date_created
  ON invoices (tenant_id, date DESC, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoices_tenant_client_id
  ON invoices (tenant_id, client_id)
  WHERE client_id IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoices_tenant_lower_email
  ON invoices (tenant_id, LOWER(user_email))
  WHERE user_email IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoices_tenant_status
  ON invoices (tenant_id, payment_status);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_incomes_tenant_date_created
  ON incomes (tenant_id, date DESC, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_incomes_tenant_invoice_id
  ON incomes (tenant_id, invoice_id)
  WHERE invoice_id IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_incomes_tenant_client_id
  ON incomes (tenant_id, client_id)
  WHERE client_id IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_expenses_tenant_date_created
  ON expenses (tenant_id, date DESC, created_at DESC);

-- Clients, quotations, inventory
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_clients_tenant_id_desc
  ON clients (tenant_id, id DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_clients_tenant_lower_email
  ON clients (tenant_id, LOWER(email))
  WHERE email IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_quotations_tenant_date_created
  ON quotations (tenant_id, date DESC, created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_inventory_tenant_asset_name
  ON inventory (tenant_id, is_asset, item_name);
```
