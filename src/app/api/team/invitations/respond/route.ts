import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import sql from '@/lib/db';
import { isCashierOnlyUser } from '@/app/(dashboard)/user/actions/rbac';

export async function POST(req: Request) {
  const { userId, session } = await auth();
  
  if (!userId && !session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { invitationId, action } = await req.json();
  
  if (!invitationId || !['accept', 'decline'].includes(action)) {
    return NextResponse.json({ error: "Invalid action or missing invitation ID" }, { status: 400 });
  }

  try {
    const userEmail = session?.user?.email?.trim().toLowerCase();
    
    if (!userEmail) {
      return NextResponse.json({ error: "Primary email not found" }, { status: 400 });
    }

    const inviteRows = await sql`
      SELECT id, tenant_id, role FROM team_invitations 
      WHERE id = ${Number(invitationId)} AND LOWER(TRIM(email)) = LOWER(${userEmail}) AND status = 'pending'
    `;

    if (!inviteRows || inviteRows.length === 0) {
      return NextResponse.json({ error: "Invitation not found or already processed" }, { status: 404 });
    }

    const tenantId = Number(inviteRows[0].tenant_id);
    const inviteRole = inviteRows[0].role || 'Viewer';

    if (action === 'accept') {
      // 1. Update invitation status
      await sql`
        UPDATE team_invitations SET status = 'accepted' WHERE id = ${Number(invitationId)}
      `;
      // 2. Update user's tenant and role
      const numericUserId = Number(userId) || 0;
      await sql`
        UPDATE users SET tenant_id = ${tenantId}, role = ${inviteRole} 
        WHERE (id = ${numericUserId} AND ${numericUserId} > 0) OR LOWER(email) = LOWER(${userEmail})
      `;
      revalidatePath("/", "layout");
      const isCashierOnly = await isCashierOnlyUser(inviteRole, tenantId);
      return NextResponse.json({
        success: true,
        message: "Invitation accepted. You are now part of the new team.",
        redirectTo: isCashierOnly ? "/pos" : "/dashboard",
      });
    } else {
      // Decline
      await sql`
        UPDATE team_invitations SET status = 'declined' WHERE id = ${Number(invitationId)}
      `;
      return NextResponse.json({ success: true, message: "Invitation declined." });
    }

  } catch (error: any) {
    console.error("Failed to respond to invitation:", error);
    return NextResponse.json({ error: "An unexpected error occurred." }, { status: 500 });
  }
}
