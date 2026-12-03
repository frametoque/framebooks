import { NextResponse } from 'next/server';
import sql from '@/lib/db';
import { auth } from '@/lib/auth';
import { decryptField } from '@/lib/security/crypto';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { userId, session } = await auth();
    if (!userId || !session?.user?.email) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const sessionEmail = session.user.email.trim().toLowerCase();
    const dbUserId = (session.user as any).dbId || Number(userId) || 0;
    const tenantId = (session.user as any).tenantId || null;

    // Fetch user profile strictly for the authenticated user
    let sourceTable: 'users' | 'clients' = 'users';
    let rows = await sql`
      SELECT
        id,
        tenant_id,
        email,
        full_name,
        phone,
        phone_enc,
        company,
        website,
        address,
        address_enc
      FROM users
      WHERE id = ${dbUserId} OR LOWER(email) = ${sessionEmail}
      LIMIT 1
    `;

    if (rows.length === 0 && sessionEmail) {
      sourceTable = 'clients';
      rows = await sql`
        SELECT
          id,
          tenant_id,
          email,
          full_name,
          phone,
          phone_enc,
          company,
          website,
          address,
          address_enc
        FROM clients
        WHERE LOWER(email) = LOWER(${sessionEmail})
          ${tenantId ? sql`AND tenant_id = ${tenantId}` : sql``}
        LIMIT 1
      `;
    }

    const user = rows?.[0];

    if (!user) {
      return NextResponse.json({
        success: true,
        profile: null
      });
    }

    const encScope = user.tenant_id || user.id || 0;
    const tryDecrypt = (cipher: string | null, col: string, fallback: string | null) => {
      if (!cipher || !encScope) return fallback || '';
      try {
        return decryptField(cipher, {
          tenantId: encScope,
          table: sourceTable,
          column: col,
          recordId: user.id,
        });
      } catch {
        return fallback || '';
      }
    };

    return NextResponse.json({
      success: true,
      profile: {
        phone: tryDecrypt(user.phone_enc, 'phone', user.phone),
        company: user.company || '',
        website: user.website || '',
        address: tryDecrypt(user.address_enc, 'address', user.address),
        fullName: user.full_name || '',
        email: user.email || '',
      }
    });

  } catch (error) {
    console.error('Get profile error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch profile'
      },
      { status: 500 }
    );
  }
}