"use server";

import sql from "@/lib/db";
import { requirePosPermission } from "@/app/(dashboard)/user/actions/rbac";
import { logSystemAction } from "@/lib/logger";
import { blindIndex, decryptField, encryptField } from "@/lib/security/crypto";

export interface PosClient {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  company?: string | null;
}

/**
 * Search existing clients for the tenant by name or phone.
 */
export async function searchPosClientsAction(query: string): Promise<{ success: boolean; clients: PosClient[]; error?: string }> {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error, clients: [] };
  }

  const tenantId = Number(perm.context.tenantId);
  const q = (query || "").trim();
  const digitsOnly = q.replace(/\D/g, "");

  try {
    const searchFilter = q
      ? sql`AND (
          LOWER(full_name) ILIKE ${`%${q.toLowerCase()}%`} 
          OR LOWER(COALESCE(phone, '')) ILIKE ${`%${q.toLowerCase()}%`}
          ${digitsOnly.length >= 4 ? sql`OR REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g') LIKE ${'%' + digitsOnly + '%'}` : sql``}
        )`
      : sql``;

    const rows = await sql`
      SELECT id, full_name, phone, email, company
      FROM clients
      WHERE tenant_id = ${tenantId}
        AND (active = true OR active IS NULL)
        ${searchFilter}
      ORDER BY full_name ASC
      LIMIT 15
    `;

    return {
      success: true,
      clients: rows.map((r: any) => ({
        id: r.id,
        name: r.full_name || "Unknown",
        phone: r.phone || null,
        email: r.email || null,
        company: r.company || null,
      })),
    };
  } catch (err: any) {
    console.error("searchPosClientsAction error:", err);
    return { success: false, error: err.message, clients: [] };
  }
}

/**
 * Direct lookup for a client by phone number (handles digits, formatting, spaces).
 */
export async function findPosClientByPhoneAction(phone: string): Promise<{ success: boolean; client?: PosClient | null; error?: string }> {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error, client: null };
  }

  const tenantId = Number(perm.context.tenantId);
  const rawPhone = (phone || "").trim();
  const digitsOnly = rawPhone.replace(/\D/g, "");

  if (!rawPhone) {
    return { success: true, client: null };
  }

  try {
    const bidxRaw = blindIndex(rawPhone, tenantId);
    const bidxDigits = digitsOnly.length >= 7 ? blindIndex(digitsOnly, tenantId) : null;
    const rows = await sql`
      SELECT id, full_name, phone, phone_enc, email, email_enc, company
      FROM clients
      WHERE tenant_id = ${tenantId}
        AND (active = true OR active IS NULL)
        AND (
          phone_bidx = ${bidxRaw}
          ${bidxDigits ? sql`OR phone_bidx = ${bidxDigits}` : sql``}
          OR phone = ${rawPhone}
          ${digitsOnly.length >= 7 ? sql`OR REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g') LIKE ${'%' + digitsOnly}` : sql``}
        )
      ORDER BY id DESC
      LIMIT 1
    `;

    if (rows.length === 0) {
      return { success: true, client: null };
    }

    const r = rows[0];
    let decryptedPhone = r.phone || rawPhone;
    if (r.phone_enc) {
      try {
        decryptedPhone = decryptField(r.phone_enc, { tenantId, table: "clients", column: "phone", recordId: r.id });
      } catch {}
    }
    let decryptedEmail = r.email || null;
    if (r.email_enc) {
      try {
        decryptedEmail = decryptField(r.email_enc, { tenantId, table: "clients", column: "email", recordId: r.id });
      } catch {}
    }

    return {
      success: true,
      client: {
        id: r.id,
        name: r.full_name || "Unknown",
        phone: decryptedPhone,
        email: decryptedEmail,
        company: r.company || null,
      },
    };
  } catch (err: any) {
    console.error("findPosClientByPhoneAction error:", err);
    return { success: false, error: err.message, client: null };
  }
}

/**
 * Save or resolve a client in clients before starting a POS sale.
 */
export async function savePosClientAction(data: {
  name: string;
  phone?: string | null;
  email?: string | null;
}): Promise<{ success: boolean; client?: PosClient; error?: string }> {
  const perm = await requirePosPermission('pos.use');
  if (perm.error || !perm.context) {
    return { success: false, error: perm.error };
  }

  const tenantId = Number(perm.context.tenantId);
  const name = (data.name || "").trim();
  const phone = data.phone?.trim() || null;
  const email = data.email?.trim() || null;

  if (!name && !phone) {
    return { success: false, error: "Please enter customer name or phone number." };
  }

  const finalName = name || (phone ? `Customer ${phone}` : "Walk-in Customer");

  // Skip inserting generic walk-in customers
  if (finalName.toLowerCase() === "walk-in customer" && !phone) {
    return {
      success: true,
      client: {
        id: "walk-in",
        name: "Walk-in Customer",
        phone: null,
        email: null,
      },
    };
  }

  try {
    const phoneBidx = phone ? blindIndex(phone, tenantId) : null;
    // 1. Look for existing match
    const existing = await sql`
      SELECT id, full_name, phone, phone_enc, email, email_enc, company
      FROM clients
      WHERE tenant_id = ${tenantId}
        AND (
          LOWER(full_name) = LOWER(${finalName})
          OR (${phoneBidx || null}::text IS NOT NULL AND phone_bidx = ${phoneBidx})
          OR (${phone || null}::text IS NOT NULL AND phone = ${phone})
        )
      LIMIT 1
    `;

    if (existing.length > 0) {
      const match = existing[0];
      // Update phone if newly provided
      if (phone && !match.phone_enc) {
        const phoneEnc = encryptField(phone, { tenantId, table: "clients", column: "phone", recordId: match.id });
        await sql`
          UPDATE clients
          SET phone = COALESCE(phone, ${phone}),
              phone_enc = ${phoneEnc},
              phone_bidx = ${phoneBidx},
              updated_at = NOW()
          WHERE id = ${match.id} AND tenant_id = ${tenantId}
        `;
      }
      return {
        success: true,
        client: {
          id: match.id,
          name: match.full_name,
          phone: phone || match.phone || null,
          email: match.email || null,
          company: match.company || null,
        },
      };
    }

    // 2. Insert new client with encrypted contact fields
    const clientId = 'C-POS-' + Date.now();
    const phoneEnc = phone ? encryptField(phone, { tenantId, table: "clients", column: "phone", recordId: clientId }) : null;
    const emailEnc = email ? encryptField(email, { tenantId, table: "clients", column: "email", recordId: clientId }) : null;
    const emailBidx = email ? blindIndex(email.toLowerCase(), tenantId) : null;

    await sql`
      INSERT INTO clients (
        id, full_name, phone, phone_enc, phone_bidx, email, email_enc, email_bidx, active, tenant_id, created_at, updated_at
      ) VALUES (
        ${clientId}, ${finalName}, ${phone}, ${phoneEnc}, ${phoneBidx}, ${email}, ${emailEnc}, ${emailBidx}, true, ${tenantId}, NOW(), NOW()
      )
    `;

    await logSystemAction(`Registered POS client "${finalName}" (${phone || 'No phone'})`);

    return {
      success: true,
      client: {
        id: clientId,
        name: finalName,
        phone,
        email,
      },
    };
  } catch (err: any) {
    console.error("savePosClientAction error:", err);
    return { success: false, error: err.message };
  }
}
