import { NextResponse } from 'next/server';
import sql from '@/lib/db';
import { logSystemAction } from '@/lib/logger';
import { auth } from '@/lib/auth';
import { encryptField, blindIndex } from '@/lib/security/crypto';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const { userId, session } = await auth();
    if (!userId || !session?.user?.email) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const email = session.user.email.trim().toLowerCase();
    const dbUserId = (session.user as any).dbId || Number(userId) || 0;
    const tenantId = (session.user as any).tenantId;

    const body = await request.json();
    const { fullName, phone, company, website, address } = body;

    const encScope = tenantId || dbUserId || 0;
    const phoneEnc = phone && encScope ? encryptField(phone, { tenantId: encScope, table: 'users', column: 'phone', recordId: dbUserId }) : null;
    const phoneBidx = phone && encScope ? blindIndex(phone, encScope) : null;
    const addressEnc = address && encScope ? encryptField(address, { tenantId: encScope, table: 'users', column: 'address', recordId: dbUserId }) : null;

    // Update users strictly for the authenticated user
    await sql`
      UPDATE users
      SET
        full_name   = COALESCE(NULLIF(${fullName || ''}, ''), full_name),
        phone       = COALESCE(${phone || null}, phone),
        phone_enc   = COALESCE(${phoneEnc}, phone_enc),
        phone_bidx  = COALESCE(${phoneBidx}, phone_bidx),
        company     = COALESCE(${company || null}, company),
        website     = COALESCE(${website || null}, website),
        address     = COALESCE(${address || null}, address),
        address_enc = COALESCE(${addressEnc}, address_enc),
        updated_at  = NOW()
      WHERE id = ${dbUserId} OR LOWER(email) = ${email}
    `;

    // Check if client exists by email strictly scoped to tenant
    const emailBidx = tenantId && email ? blindIndex(email, tenantId) : null;
    const byEmail = tenantId
      ? await sql`
          SELECT id FROM clients 
          WHERE (LOWER(email) = ${email} OR (${emailBidx}::text IS NOT NULL AND email_bidx = ${emailBidx}))
            AND tenant_id = ${tenantId}
          LIMIT 1
        `
      : [];

    let result;
    if (byEmail.length > 0) {
      const cId = byEmail[0].id;
      const cPhoneEnc = phone && tenantId ? encryptField(phone, { tenantId, table: 'clients', column: 'phone', recordId: cId }) : null;
      const cPhoneBidx = phone && tenantId ? blindIndex(phone, tenantId) : null;
      const cAddrEnc = address && tenantId ? encryptField(address, { tenantId, table: 'clients', column: 'address', recordId: cId }) : null;
      const cEmailEnc = email && tenantId ? encryptField(email, { tenantId, table: 'clients', column: 'email', recordId: cId }) : null;

      result = await sql`
        UPDATE clients
        SET
          full_name   = COALESCE(NULLIF(${fullName || ''}, ''), full_name),
          phone       = COALESCE(${phone || null}, phone),
          phone_enc   = COALESCE(${cPhoneEnc}, phone_enc),
          phone_bidx  = COALESCE(${cPhoneBidx}, phone_bidx),
          company     = COALESCE(${company || null}, company),
          website     = COALESCE(${website || null}, website),
          address     = COALESCE(${address || null}, address),
          address_enc = COALESCE(${cAddrEnc}, address_enc),
          email_enc   = COALESCE(${cEmailEnc}, email_enc),
          email_bidx  = COALESCE(${emailBidx}, email_bidx),
          updated_at  = NOW()
        WHERE id = ${cId}
        RETURNING
          email,
          full_name,
          phone,
          company,
          website,
          address
      `;
    } else {
      const clientId = 'C-' + Date.now();
      const cPhoneEnc = phone && tenantId ? encryptField(phone, { tenantId, table: 'clients', column: 'phone', recordId: clientId }) : null;
      const cPhoneBidx = phone && tenantId ? blindIndex(phone, tenantId) : null;
      const cAddrEnc = address && tenantId ? encryptField(address, { tenantId, table: 'clients', column: 'address', recordId: clientId }) : null;
      const cEmailEnc = email && tenantId ? encryptField(email, { tenantId, table: 'clients', column: 'email', recordId: clientId }) : null;

      result = await sql`
        INSERT INTO clients (
          id, email, email_enc, email_bidx, full_name,
          phone, phone_enc, phone_bidx, company, website, address, address_enc,
          active, created_at, updated_at, tenant_id
        ) VALUES (
          ${clientId},
          ${email},
          ${cEmailEnc},
          ${emailBidx},
          ${fullName || email},
          ${phone   || null},
          ${cPhoneEnc},
          ${cPhoneBidx},
          ${company || null},
          ${website || null},
          ${address || null},
          ${cAddrEnc},
          true,
          NOW(),
          NOW(),
          ${tenantId || null}
        )
        RETURNING
          email,
          full_name,
          phone,
          company,
          website,
          address
      `;
    }

    const savedUser = result[0];

    await logSystemAction(`Updated profile settings: "${savedUser.full_name}"`);

    return NextResponse.json({
      success: true,
      profile: {
        phone:    savedUser.phone    || '',
        company:  savedUser.company  || '',
        website:  savedUser.website  || '',
        address:  savedUser.address  || '',
        fullName: savedUser.full_name || '',
        email:    savedUser.email    || '',
      }
    });

  } catch (error) {
    console.error('Save profile error:', error);

    if (error.code === '23505' || error?.message?.includes('unique constraint')) {
      return NextResponse.json(
        {
          success: false,
          error: 'This email is already associated with another account'
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to save profile'
      },
      { status: 500 }
    );
  }
}