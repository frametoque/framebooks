import sql from "@/lib/db";
import { encryptField, decryptField, blindIndex } from "@/lib/security/crypto";

export interface BackfillSummary {
  clientsUpdated: number;
  clientsVerified: number;
  accountsUpdated: number;
  accountsVerified: number;
  tenantsUpdated: number;
  tenantsVerified: number;
  posOrdersUpdated: number;
  posOrdersVerified: number;
  invoicesUpdated: number;
  invoicesVerified: number;
}

/**
 * Idempotently encrypts any remaining plaintext rows where `<col>_enc IS NULL`,
 * and verifies round-trip decryption parity against existing plaintext values.
 * Must be executed with the production APP_MASTER_KEY configured so all records
 * share a consistent tenant DEK root.
 */
export async function runPhase3EncryptionBackfill(options: { verifyOnly?: boolean } = {}): Promise<BackfillSummary> {
  const verifyOnly = Boolean(options.verifyOnly);
  const summary: BackfillSummary = {
    clientsUpdated: 0,
    clientsVerified: 0,
    accountsUpdated: 0,
    accountsVerified: 0,
    tenantsUpdated: 0,
    tenantsVerified: 0,
    posOrdersUpdated: 0,
    posOrdersVerified: 0,
    invoicesUpdated: 0,
    invoicesVerified: 0,
  };

  // 1. clients
  const clientRows = await sql`
    SELECT id, tenant_id, phone, phone_enc, email, email_enc, address, address_enc, billing_address, billing_address_enc, tax_id, tax_id_enc, legal_name, legal_name_enc
    FROM clients
  `;
  for (const r of clientRows) {
    const tid = r.tenant_id || 0;
    if (!tid) continue;
    let updated = false;
    const phoneEnc = r.phone_enc || (r.phone ? encryptField(r.phone, { tenantId: tid, table: "clients", column: "phone", recordId: r.id }) : null);
    const phoneBidx = r.phone ? blindIndex(r.phone, tid) : null;
    const emailEnc = r.email_enc || (r.email ? encryptField(r.email, { tenantId: tid, table: "clients", column: "email", recordId: r.id }) : null);
    const emailBidx = r.email ? blindIndex(String(r.email).trim().toLowerCase(), tid) : null;
    const addrEnc = r.address_enc || (r.address ? encryptField(r.address, { tenantId: tid, table: "clients", column: "address", recordId: r.id }) : null);
    const baddrEnc = r.billing_address_enc || (r.billing_address ? encryptField(r.billing_address, { tenantId: tid, table: "clients", column: "billing_address", recordId: r.id }) : null);
    const taxEnc = r.tax_id_enc || (r.tax_id ? encryptField(r.tax_id, { tenantId: tid, table: "clients", column: "tax_id", recordId: r.id }) : null);
    const taxBidx = r.tax_id ? blindIndex(r.tax_id, tid) : null;
    const legalEnc = r.legal_name_enc || (r.legal_name ? encryptField(r.legal_name, { tenantId: tid, table: "clients", column: "legal_name", recordId: r.id }) : null);

    if (!verifyOnly && ((r.phone && !r.phone_enc) || (r.email && !r.email_enc) || (r.address && !r.address_enc) || (r.billing_address && !r.billing_address_enc) || (r.tax_id && !r.tax_id_enc) || (r.legal_name && !r.legal_name_enc))) {
      await sql`
        UPDATE clients SET
          phone_enc = COALESCE(phone_enc, ${phoneEnc}),
          phone_bidx = COALESCE(phone_bidx, ${phoneBidx}),
          email_enc = COALESCE(email_enc, ${emailEnc}),
          email_bidx = COALESCE(email_bidx, ${emailBidx}),
          address_enc = COALESCE(address_enc, ${addrEnc}),
          billing_address_enc = COALESCE(billing_address_enc, ${baddrEnc}),
          tax_id_enc = COALESCE(tax_id_enc, ${taxEnc}),
          tax_id_bidx = COALESCE(tax_id_bidx, ${taxBidx}),
          legal_name_enc = COALESCE(legal_name_enc, ${legalEnc})
        WHERE id = ${r.id} AND tenant_id = ${tid}
      `;
      updated = true;
      summary.clientsUpdated++;
    }
    if (phoneEnc && r.phone) {
      if (decryptField(phoneEnc, { tenantId: tid, table: "clients", column: "phone", recordId: r.id }) === String(r.phone).trim()) {
        summary.clientsVerified++;
      } else if (updated) {
        throw new Error(`Parity check failed for client ${r.id}`);
      }
    }
  }

  // 2. accounts
  const acctRows = await sql`
    SELECT id, tenant_id, account_number, account_number_enc, branch, branch_enc, owner_name, owner_name_enc
    FROM accounts
  `;
  for (const r of acctRows) {
    const tid = r.tenant_id || 0;
    if (!tid) continue;
    const numEnc = r.account_number_enc || (r.account_number ? encryptField(r.account_number, { tenantId: tid, table: "accounts", column: "account_number", recordId: r.id }) : null);
    const numBidx = r.account_number ? blindIndex(r.account_number, tid) : null;
    const branchEnc = r.branch_enc || (r.branch ? encryptField(r.branch, { tenantId: tid, table: "accounts", column: "branch", recordId: r.id }) : null);
    const ownerEnc = r.owner_name_enc || (r.owner_name ? encryptField(r.owner_name, { tenantId: tid, table: "accounts", column: "owner_name", recordId: r.id }) : null);

    if (!verifyOnly && ((r.account_number && !r.account_number_enc) || (r.branch && !r.branch_enc) || (r.owner_name && !r.owner_name_enc))) {
      await sql`
        UPDATE accounts SET
          account_number_enc = COALESCE(account_number_enc, ${numEnc}),
          account_number_bidx = COALESCE(account_number_bidx, ${numBidx}),
          branch_enc = COALESCE(branch_enc, ${branchEnc}),
          owner_name_enc = COALESCE(owner_name_enc, ${ownerEnc})
        WHERE id = ${r.id} AND tenant_id = ${tid}
      `;
      summary.accountsUpdated++;
    }
    if (numEnc && r.account_number) {
      if (decryptField(numEnc, { tenantId: tid, table: "accounts", column: "account_number", recordId: r.id }) === String(r.account_number).trim()) {
        summary.accountsVerified++;
      }
    }
  }

  // 3. tenants
  const tenantRows = await sql`
    SELECT id, phone, phone_enc, email, email_enc, owner_email, owner_email_enc, address, address_enc,
           billing_email, billing_email_enc, billing_name, billing_name_enc, billing_address, billing_address_enc,
           billing_city, billing_city_enc, billing_postal_code, billing_postal_code_enc
    FROM tenants
  `;
  for (const r of tenantRows) {
    const tid = r.id;
    const enc = (val: string | null, col: string, existing: string | null) =>
      existing || (val ? encryptField(val, { tenantId: tid, table: "tenants", column: col, recordId: tid }) : null);

    const pEnc = enc(r.phone, "phone", r.phone_enc);
    const eEnc = enc(r.email, "email", r.email_enc);
    const oeEnc = enc(r.owner_email, "owner_email", r.owner_email_enc);
    const aEnc = enc(r.address, "address", r.address_enc);
    const beEnc = enc(r.billing_email, "billing_email", r.billing_email_enc);
    const bnEnc = enc(r.billing_name, "billing_name", r.billing_name_enc);
    const baEnc = enc(r.billing_address, "billing_address", r.billing_address_enc);
    const bcEnc = enc(r.billing_city, "billing_city", r.billing_city_enc);
    const bpEnc = enc(r.billing_postal_code, "billing_postal_code", r.billing_postal_code_enc);
    const eBidx = r.email ? blindIndex(String(r.email).trim().toLowerCase(), tid) : null;
    const oeBidx = r.owner_email ? blindIndex(String(r.owner_email).trim().toLowerCase(), tid) : null;

    if (!verifyOnly && ((r.phone && !r.phone_enc) || (r.email && !r.email_enc) || (r.owner_email && !r.owner_email_enc) || (r.address && !r.address_enc) || (r.billing_email && !r.billing_email_enc))) {
      await sql`
        UPDATE tenants SET
          phone_enc = COALESCE(phone_enc, ${pEnc}),
          email_enc = COALESCE(email_enc, ${eEnc}),
          email_bidx = COALESCE(email_bidx, ${eBidx}),
          owner_email_enc = COALESCE(owner_email_enc, ${oeEnc}),
          owner_email_bidx = COALESCE(owner_email_bidx, ${oeBidx}),
          address_enc = COALESCE(address_enc, ${aEnc}),
          billing_email_enc = COALESCE(billing_email_enc, ${beEnc}),
          billing_name_enc = COALESCE(billing_name_enc, ${bnEnc}),
          billing_address_enc = COALESCE(billing_address_enc, ${baEnc}),
          billing_city_enc = COALESCE(billing_city_enc, ${bcEnc}),
          billing_postal_code_enc = COALESCE(billing_postal_code_enc, ${bpEnc})
        WHERE id = ${tid}
      `;
      summary.tenantsUpdated++;
    }
    if (oeEnc && r.owner_email) {
      if (decryptField(oeEnc, { tenantId: tid, table: "tenants", column: "owner_email", recordId: tid }) === String(r.owner_email).trim()) {
        summary.tenantsVerified++;
      }
    }
  }

  // 4. pos_orders
  const posRows = await sql`
    SELECT id, tenant_id, customer_phone, customer_phone_enc
    FROM pos_orders
    WHERE customer_phone IS NOT NULL
  `;
  for (const r of posRows) {
    const tid = r.tenant_id || 0;
    if (!tid) continue;
    const pEnc = r.customer_phone_enc || encryptField(r.customer_phone, { tenantId: tid, table: "pos_orders", column: "customer_phone", recordId: r.id });
    const pBidx = blindIndex(r.customer_phone, tid);
    if (!verifyOnly && !r.customer_phone_enc) {
      await sql`
        UPDATE pos_orders SET
          customer_phone_enc = COALESCE(customer_phone_enc, ${pEnc}),
          customer_phone_bidx = COALESCE(customer_phone_bidx, ${pBidx})
        WHERE id = ${r.id} AND tenant_id = ${tid}
      `;
      summary.posOrdersUpdated++;
    }
    if (decryptField(pEnc, { tenantId: tid, table: "pos_orders", column: "customer_phone", recordId: r.id }) === String(r.customer_phone).trim()) {
      summary.posOrdersVerified++;
    }
  }

  // 5. invoices
  const invRows = await sql`
    SELECT invoice_id, tenant_id, user_email, user_email_enc, legal_name, legal_name_enc, bank_slip, bank_slip_enc
    FROM invoices
  `;
  for (const r of invRows) {
    const tid = r.tenant_id || 0;
    if (!tid) continue;
    const ueEnc = r.user_email_enc || (r.user_email ? encryptField(r.user_email, { tenantId: tid, table: "invoices", column: "user_email", recordId: r.invoice_id }) : null);
    const ueBidx = r.user_email ? blindIndex(String(r.user_email).trim().toLowerCase(), tid) : null;
    const lnEnc = r.legal_name_enc || (r.legal_name ? encryptField(r.legal_name, { tenantId: tid, table: "invoices", column: "legal_name", recordId: r.invoice_id }) : null);
    const bsEnc = r.bank_slip_enc || (r.bank_slip ? encryptField(r.bank_slip, { tenantId: tid, table: "invoices", column: "bank_slip", recordId: r.invoice_id }) : null);

    if (!verifyOnly && ((r.user_email && !r.user_email_enc) || (r.legal_name && !r.legal_name_enc) || (r.bank_slip && !r.bank_slip_enc))) {
      await sql`
        UPDATE invoices SET
          user_email_enc = COALESCE(user_email_enc, ${ueEnc}),
          user_email_bidx = COALESCE(user_email_bidx, ${ueBidx}),
          legal_name_enc = COALESCE(legal_name_enc, ${lnEnc}),
          bank_slip_enc = COALESCE(bank_slip_enc, ${bsEnc})
        WHERE invoice_id = ${r.invoice_id} AND tenant_id = ${tid}
      `;
      summary.invoicesUpdated++;
    }
    if (ueEnc && r.user_email) {
      if (decryptField(ueEnc, { tenantId: tid, table: "invoices", column: "user_email", recordId: r.invoice_id }) === String(r.user_email).trim()) {
        summary.invoicesVerified++;
      }
    }
  }

  return summary;
}
