import { NextResponse } from "next/server";
import { auth, currentUser } from '@/lib/auth';
import sql from "@/lib/db";
import { checkRateLimit } from "@/lib/security/rate-limit";

export async function POST(req: Request) {
  try {
    const { userId, session } = await auth();
    if (!userId && !session?.user) return new NextResponse("Unauthorized", { status: 401 });

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    const rateCheck = checkRateLimit("onboarding-profile-create", `${userId}:${ip}`, { limit: 5, windowMs: 15 * 60 * 1000 });
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { message: "Too many onboarding attempts. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const email = session?.user?.email?.trim().toLowerCase() || "";
    const fullName = session?.user?.name || "";

    const { businessName, address, plan, accountName, initialBalance, couponCode } = await req.json();

    // Check if user already exists
    const existingUser = await sql`
      SELECT id, tenant_id FROM users 
      WHERE id = ${Number(userId) || 0} OR (email IS NOT NULL AND LOWER(email) = ${email})
      LIMIT 1
    `;

    if (existingUser.length > 0 && existingUser[0].tenant_id) {
      return NextResponse.json({ message: "User already has a business profile" }, { status: 400 });
    }

    // Insert new tenant (strictly 'Free' by default; paid plans require verified payment or coupon)
    const newTenant = await sql`
      INSERT INTO tenants (name, plan, currency, address, owner_email, created_at)
      VALUES (${businessName}, 'Free', 'LKR', ${address}, ${email || null}, NOW())
      RETURNING id
    `;
    const tenantId = newTenant[0].id;

    // Create user mapping
    let dbUserId: number | null = null;
    if (existingUser.length === 0) {
      const inserted = await sql`
        INSERT INTO users (email, full_name, role, tenant_id, created_at)
        VALUES (${email}, ${fullName}, 'owner', ${tenantId}, NOW())
        ON CONFLICT (email) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, role = 'owner'
        RETURNING id
      `;
      dbUserId = inserted[0]?.id;
    } else {
      await sql`UPDATE users SET tenant_id = ${tenantId}, role = 'owner' WHERE id = ${existingUser[0].id}`;
      dbUserId = existingUser[0].id;
    }

    // Create initial account
    if (accountName) {
      const balance = initialBalance || 0;
      await sql`
        INSERT INTO accounts (name, type, initial_balance, current_balance, tenant_id, created_at)
        VALUES (${accountName}, 'Cash', ${balance}, ${balance}, ${tenantId}, NOW())
      `;
      await sql`
        UPDATE tenants SET lifetime_accounts = COALESCE(lifetime_accounts, 0) + 1 WHERE id = ${tenantId}
      `;
    }

    // Process coupon code if provided (strict date, max_redemptions, and single-use locking)
    let isComplimentary = false;
    if (couponCode && typeof couponCode === 'string') {
      const cleanCode = couponCode.trim().toUpperCase();
      await sql.begin(async (sqlTx) => {
        const couponRows = await sqlTx`
          SELECT * FROM coupons 
          WHERE UPPER(code) = ${cleanCode} AND is_active = true
          LIMIT 1
          FOR UPDATE
        `;
        if (couponRows.length === 0) return;
        const coupon = couponRows[0];
        const now = new Date();
        if (coupon.valid_from && new Date(coupon.valid_from) > now) return;
        if (coupon.valid_to && new Date(coupon.valid_to) < now) return;
        if (coupon.max_redemptions !== null && Number(coupon.redeemed_count || 0) >= Number(coupon.max_redemptions)) return;

        const alreadyRedeemed = await sqlTx`
          SELECT id FROM coupon_redemptions WHERE coupon_id = ${coupon.id} AND tenant_id = ${tenantId} LIMIT 1
        `;
        if (alreadyRedeemed.length > 0) return;

        await sqlTx`
          INSERT INTO coupon_redemptions (coupon_id, tenant_id, user_id, redeemed_at)
          VALUES (${coupon.id}, ${tenantId}, ${dbUserId}, NOW())
        `;
        await sqlTx`
          UPDATE coupons SET redeemed_count = redeemed_count + 1 WHERE id = ${coupon.id}
        `;

        if ((coupon.type === 'percent' || coupon.type === 'percentage') && Number(coupon.value) >= 100) {
          isComplimentary = true;
          const planRows = await sqlTx`
            SELECT id, name FROM plans 
            WHERE LOWER(name) = LOWER(${plan || 'Free'}) OR LOWER(key) = LOWER(${plan || 'Free'})
            LIMIT 1
          `;
          const planId = planRows[0]?.id || 1;
          const validatedPlanName = planRows[0]?.name || 'Pro';

          await sqlTx`
            UPDATE tenants SET plan = ${validatedPlanName} WHERE id = ${tenantId}
          `;

          await sqlTx`
            INSERT INTO subscriptions (
              tenant_id, user_id, plan_id, status, billing_interval,
              current_period_start, current_period_end, coupon_code, source, created_at, updated_at
            ) VALUES (
              ${tenantId}, ${dbUserId}, ${planId}, 'active', 'monthly',
              NOW(), NOW() + interval '100 years', ${coupon.code}, 'admin_comp', NOW(), NOW()
            )
          `;
        }
      });
    }

    return NextResponse.json({ success: true, tenantId, isComplimentary });
  } catch (error) {
    console.error("[ONBOARDING_POST]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
