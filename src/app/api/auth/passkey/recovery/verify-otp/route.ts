import crypto from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { unpackChallenge, packChallenge, verifyOtp } from "@/lib/security/otp";
import { checkRateLimit, extractClientIp } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { userId } = await auth();

  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const ip = extractClientIp(req);
  const rateCheck = checkRateLimit("applock-otp-verify", `${userId}:${ip}`, {
    limit: 5,
    windowMs: 10 * 60 * 1000,
  });
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many verification attempts. Please request a new code." },
      { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSeconds) } }
    );
  }

  const cookieStore = await cookies();
  const challengeCookie = cookieStore.get("fb_applock_otp_challenge")?.value;
  const challengeId = cookieStore.get("fb_applock_otp_id")?.value;

  if (!challengeCookie || !challengeId) {
    return NextResponse.json(
      { error: "No active verification request found. Please request a new code." },
      { status: 400 }
    );
  }

  const challenge = unpackChallenge(challengeCookie);
  if (!challenge) {
    return NextResponse.json(
      { error: "Invalid or tampered verification challenge. Please request a new code." },
      { status: 400 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const code = typeof body.code === "string" ? body.code.trim() : "";

  if (!code) {
    return NextResponse.json(
      { error: "Please enter the 6-digit verification code." },
      { status: 400 }
    );
  }

  const cleanOtp = code.replace(/\D/g, "");
  const submittedHash = crypto.createHash("sha256").update(`${userId}:${cleanOtp}`).digest("hex");

  // Atomically validate attempts and single-use state in PostgreSQL so parallel cookie replays fail
  const dbOutcome = await sql.begin(async (tx) => {
    const rows = await tx`
      SELECT id, user_id, code_hash, attempts, max_attempts, expires_at, used_at
      FROM otp_challenges
      WHERE id = ${challengeId} AND user_id = ${String(userId)}
      LIMIT 1
      FOR UPDATE
    `;
    if (rows.length === 0) {
      return { ok: false as const, reason: "Verification challenge not found or expired.", attemptsRemaining: 0, exhaust: true };
    }
    const row = rows[0];
    if (row.used_at || new Date(row.expires_at) < new Date() || row.attempts >= row.max_attempts) {
      return { ok: false as const, reason: "Verification code expired or attempts exhausted. Please request a new code.", attemptsRemaining: 0, exhaust: true };
    }

    const hashMatches =
      cleanOtp.length === 6 &&
      crypto.timingSafeEqual(Buffer.from(row.code_hash, "hex"), Buffer.from(submittedHash, "hex"));
    const sigCheck = verifyOtp(String(userId), code, challenge);

    if (!hashMatches || !sigCheck.valid) {
      const nextAttempts = Number(row.attempts) + 1;
      await tx`
        UPDATE otp_challenges
        SET attempts = ${nextAttempts}, used_at = ${nextAttempts >= row.max_attempts ? new Date() : null}
        WHERE id = ${challengeId}
      `;
      return {
        ok: false as const,
        reason: nextAttempts >= row.max_attempts ? "Too many failed attempts. Please request a new code." : "Incorrect verification code.",
        attemptsRemaining: Math.max(0, Number(row.max_attempts) - nextAttempts),
        exhaust: nextAttempts >= row.max_attempts,
        nextAttempts,
      };
    }

    await tx`UPDATE otp_challenges SET used_at = NOW() WHERE id = ${challengeId}`;
    return { ok: true as const };
  });

  if (!dbOutcome.ok) {
    const response = NextResponse.json(
      {
        error: dbOutcome.reason,
        attemptsRemaining: dbOutcome.attemptsRemaining,
      },
      { status: 400 }
    );

    if (dbOutcome.exhaust) {
      response.cookies.delete("fb_applock_otp_challenge");
      response.cookies.delete("fb_applock_otp_id");
    } else {
      challenge.attempts = dbOutcome.nextAttempts ?? challenge.attempts + 1;
      response.cookies.set("fb_applock_otp_challenge", packChallenge(challenge), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: Math.max(0, Math.floor((challenge.expiresAt - Date.now()) / 1000)),
      });
    }

    return response;
  }

  // Code is verified and valid! Disable passkeys for this account
  try {
    await sql`DELETE FROM passkeys WHERE user_id = ${userId}`;

    const response = NextResponse.json({
      success: true,
      message: "Identity verified successfully. App Lock has been disabled.",
    });

    response.cookies.delete("fb_applock_otp_challenge");
    response.cookies.delete("fb_applock_otp_id");

    return response;
  } catch (error: any) {
    console.error("Failed to disable App Lock after OTP verification:", error);
    return NextResponse.json(
      { error: "Internal server error disabling App Lock. Please try again." },
      { status: 500 }
    );
  }
}
