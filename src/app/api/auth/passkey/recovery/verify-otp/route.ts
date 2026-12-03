import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { unpackChallenge, packChallenge, verifyOtp } from "@/lib/security/otp";
import { checkRateLimit, extractClientIp } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

// Track consumed / invalidated OTP challenge signatures per instance to prevent cookie replay brute force
const consumedChallengeNonces = new Map<string, number>();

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

  if (!challengeCookie) {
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

  const stateKey = `${challenge.userId}:${challenge.signature}`;
  const seenAttempts = consumedChallengeNonces.get(stateKey) ?? -1;
  if (seenAttempts === -99 || challenge.attempts <= seenAttempts) {
    return NextResponse.json(
      { error: "Verification challenge already used or superseded. Please request a new code." },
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

  const result = verifyOtp(String(userId), code, challenge);

  if (!result.valid) {
    // Record current attempt number so older cookie states cannot be replayed
    consumedChallengeNonces.set(stateKey, challenge.attempts);
    challenge.attempts += 1;
    const updatedCookie = packChallenge(challenge);

    const response = NextResponse.json(
      {
        error: result.reason || "Invalid verification code.",
        attemptsRemaining: Math.max(0, 5 - challenge.attempts),
      },
      { status: 400 }
    );

    if (challenge.attempts >= 5) {
      consumedChallengeNonces.set(stateKey, -99);
      response.cookies.delete("fb_applock_otp_challenge");
    } else {
      response.cookies.set("fb_applock_otp_challenge", updatedCookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: Math.max(0, Math.floor((challenge.expiresAt - Date.now()) / 1000)),
      });
    }

    return response;
  }

  consumedChallengeNonces.set(stateKey, -99);

  // Code is verified and valid! Disable passkeys for this account
  try {
    await sql`DELETE FROM passkeys WHERE user_id = ${userId}`;

    const response = NextResponse.json({
      success: true,
      message: "Identity verified successfully. App Lock has been disabled.",
    });

    // Clear verification challenge cookie
    response.cookies.delete("fb_applock_otp_challenge");

    return response;
  } catch (error: any) {
    console.error("Failed to disable App Lock after OTP verification:", error);
    return NextResponse.json(
      { error: "Internal server error disabling App Lock. Please try again." },
      { status: 500 }
    );
  }
}
