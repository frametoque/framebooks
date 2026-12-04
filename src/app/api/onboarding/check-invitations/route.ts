import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { isCashierOnlyUser } from "@/app/(dashboard)/user/actions/rbac";

export async function GET() {
  try {
    const { userId, session } = await auth();
    if (!userId && !session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const email = session?.user?.email?.trim().toLowerCase() || "";
    if (!email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 1. Check for pending invitations first so newly invited users (or existing users invited to another workspace)
    //    always see their pending invitation before any workspace redirect.
    const pendingInvites = await sql`
      SELECT ti.id, ti.tenant_id, ti.role, t.name as tenant_name 
      FROM team_invitations ti
      JOIN tenants t ON TRIM(ti.tenant_id::text) = t.id::text
      WHERE LOWER(TRIM(ti.email)) = LOWER(${email}) AND ti.status = 'pending'
      ORDER BY ti.created_at DESC LIMIT 1
    `;

    // Check if user already owns a business profile
    const ownedTenantRows = await sql`
      SELECT id, plan, payment_status FROM tenants 
      WHERE LOWER(owner_email) = ${email}
      ORDER BY id DESC
      LIMIT 1
    `;
    const ownsBusiness = ownedTenantRows.length > 0;
    const ownedTenant = ownedTenantRows[0] || null;

    // Check if user already belongs to an active workspace (owned or invited)
    const userRows = await sql`
      SELECT u.tenant_id, u.role, t.id as active_tenant_id, t.payment_status
      FROM users u
      LEFT JOIN tenants t ON u.tenant_id = t.id
      WHERE LOWER(u.email) = ${email}
        AND u.deleted_at IS NULL
      LIMIT 1
    `;
    const activeUser = userRows[0] || null;
    const hasActiveWorkspace = Boolean(activeUser?.tenant_id && activeUser?.active_tenant_id);

    if (pendingInvites.length > 0) {
      const invite = pendingInvites[0];
      return NextResponse.json({ 
        hasInvitation: true, 
        ownsBusiness,
        hasActiveWorkspace,
        invite: {
          id: invite.id,
          tenantName: invite.tenant_name,
          role: invite.role || "Viewer",
        }
      });
    }

    if (ownedTenant && ownedTenant.payment_status === "pending_payment") {
      return NextResponse.json({
        hasInvitation: false,
        ownsBusiness: true,
        isPendingPayment: true,
        tenantId: ownedTenant.id,
      });
    }

    if (hasActiveWorkspace) {
      const activeTenantId = Number(activeUser.active_tenant_id);
      if (activeUser.payment_status === "pending_payment" && ownsBusiness) {
        return NextResponse.json({
          hasInvitation: false,
          ownsBusiness,
          isPendingPayment: true,
          tenantId: activeTenantId,
        });
      }
      const isCashierOnly = await isCashierOnlyUser(activeUser.role, activeTenantId);
      return NextResponse.json({
        hasInvitation: false,
        ownsBusiness,
        hasActiveWorkspace: true,
        redirect: isCashierOnly ? "/pos" : "/dashboard",
      });
    }

    if (ownedTenant) {
      return NextResponse.json({
        hasInvitation: false,
        ownsBusiness: true,
        redirect: "/dashboard",
      });
    }

    return NextResponse.json({
      hasInvitation: false,
      ownsBusiness: false,
      hasActiveWorkspace: false,
    });
  } catch (error: any) {
    console.error("[CHECK_INVITATIONS]", error);
    return NextResponse.json({ error: "Internal Error" }, { status: 500 });
  }
}
