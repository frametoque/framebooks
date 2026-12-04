import { auth } from '@/lib/auth';
import sql from '@/lib/db';
import { NextResponse } from "next/server";
import { isCashierOnlyUser } from "@/app/(dashboard)/user/actions/rbac";

export async function GET() {
  try {
    const { userId, session } = await auth();

    if (!userId && !session?.user?.email) {
      return NextResponse.json({ role: null, isAdmin: false });
    }

    const email = session?.user?.email?.trim().toLowerCase() || '';
    const numericUserId = Number(userId) || 0;
    const userRows = await sql`
      SELECT u.id, u.tenant_id, u.role, u.system_role, t.id as active_tenant_id, t.payment_status
      FROM users u
      LEFT JOIN tenants t ON u.tenant_id = t.id
      WHERE ((u.id = ${numericUserId} AND ${numericUserId} > 0)
         OR (u.email IS NOT NULL AND LOWER(u.email) = ${email}))
        AND u.deleted_at IS NULL
      LIMIT 1
    `;

    if (userRows.length === 0) {
      return NextResponse.json({
        role: null,
        isAdmin: false,
        userId: userId,
        isNewUser: true,
        isCashierOnly: false,
      });
    }

    const dbUser = userRows[0];
    const isAdmin = dbUser.system_role === 'super_admin' || dbUser.system_role === 'admin' || dbUser.role === 'admin';
    const isNewUser = !dbUser.tenant_id || !dbUser.active_tenant_id || dbUser.payment_status === 'pending_payment';
    const isCashierOnly = !isNewUser && dbUser.active_tenant_id
      ? await isCashierOnlyUser(dbUser.role, Number(dbUser.active_tenant_id))
      : false;

    // Update last_login_at on authentication verification
    sql`UPDATE users SET last_login_at = NOW() WHERE id = ${dbUser.id}`.catch(() => {});

    return NextResponse.json({
      role: dbUser.role,
      systemRole: dbUser.system_role,
      isAdmin: isAdmin,
      userId: dbUser.id,
      isNewUser: isNewUser,
      isCashierOnly,
    });
  } catch (error) {
    console.error("Error checking role:", error);
    return NextResponse.json(
      { role: null, isAdmin: false, error: "Failed to check user role." },
      { status: 500 }
    );
  }
}
