import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { isCashierOnlyUser } from "@/app/(dashboard)/user/actions/rbac";

export async function POST(req: Request) {
  try {
    const { userId, session } = await auth();
    if (!userId && !session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const email = session?.user?.email?.trim().toLowerCase() || "";
    const fullName = session?.user?.name || "";
    if (!email) {
      return NextResponse.json({ error: "Primary email not found" }, { status: 400 });
    }

    const { inviteId, action } = await req.json();
    if (!inviteId || !action) {
      return NextResponse.json({ error: "Bad Request" }, { status: 400 });
    }

    // Verify invite
    const inviteRows = await sql`
      SELECT id, tenant_id, role FROM team_invitations 
      WHERE id = ${Number(inviteId)} AND LOWER(TRIM(email)) = LOWER(${email}) AND status = 'pending'
      LIMIT 1
    `;
    
    if (inviteRows.length === 0) {
      return NextResponse.json({ error: "Invite not found or already processed" }, { status: 404 });
    }

    const invite = inviteRows[0];
    const tenantId = Number(invite.tenant_id);
    if (!tenantId || Number.isNaN(tenantId)) {
      return NextResponse.json({ error: "Invalid workspace invitation" }, { status: 400 });
    }

    const assignedRole = invite.role || "Viewer";

    if (action === "accept") {
      const tenantRows = await sql`SELECT id FROM tenants WHERE id = ${tenantId} LIMIT 1`;
      if (tenantRows.length === 0) {
        return NextResponse.json({ error: "Invited workspace no longer exists" }, { status: 404 });
      }

      const numericUserId = Number(userId) || 0;
      const existingUser = await sql`
        SELECT id FROM users 
        WHERE (id = ${numericUserId} AND ${numericUserId} > 0)
           OR (email IS NOT NULL AND LOWER(email) = ${email})
        LIMIT 1
      `;
      
      if (existingUser.length === 0) {
        await sql`
          INSERT INTO users (email, full_name, role, tenant_id, created_at)
          VALUES (${email}, ${fullName}, ${assignedRole}, ${tenantId}, NOW())
          ON CONFLICT (email) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, role = EXCLUDED.role
        `;
      } else {
        await sql`
          UPDATE users 
          SET tenant_id = ${tenantId}, role = ${assignedRole} 
          WHERE id = ${existingUser[0].id}
        `;
      }

      await sql`UPDATE team_invitations SET status = 'accepted' WHERE id = ${invite.id}`;
      revalidatePath("/", "layout");

      const isCashierOnly = await isCashierOnlyUser(assignedRole, tenantId);
      return NextResponse.json({
        success: true,
        redirect: isCashierOnly ? "/pos" : "/dashboard",
        isCashierOnly,
      });
    } else if (action === "decline") {
      await sql`UPDATE team_invitations SET status = 'declined' WHERE id = ${invite.id}`;

      const userRows = await sql`
        SELECT u.tenant_id, u.role, t.id as active_tenant_id, t.payment_status
        FROM users u
        LEFT JOIN tenants t ON u.tenant_id = t.id
        WHERE LOWER(u.email) = ${email} AND u.deleted_at IS NULL
        LIMIT 1
      `;
      if (
        userRows.length > 0 &&
        userRows[0].tenant_id &&
        userRows[0].active_tenant_id &&
        userRows[0].payment_status !== "pending_payment"
      ) {
        const isCashierOnly = await isCashierOnlyUser(userRows[0].role, Number(userRows[0].active_tenant_id));
        return NextResponse.json({
          success: true,
          redirect: isCashierOnly ? "/pos" : "/dashboard",
        });
      }

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error) {
    console.error("[RESPOND_INVITATION]", error);
    return NextResponse.json({ error: "Internal Error" }, { status: 500 });
  }
}
