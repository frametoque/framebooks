import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { createCheckoutSession } from "@/lib/payment-gateway";
import { addPackageGatewayFee } from "@/lib/payment-gateway/fee";

export async function POST(req: NextRequest) {
  try {
    const { userId, session } = await auth();
    if (!userId && !session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const email = session?.user?.email?.trim().toLowerCase() || "";
    const numId = Number(userId) || 0;

    const body = await req.json().catch(() => ({}));
    const {
      planName = "Pro",
      billingInterval = "monthly",
      couponCode,
      tenantId: requestedTenantId,
    } = body;

    // 1. Resolve user and tenant
    const userRows = await sql`
      SELECT id, email, full_name, tenant_id FROM users 
      WHERE (id = ${numId} AND ${numId} > 0) OR (email IS NOT NULL AND LOWER(email) = ${email})
      LIMIT 1
    `;

    let tenantId = userRows[0]?.tenant_id;

    // Verify authorized access to requestedTenantId to prevent Tenant IDOR
    if (requestedTenantId) {
      const candidateId = Number(requestedTenantId);
      if (candidateId > 0) {
        const hasAccess = await sql`
          SELECT id FROM tenants WHERE id = ${candidateId} AND LOWER(owner_email) = ${email}
          UNION
          SELECT id FROM users WHERE tenant_id = ${candidateId} AND ((id = ${numId} AND ${numId} > 0) OR LOWER(email) = ${email})
          LIMIT 1
        `;
        if (hasAccess.length > 0) {
          tenantId = candidateId;
        } else {
          return NextResponse.json(
            { error: "Forbidden: You do not have permission to checkout for the specified workspace." },
            { status: 403 }
          );
        }
      }
    }

    if (!tenantId) {
      // Check owned tenant
      const owned = await sql`
        SELECT id FROM tenants WHERE LOWER(owner_email) = ${email} ORDER BY id DESC LIMIT 1
      `;
      if (owned.length > 0) tenantId = owned[0].id;
    }

    if (!tenantId) {
      return NextResponse.json(
        { error: "No workspace found to attach payment to." },
        { status: 400 }
      );
    }

    // Resolve trusted base URL rather than blindly reflecting arbitrary Host headers
    const configuredUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || "https://books.frametoque.com";
    const allowedOrigin = new URL(configuredUrl).origin;
    const reqHost = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
    const reqProto = req.headers.get("x-forwarded-proto") || (reqHost.startsWith("localhost") ? "http" : "https");
    const candidateOrigin = reqHost ? `${reqProto}://${reqHost}` : allowedOrigin;
    const baseUrl =
      candidateOrigin === allowedOrigin ||
      (process.env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(candidateOrigin))
        ? candidateOrigin
        : allowedOrigin;

    // 2. Fetch plan details and pricing
    const planRows = await sql`
      SELECT id, name, key, price_monthly, price_yearly, currency 
      FROM plans 
      WHERE LOWER(name) = LOWER(${planName}) OR LOWER(key) = LOWER(${planName})
      LIMIT 1
    `;

    if (planRows.length === 0) {
      return NextResponse.json({ error: "Invalid plan selected." }, { status: 400 });
    }

    const plan = planRows[0];
    const baseAmount = billingInterval === "yearly" ? Number(plan.price_yearly) : Number(plan.price_monthly);
    let amount = addPackageGatewayFee(baseAmount, billingInterval);

    // 3. Apply coupon if provided (with expiry, max_redemptions, and per-tenant single-redemption validation)
    let appliedCouponData: any = null;
    if (couponCode) {
      const cleanCode = String(couponCode).trim().toUpperCase();
      const couponRows = await sql`
        SELECT * FROM coupons 
        WHERE UPPER(code) = ${cleanCode} AND is_active = true 
        AND (valid_from IS NULL OR valid_from <= NOW())
        AND (valid_to IS NULL OR valid_to > NOW())
        AND (max_redemptions IS NULL OR redeemed_count < max_redemptions)
        LIMIT 1
      `;
      if (couponRows.length > 0) {
        const c = couponRows[0];
        const priorRedemption = await sql`
          SELECT id FROM coupon_redemptions WHERE coupon_id = ${c.id} AND tenant_id = ${tenantId} LIMIT 1
        `;
        const isApplicable =
          !Array.isArray(c.applicable_plans) ||
          c.applicable_plans.length === 0 ||
          c.applicable_plans.some((p: string) =>
            p.toLowerCase().replace(/[^a-z0-9]/g, "") === plan.name.toLowerCase().replace(/[^a-z0-9]/g, "") ||
            p.toLowerCase() === String(plan.key || "").toLowerCase()
          );

        if (priorRedemption.length === 0 && isApplicable) {
          appliedCouponData = c;
          if (c.type === "percent" || c.type === "percentage") {
            amount = Math.round(amount * (1 - Number(c.value) / 100));
          } else if (c.type === "fixed") {
            amount = Math.max(0, amount - Number(c.value));
          }
        }
      }
    }

    // If amount is 0 (100% complimentary discount / free), immediately activate subscription inside atomic transaction
    if (amount <= 0) {
      await sql.begin(async (sqlTx) => {
        if (appliedCouponData) {
          const lockedCoupon = await sqlTx`
            SELECT id, redeemed_count, max_redemptions FROM coupons
            WHERE id = ${appliedCouponData.id} AND is_active = true
              AND (valid_from IS NULL OR valid_from <= NOW())
              AND (valid_to IS NULL OR valid_to > NOW())
              AND (max_redemptions IS NULL OR redeemed_count < max_redemptions)
            LIMIT 1
            FOR UPDATE
          `;
          const dupCheck = await sqlTx`
            SELECT id FROM coupon_redemptions WHERE coupon_id = ${appliedCouponData.id} AND tenant_id = ${tenantId} LIMIT 1
          `;
          if (lockedCoupon.length === 0 || dupCheck.length > 0) {
            throw new Error("COUPON_UNAVAILABLE");
          }
        }

        await sqlTx`
          UPDATE tenants 
          SET plan = ${plan.name}, payment_status = 'paid'
          WHERE id = ${tenantId}
        `;

        const existingSub = await sqlTx`
          SELECT id FROM subscriptions WHERE tenant_id = ${tenantId} ORDER BY id DESC LIMIT 1 FOR UPDATE
        `;
        const isComplimentaryLifetime = Boolean(appliedCouponData && (appliedCouponData.type === 'percent' || appliedCouponData.type === 'percentage') && Number(appliedCouponData.value) >= 100);
        const periodEnd = new Date();
        if (isComplimentaryLifetime) {
          periodEnd.setFullYear(periodEnd.getFullYear() + 100);
        } else if (billingInterval === "yearly") {
          periodEnd.setFullYear(periodEnd.getFullYear() + 1);
        } else {
          periodEnd.setMonth(periodEnd.getMonth() + 1);
        }

        const durationMonths = Number(appliedCouponData?.duration_months || 1);
        const couponExpiresAt = appliedCouponData?.expiry_type === "months"
          ? new Date(Date.now() + durationMonths * 30 * 24 * 60 * 60 * 1000)
          : null;

        if (existingSub.length > 0) {
          await sqlTx`
            UPDATE subscriptions SET
              plan_id = ${plan.id},
              status = 'active',
              billing_interval = ${billingInterval},
              current_period_start = NOW(),
              current_period_end = ${periodEnd},
              coupon_code = COALESCE(${appliedCouponData ? appliedCouponData.code : null}, coupon_code),
              coupon_applied_at = NOW(),
              coupon_expires_at = ${couponExpiresAt},
              updated_at = NOW()
            WHERE id = ${existingSub[0].id}
          `;
        } else {
          await sqlTx`
            INSERT INTO subscriptions (
              tenant_id, plan_id, status, billing_interval, current_period_start, current_period_end, coupon_code,
              coupon_applied_at, coupon_expires_at, created_at, updated_at
            ) VALUES (
              ${tenantId},
              ${plan.id},
              'active',
              ${billingInterval},
              NOW(),
              ${periodEnd},
              ${appliedCouponData ? appliedCouponData.code : null},
              NOW(),
              ${couponExpiresAt},
              NOW(),
              NOW()
            )
          `;
        }

        if (appliedCouponData) {
          await sqlTx`
            INSERT INTO coupon_redemptions (coupon_id, tenant_id, user_id, redeemed_at)
            VALUES (${appliedCouponData.id}, ${tenantId}, ${userRows[0]?.id || null}, NOW())
          `;
          await sqlTx`
            UPDATE coupons SET redeemed_count = redeemed_count + 1 WHERE id = ${appliedCouponData.id}
          `;
        }

        await sqlTx`
          INSERT INTO payments (
            tenant_id, user_id, plan_id, amount, currency, status, method, provider, provider_reference, paid_at, created_at
          ) VALUES (
            ${tenantId},
            ${userRows[0]?.id || null},
            ${plan.id},
            0,
            ${plan.currency || 'LKR'},
            'paid',
            ${appliedCouponData ? 'coupon' : 'free'},
            ${appliedCouponData ? 'coupon' : 'free'},
            ${appliedCouponData ? `CPN-${appliedCouponData.code}-${Date.now().toString().slice(-6)}` : `PLAN-FREE-${Date.now().toString().slice(-6)}`},
            NOW(),
            NOW()
          )
        `.catch(() => {});
      });

      return NextResponse.json({
        success: true,
        checkoutUrl: appliedCouponData 
          ? `${baseUrl}/billing/success?session_id=CPN_${appliedCouponData.code}` 
          : `${baseUrl}/billing/success?plan=${encodeURIComponent(plan.name)}`,
      });
    }

    // 4. Create Gateway Checkout Session
    const tenantDetails = await sql`
      SELECT id, name, phone, email, owner_email, billing_name, billing_email
      FROM tenants 
      WHERE id = ${tenantId}
      LIMIT 1
    `.catch(() => []);
    const t = tenantDetails[0];
    const userPhone = t?.phone || "";
    const userName = t?.billing_name || userRows[0]?.full_name || session?.user?.name || t?.name || "Customer";
    const userEmail = t?.billing_email || email || t?.owner_email || "";

    const result = await createCheckoutSession({
      tenantId,
      userId: userRows[0]?.id || null,
      userEmail,
      userName,
      userPhone,
      planId: plan.id,
      planName: plan.name,
      billingInterval,
      amount,
      currency: plan.currency || "LKR",
      couponCode,
      successUrl: `${baseUrl}/billing/success`,
      cancelUrl: `${baseUrl}/settings/billing?billing_status=cancelled`,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    if (err?.message === "COUPON_UNAVAILABLE") {
      return NextResponse.json(
        { error: "Coupon has reached its redemption limit or was already used by this workspace." },
        { status: 400 }
      );
    }
    console.error("[Checkout API Error]", err);
    return NextResponse.json(
      { error: "Failed to create checkout session." },
      { status: 500 }
    );
  }
}

