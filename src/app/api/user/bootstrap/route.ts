import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { getMaintenanceAccessStatus } from "@/lib/maintenance";
import { getTenantInfo } from "@/app/(dashboard)/user/actions/tenants";
import { getAllLimits } from "@/app/(dashboard)/user/actions/actions";
import { createDevTimer } from "@/lib/perf";

export const dynamic = "force-dynamic";

export async function GET() {
  const timer = createDevTimer("bootstrap");
  try {
    const { userId, session } = await auth();
    if (!userId && !session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, {
        status: 401,
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    const user = session?.user as any;
    const email = user?.email?.trim().toLowerCase() || "";
    const dbId = Number(user?.dbId || userId) || 0;

    const [maintenance, tenantInfo, exceededLimits, passkeyRows, pendingInviteRows, announcementRows] =
      await Promise.all([
        getMaintenanceAccessStatus(session),
        getTenantInfo(),
        getAllLimits().catch(() => [] as string[]),
        dbId > 0
          ? sql`SELECT EXISTS(SELECT 1 FROM passkeys WHERE user_id = ${dbId}) AS has_passkeys`.catch(() => [])
          : Promise.resolve([]),
        email
          ? sql`SELECT COUNT(*)::int AS cnt FROM team_invitations WHERE LOWER(email) = ${email} AND status = 'pending'`.catch(() => [])
          : Promise.resolve([]),
        sql`
          SELECT
            a.id,
            a.title,
            a.body,
            a.type,
            a.link_label,
            a.link_url,
            a.priority,
            a.audience,
            a.dismissible,
            a.is_active,
            a.starts_at,
            a.ends_at,
            a.created_at,
            EXISTS(
              SELECT 1 FROM announcement_dismissals ad
              WHERE ad.announcement_id = a.id AND ad.user_id = ${dbId}
            ) AS is_read
          FROM announcements a
          WHERE a.is_active = true
            AND (a.starts_at IS NULL OR a.starts_at <= NOW())
            AND (a.ends_at IS NULL OR a.ends_at >= NOW())
          ORDER BY a.priority DESC, a.created_at DESC
          LIMIT 25
        `.catch(() => []),
      ]);

    const userPlan = (tenantInfo?.plan || "Free").toLowerCase();
    let isLatestSignup = false;
    if (dbId > 0 && announcementRows.some((a: any) => a.audience === "latest_signups")) {
      const uRows = await sql`
        SELECT 1 FROM users WHERE id = ${dbId} AND created_at >= NOW() - INTERVAL '24 hours' LIMIT 1
      `.catch(() => []);
      isLatestSignup = uRows.length > 0;
    }

    const userIdStr = dbId > 0 ? String(dbId) : "";
    const filteredNotifications = announcementRows
      .filter((a: any) => {
        const aud = String(a.audience || "").toLowerCase();
        if (aud === "all" || aud === "everyone") return true;
        if (aud === userPlan) return true;
        if (aud === "latest_signups" && isLatestSignup) return true;
        if (userIdStr && String(a.audience) === userIdStr) return true;
        return false;
      })
      .slice(0, 10)
      .map((r: any) => ({
        ...r,
        is_read: Boolean(r.is_read),
      }));

    const activeBanners = filteredNotifications.filter((n: any) => !n.is_read);

    timer.log();
    return NextResponse.json(
      {
        tenantInfo,
        exceededLimits,
        maintenance,
        hasPasskeys: Boolean(passkeyRows[0]?.has_passkeys),
        pendingInvitesCount: Number(pendingInviteRows[0]?.cnt || 0),
        announcements: activeBanners,
        notifications: filteredNotifications,
      },
      {
        headers: {
          "Cache-Control": "private, no-store",
          ...timer.header(),
        },
      }
    );
  } catch (err) {
    console.error("[/api/user/bootstrap] Error:", err);
    return NextResponse.json(
      { error: "Failed to load dashboard bootstrap" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
