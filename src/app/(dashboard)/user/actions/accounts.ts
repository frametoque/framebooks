"use server";
import { checkLimit, incrementLifetimeUsage } from "@/lib/plans";
import { requirePermission } from "./rbac";

import sql from "@/lib/db";
import { logSystemAction } from "@/lib/logger";
import { getTenantId } from "./actions";
import { encryptField, decryptField, blindIndex } from "@/lib/security/crypto";

async function ensureBankCategoryColumns() {
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS owner_name TEXT`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS owner_name_enc TEXT`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS bank_category TEXT`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS fd_frequency TEXT`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS fd_renewal_month INTEGER`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS fd_renewal_year INTEGER`.catch(() => {});
  await sql`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS linked_partner_id INTEGER`.catch(() => {});
}

function normalizeBankCategory(cat?: string | null): 'savings' | 'current' | 'fixed' | 'money_market' {
  const c = String(cat || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (c === "current") return "current";
  if (c === "fixed" || c === "fd" || c === "fixed_deposit") return "fixed";
  if (c === "money_market") return "money_market";
  return "savings";
}

function normalizeFdFrequency(freq?: string | null): 'monthly' | 'yearly' {
  return String(freq || "").trim().toLowerCase() === "yearly" ? "yearly" : "monthly";
}

// Fetch all accounts and calculate running balances
export async function getAccounts(startDate?: string, endDate?: string) {
  const start = startDate || '1970-01-01';
  const end = endDate || '2099-12-31';

  const tenantId = await getTenantId();

  // Ensure owner_name and bank category / FD columns exist
  await ensureBankCategoryColumns();

  const rows = await sql`
    SELECT id, name, owner_name, owner_name_enc, type, bank_name, account_number, account_number_enc, branch, branch_enc, initial_balance, created_at, is_default, is_hidden,
           bank_category, fd_frequency, fd_renewal_month, fd_renewal_year, linked_partner_id
    FROM accounts
    WHERE is_hidden IS NOT TRUE AND tenant_id = ${tenantId}
    ORDER BY created_at ASC
  `;

  const accounts = rows.map((r: any) => {
    let resolvedAccountNumber = r.account_number || "";
    let resolvedBranch = r.branch || "";
    let resolvedOwnerName = r.owner_name || "";

    if (r.owner_name_enc) {
      try {
        resolvedOwnerName = decryptField(r.owner_name_enc, {
          tenantId: tenantId || 1,
          table: "accounts",
          column: "owner_name",
          recordId: r.id,
        });
      } catch (e) {
        console.error(`[Crypto] Failed to decrypt owner_name for account ${r.id}:`, e);
      }
    }

    if (r.account_number_enc) {
      try {
        resolvedAccountNumber = decryptField(r.account_number_enc, {
          tenantId: tenantId || 1,
          table: "accounts",
          column: "account_number",
          recordId: r.id,
        });
      } catch (e) {
        console.error(`[Crypto] Failed to decrypt account_number for account ${r.id}:`, e);
      }
    }

    if (r.branch_enc) {
      try {
        resolvedBranch = decryptField(r.branch_enc, {
          tenantId: tenantId || 1,
          table: "accounts",
          column: "branch",
          recordId: r.id,
        });
      } catch (e) {
        console.error(`[Crypto] Failed to decrypt branch for account ${r.id}:`, e);
      }
    }

    return {
      id: r.id,
      name: r.name,
      ownerName: resolvedOwnerName,
      type: r.type,
      bankName: r.bank_name || "",
      accountNumber: resolvedAccountNumber,
      branch: resolvedBranch,
      initialBalance: parseFloat(r.initial_balance || "0"),
      createdAt: r.created_at,
      bankCategory: r.bank_category ? normalizeBankCategory(r.bank_category) : "savings",
      fdFrequency: r.fd_frequency ? normalizeFdFrequency(r.fd_frequency) : "monthly",
      fdRenewalMonth: r.fd_renewal_month != null ? Number(r.fd_renewal_month) : null,
      fdRenewalYear: r.fd_renewal_year != null ? Number(r.fd_renewal_year) : null,
      linkedPartnerId: r.linked_partner_id != null ? Number(r.linked_partner_id) : null,
      
      isDefault: r.is_default === true,
      currentBalance: parseFloat(r.initial_balance || "0"),
      periodInflow: 0,
      periodOutflow: 0,
    };
  });

  if (accounts.length === 0) return accounts;

  const [
    incomesAll,
    expensesAll,
    transfersOutAll,
    transfersInAll,
    incomesPeriod,
    expensesPeriod,
    transfersOutPeriod,
    transfersInPeriod
  ] = await Promise.all([
    sql`SELECT account_id, SUM(amount) as total FROM incomes WHERE account_id IS NOT NULL AND tenant_id = ${tenantId} GROUP BY account_id`,
    sql`SELECT account_id, SUM(amount) as total FROM expenses WHERE account_id IS NOT NULL AND tenant_id = ${tenantId} GROUP BY account_id`,
    sql`SELECT source_account_id as account_id, SUM(amount) as total FROM transfers WHERE source_account_id IS NOT NULL AND tenant_id = ${tenantId} GROUP BY source_account_id`,
    sql`SELECT destination_account_id as account_id, SUM(amount) as total FROM transfers WHERE destination_account_id IS NOT NULL AND tenant_id = ${tenantId} GROUP BY destination_account_id`,
    sql`SELECT account_id, SUM(amount) as total FROM incomes WHERE account_id IS NOT NULL AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId} GROUP BY account_id`,
    sql`SELECT account_id, SUM(amount) as total FROM expenses WHERE account_id IS NOT NULL AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId} GROUP BY account_id`,
    sql`SELECT source_account_id as account_id, SUM(amount) as total FROM transfers WHERE source_account_id IS NOT NULL AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId} GROUP BY source_account_id`,
    sql`SELECT destination_account_id as account_id, SUM(amount) as total FROM transfers WHERE destination_account_id IS NOT NULL AND date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId} GROUP BY destination_account_id`
  ]);

  const toDict = (arr: any[]) => arr.reduce((acc, row) => ({ ...acc, [row.account_id]: parseFloat(row.total || "0") }), {});
  
  const incAllMap = toDict(incomesAll);
  const expAllMap = toDict(expensesAll);
  const trOutAllMap = toDict(transfersOutAll);
  const trInAllMap = toDict(transfersInAll);

  const incPerMap = toDict(incomesPeriod);
  const expPerMap = toDict(expensesPeriod);
  const trOutPerMap = toDict(transfersOutPeriod);
  const trInPerMap = toDict(transfersInPeriod);

  for (const acc of accounts) {
    const id = acc.id;
    const t = String(acc.type || '').toLowerCase();
    const isPartnerAcc = t.includes('partner');
    const isDebt = !isPartnerAcc && (t.includes('debt') || t.includes('loan'));
    const isDebtTaken = isDebt && (
      t.includes('taken') ||
      t.includes('borrow') ||
      t.includes('payable')
    );

    if (isDebtTaken) {
      // Debt Taken (Liability / Borrowed from others):
      // Initial balance is what you owe.
      // Transfers OUT of this debt account into Bank = borrowing funds (increases debt owed).
      // Transfers INTO this debt account from Bank = repayments made (decreases debt owed).
      acc.currentBalance += (trOutAllMap[id] || 0) + (expAllMap[id] || 0);
      acc.currentBalance -= (trInAllMap[id] || 0) + (incAllMap[id] || 0);
      acc.periodInflow = (trOutPerMap[id] || 0) + (expPerMap[id] || 0);
      acc.periodOutflow = (trInPerMap[id] || 0) + (incPerMap[id] || 0);
    } else {
      // Normal accounts (Bank, Cash, and Debt Given / Receivable):
      acc.currentBalance += (incAllMap[id] || 0) + (trInAllMap[id] || 0);
      acc.currentBalance -= (expAllMap[id] || 0) + (trOutAllMap[id] || 0);
      acc.periodInflow = (incPerMap[id] || 0) + (trInPerMap[id] || 0);
      acc.periodOutflow = (expPerMap[id] || 0) + (trOutPerMap[id] || 0);
    }
  }

  return accounts;
}

export async function createAccount(data: { name: string; ownerName?: string; type: string; bankName?: string; accountNumber?: string; branch?: string; initialBalance: number; bankCategory?: string; fdFrequency?: string; fdRenewalMonth?: number | null; fdRenewalYear?: number | null; linkedPartnerId?: number | null; }) {
  const { error: rbacError } = await requirePermission('accounts', 'update');
  if (rbacError) throw new Error(rbacError);

  const typeLower = String(data.type || '').toLowerCase();
  const isBankType = typeLower === 'bank' || typeLower === 'bank account';
  const isPartnerDebtType = typeLower.includes('partner') && (typeLower.includes('debt') || typeLower.includes('loan'));
  const isDebtType = !typeLower.includes('partner') && (typeLower.includes('debt') || typeLower.includes('loan'));
  if (isDebtType) {
    const { getTenantPlan } = await import("./plan");
    const plan = await getTenantPlan();
    if (plan !== 'Pro Plus') {
      return { error: 'PRO_PLUS_REQUIRED: Debt accounts are exclusively available on the Pro Plus plan. Please upgrade to Pro Plus to manage debt accounts.' };
    }
  }

  const limitCheck = await checkLimit('accounts');
  if (!limitCheck.allowed) return { error: limitCheck.error };

  const tenantId = await getTenantId();

  // Ensure owner_name and bank category / FD columns exist
  await ensureBankCategoryColumns();

  let linkedPartnerId: number | null = null;
  if (isPartnerDebtType) {
    const candidateId = Number(data.linkedPartnerId);
    if (!Number.isFinite(candidateId) || candidateId <= 0) {
      return { error: 'Partner Debt accounts must be linked to a Partner Account.' };
    }
    const partnerRows = await sql`
      SELECT id FROM accounts
      WHERE id = ${candidateId}
        AND tenant_id = ${tenantId}
        AND is_hidden IS NOT TRUE
        AND LOWER(type) LIKE '%partner%'
        AND LOWER(type) NOT LIKE '%debt%'
      LIMIT 1
    `;
    if (partnerRows.length === 0) {
      return { error: 'Selected Partner Account was not found.' };
    }
    linkedPartnerId = candidateId;
  }

  const bankCategory = isBankType ? normalizeBankCategory(data.bankCategory) : null;
  const isFixed = bankCategory === 'fixed';
  const fdFrequency = isFixed ? normalizeFdFrequency(data.fdFrequency) : null;
  const fdRenewalMonth = isFixed && data.fdRenewalMonth != null && data.fdRenewalMonth >= 1 && data.fdRenewalMonth <= 12 ? Math.floor(Number(data.fdRenewalMonth)) : null;
  const fdRenewalYear = isFixed && data.fdRenewalYear != null && data.fdRenewalYear >= 2000 && data.fdRenewalYear <= 2100 ? Math.floor(Number(data.fdRenewalYear)) : null;

  // 1. Insert account record
  const inserted = await sql`
    INSERT INTO accounts (name, owner_name, type, bank_name, account_number, branch, initial_balance, bank_category, fd_frequency, fd_renewal_month, fd_renewal_year, linked_partner_id, tenant_id)
    VALUES (${data.name}, ${data.ownerName || null}, ${data.type}, ${data.bankName || null}, ${data.accountNumber || null}, ${data.branch || null}, ${data.initialBalance || 0}, ${bankCategory}, ${fdFrequency}, ${fdRenewalMonth}, ${fdRenewalYear}, ${linkedPartnerId}, ${tenantId})
    RETURNING id
  `;
  const newId = inserted[0]?.id;

  // 2. Encrypt sensitive fields with AES-256-GCM + blind index
  if (newId && (data.accountNumber || data.branch || data.ownerName)) {
    const encAcc = data.accountNumber ? encryptField(data.accountNumber, { tenantId, table: "accounts", column: "account_number", recordId: newId }) : null;
    const bidxAcc = data.accountNumber ? blindIndex(data.accountNumber, tenantId) : null;
    const encBranch = data.branch ? encryptField(data.branch, { tenantId, table: "accounts", column: "branch", recordId: newId }) : null;
    const encOwner = data.ownerName ? encryptField(data.ownerName, { tenantId, table: "accounts", column: "owner_name", recordId: newId }) : null;

    await sql`
      UPDATE accounts 
      SET account_number_enc = ${encAcc},
          account_number_bidx = ${bidxAcc},
          branch_enc = ${encBranch},
          owner_name_enc = ${encOwner}
      WHERE id = ${newId} AND tenant_id = ${tenantId}
    `;
  }

  await incrementLifetimeUsage(Number(tenantId), 'accounts');
  await logSystemAction(`Created account "${data.name}"`);
}

export async function updateAccount(id: number, data: { name: string; ownerName?: string; type: string; bankName?: string; accountNumber?: string; branch?: string; initialBalance?: number; bankCategory?: string; fdFrequency?: string; fdRenewalMonth?: number | null; fdRenewalYear?: number | null; linkedPartnerId?: number | null; }) {
  const { error: rbacError } = await requirePermission('accounts', 'update');
  if (rbacError) throw new Error(rbacError);

  const typeLower = String(data.type || '').toLowerCase();
  const isBankType = typeLower === 'bank' || typeLower === 'bank account';
  const isPartnerDebtType = typeLower.includes('partner') && (typeLower.includes('debt') || typeLower.includes('loan'));
  const isDebtType = !typeLower.includes('partner') && (typeLower.includes('debt') || typeLower.includes('loan'));
  if (isDebtType) {
    const { getTenantPlan } = await import("./plan");
    const plan = await getTenantPlan();
    if (plan !== 'Pro Plus') {
      return { error: 'PRO_PLUS_REQUIRED: Debt accounts are exclusively available on the Pro Plus plan. Please upgrade to Pro Plus to manage debt accounts.' };
    }
  }

  const tenantId = await getTenantId();

  // Ensure owner_name and bank category / FD columns exist
  await ensureBankCategoryColumns();

  let linkedPartnerId: number | null = null;
  if (isPartnerDebtType) {
    const candidateId = Number(data.linkedPartnerId);
    if (!Number.isFinite(candidateId) || candidateId <= 0 || candidateId === id) {
      return { error: 'Partner Debt accounts must be linked to a Partner Account.' };
    }
    const partnerRows = await sql`
      SELECT id FROM accounts
      WHERE id = ${candidateId}
        AND tenant_id = ${tenantId}
        AND is_hidden IS NOT TRUE
        AND LOWER(type) LIKE '%partner%'
        AND LOWER(type) NOT LIKE '%debt%'
      LIMIT 1
    `;
    if (partnerRows.length === 0) {
      return { error: 'Selected Partner Account was not found.' };
    }
    linkedPartnerId = candidateId;
  }

  const bankCategory = isBankType ? normalizeBankCategory(data.bankCategory) : null;
  const isFixed = bankCategory === 'fixed';
  const fdFrequency = isFixed ? normalizeFdFrequency(data.fdFrequency) : null;
  const fdRenewalMonth = isFixed && data.fdRenewalMonth != null && data.fdRenewalMonth >= 1 && data.fdRenewalMonth <= 12 ? Math.floor(Number(data.fdRenewalMonth)) : null;
  const fdRenewalYear = isFixed && data.fdRenewalYear != null && data.fdRenewalYear >= 2000 && data.fdRenewalYear <= 2100 ? Math.floor(Number(data.fdRenewalYear)) : null;

  const encAcc = data.accountNumber ? encryptField(data.accountNumber, { tenantId, table: "accounts", column: "account_number", recordId: id }) : null;
  const bidxAcc = data.accountNumber ? blindIndex(data.accountNumber, tenantId) : null;
  const encBranch = data.branch ? encryptField(data.branch, { tenantId, table: "accounts", column: "branch", recordId: id }) : null;
  const encOwner = data.ownerName ? encryptField(data.ownerName, { tenantId, table: "accounts", column: "owner_name", recordId: id }) : null;

  await sql`
    UPDATE accounts 
    SET name = ${data.name},
        owner_name = ${data.ownerName || null},
        owner_name_enc = ${encOwner},
        type = ${data.type},
        bank_name = ${data.bankName || null},
        account_number = ${data.accountNumber || null},
        account_number_enc = ${encAcc},
        account_number_bidx = ${bidxAcc},
        branch = ${data.branch || null},
        branch_enc = ${encBranch},
        initial_balance = ${data.initialBalance != null ? data.initialBalance : 0},
        bank_category = ${bankCategory},
        fd_frequency = ${fdFrequency},
        fd_renewal_month = ${fdRenewalMonth},
        fd_renewal_year = ${fdRenewalYear},
        linked_partner_id = ${linkedPartnerId},
        updated_at = NOW()
    WHERE id = ${id} AND tenant_id = ${tenantId}
  `;
  await logSystemAction(`Updated account "${data.name}"`);
}

export async function deleteAccount(id: number) {
  const { error: rbacError } = await requirePermission('accounts', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  await sql`UPDATE accounts SET is_hidden = TRUE WHERE id = ${id} AND tenant_id = ${tenantId}`;
  await logSystemAction(`Deleted account`);
}

export async function transferCash(data: { date: string; sourceAccountId: number; destinationAccountId: number; amount: number; description: string }) {
  const { error: rbacError } = await requirePermission('accounts', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  if (data.sourceAccountId === data.destinationAccountId) {
    throw new Error("Source and destination accounts must be different");
  }
  if (!data.amount || data.amount <= 0) {
    throw new Error("Transfer amount must be positive");
  }

  // Verify both accounts belong to this tenant
  const accounts = await sql`
    SELECT id FROM accounts 
    WHERE id IN (${data.sourceAccountId}, ${data.destinationAccountId}) AND tenant_id = ${tenantId}
  `;
  if (accounts.length !== 2) {
    throw new Error("One or both accounts do not exist or access is denied");
  }

  await sql`
    INSERT INTO transfers (date, source_account_id, destination_account_id, amount, description, tenant_id)
    VALUES (${data.date}, ${data.sourceAccountId}, ${data.destinationAccountId}, ${data.amount}, ${data.description}, ${tenantId})
  `;
  await logSystemAction(`Transferred LKR ${data.amount} between accounts`);
}

export async function getTransfers() {
  const tenantId = await getTenantId();
  const rows = await sql`
    SELECT t.id, t.date, t.amount, t.description, 
           t.source_account_id, t.destination_account_id,
           sa.name as source_account_name,
           da.name as destination_account_name
    FROM transfers t
    LEFT JOIN accounts sa ON t.source_account_id = sa.id AND sa.tenant_id = ${tenantId}
    LEFT JOIN accounts da ON t.destination_account_id = da.id AND da.tenant_id = ${tenantId}
    WHERE t.tenant_id = ${tenantId}
    ORDER BY t.date DESC, t.id DESC
  `;
  
  return rows.map((r: any) => ({
    id: r.id,
    date: new Date(r.date).toISOString().split('T')[0],
    amount: parseFloat(r.amount || "0"),
    description: r.description || "",
    sourceAccountId: r.source_account_id,
    destinationAccountId: r.destination_account_id,
    sourceAccountName: r.source_account_name || "Unknown",
    destinationAccountName: r.destination_account_name || "Unknown"
  }));
}

export async function updateTransfer(id: number, data: { date: string; sourceAccountId: number; destinationAccountId: number; amount: number; description: string }) {
  const { error: rbacError } = await requirePermission('accounts', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  await sql`
    UPDATE transfers
    SET date = ${data.date}, source_account_id = ${data.sourceAccountId}, destination_account_id = ${data.destinationAccountId}, amount = ${data.amount}, description = ${data.description}
    WHERE id = ${id} AND tenant_id = ${tenantId}
  `;
  await logSystemAction(`Updated cash transfer of LKR ${data.amount}`);
}

export async function deleteTransfer(id: number) {
  const { error: rbacError } = await requirePermission('accounts', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  await sql`DELETE FROM transfers WHERE id = ${id} AND tenant_id = ${tenantId}`;
  await logSystemAction(`Undid a cash transfer`);
}

export async function getLedger(accountId: number | null, startDate?: string, endDate?: string) {
  const start = startDate || '1970-01-01';
  const end = endDate || '2099-12-31';
  const tenantId = await getTenantId();

  let transactions;
  if (accountId) {
    transactions = await sql`
      WITH unified AS (
        SELECT i.date, 
               CASE WHEN c.full_name IS NOT NULL THEN COALESCE(i.description, 'Income') || ' - ' || c.full_name ELSE COALESCE(i.description, 'Income') END as description, 
               'Income' as ref_type, i.id as ref_id, i.account_id, NULL::integer as related_account_id, i.amount as debit, 0 as credit, i.created_at
        FROM incomes i
        LEFT JOIN clients c ON i.client_id = c.id AND c.tenant_id = ${tenantId}
        WHERE i.date >= ${start}::timestamp AND i.date <= (${end} || ' 23:59:59.999')::timestamp AND i.tenant_id = ${tenantId}
        UNION ALL
        SELECT date, description, 'Expense' as ref_type, id as ref_id, account_id, NULL::integer as related_account_id, 0 as debit, amount as credit, created_at
        FROM expenses WHERE date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId}
        UNION ALL
        SELECT date, description, 'Transfer Out' as ref_type, id as ref_id, source_account_id as account_id, destination_account_id as related_account_id, 0 as debit, amount as credit, created_at
        FROM transfers WHERE date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId}
        UNION ALL
        SELECT date, description, 'Transfer In' as ref_type, id as ref_id, destination_account_id as account_id, source_account_id as related_account_id, amount as debit, 0 as credit, created_at
        FROM transfers WHERE date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId}
      )
      SELECT * FROM unified WHERE account_id = ${accountId} ORDER BY date ASC, created_at ASC, ref_type ASC
    `;
  } else {
    transactions = await sql`
      WITH unified AS (
        SELECT i.date, 
               CASE WHEN c.full_name IS NOT NULL THEN COALESCE(i.description, 'Income') || ' - ' || c.full_name ELSE COALESCE(i.description, 'Income') END as description, 
               'Income' as ref_type, i.id as ref_id, i.account_id, NULL::integer as related_account_id, i.amount as debit, 0 as credit, i.created_at
        FROM incomes i
        LEFT JOIN clients c ON i.client_id = c.id AND c.tenant_id = ${tenantId}
        WHERE i.date >= ${start}::timestamp AND i.date <= (${end} || ' 23:59:59.999')::timestamp AND i.tenant_id = ${tenantId}
        UNION ALL
        SELECT date, description, 'Expense' as ref_type, id as ref_id, account_id, NULL::integer as related_account_id, 0 as debit, amount as credit, created_at
        FROM expenses WHERE date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId}
        UNION ALL
        SELECT date, description, 'Transfer' as ref_type, id as ref_id, source_account_id as account_id, destination_account_id as related_account_id, amount as debit, amount as credit, created_at
        FROM transfers WHERE date >= ${start}::timestamp AND date <= (${end} || ' 23:59:59.999')::timestamp AND tenant_id = ${tenantId}
      )
      SELECT * FROM unified ORDER BY date ASC, created_at ASC, ref_type ASC
    `;
  }

  return transactions.map((t: any) => ({
    date: new Date(t.date).toISOString().split('T')[0],
    description: t.description || "",
    referenceType: t.ref_type,
    referenceId: t.ref_id,
    accountId: t.account_id,
    relatedAccountId: t.related_account_id,
    debit: parseFloat(t.debit || "0"),
    credit: parseFloat(t.credit || "0"),
  }));
}

export async function setDefaultAccount(id: number) {
  const { error: rbacError } = await requirePermission('accounts', 'update');
  if (rbacError) throw new Error(rbacError);

  const tenantId = await getTenantId();
  await sql`UPDATE accounts SET is_default = FALSE WHERE tenant_id = ${tenantId}`;
  await sql`UPDATE accounts SET is_default = TRUE WHERE id = ${id} AND tenant_id = ${tenantId}`;
  await logSystemAction(`Set account ID ${id} as default`);
}
