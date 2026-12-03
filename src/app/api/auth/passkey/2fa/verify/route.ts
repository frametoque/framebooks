import { verifyAuthenticationResponse } from '@simplewebauthn/server';
import { NextResponse } from 'next/server';
export const dynamic = 'force-dynamic';
import sql from '@/lib/db';
import { cookies } from 'next/headers';
import { auth } from '@/lib/auth';
import { createSignedDeviceId, extractVerifiedDeviceId, resolveTrustedWebAuthnOrigin } from '@/lib/security/webauthn';

export async function POST(req: Request) {
  const { rpID, origin } = resolveTrustedWebAuthnOrigin(req);
  const body = await req.json();
  const cookieStore = await cookies();
  const expectedChallenge = cookieStore.get('currentChallenge')?.value;
  
  const session = await auth();
  const userId = session.userId;

  if (!expectedChallenge || !userId) {
    return NextResponse.json({ error: "No active 2FA challenge" }, { status: 400 });
  }

  try {
    // Find the passkey in our database
    const dbPasskeys = await sql`SELECT public_key, counter, transports FROM passkeys WHERE id = ${body.id} AND user_id = ${userId}`;
    
    if (dbPasskeys.length === 0) {
      return NextResponse.json({ error: "Passkey not found" }, { status: 404 });
    }

    const authenticator = dbPasskeys[0];
    const publicKeyBuffer = Buffer.from(authenticator.public_key, 'hex');

    const verification = await verifyAuthenticationResponse({
      response: body,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: body.id,
        publicKey: publicKeyBuffer,
        counter: authenticator.counter,
        transports: (authenticator.transports && authenticator.transports.length > 0) ? authenticator.transports : ['internal', 'hybrid'],
      },
    });

    const { verified, authenticationInfo } = verification;

    if (verified) {
      // Update the counter scoped to user
      await sql`UPDATE passkeys SET counter = ${authenticationInfo.newCounter} WHERE id = ${body.id} AND user_id = ${userId}`;
      
      cookieStore.delete('currentChallenge');
      cookieStore.delete('current2FAUser');

      const deviceId = extractVerifiedDeviceId(cookieStore.get('device_id')?.value) || createSignedDeviceId();
      
      const response = NextResponse.json({ verified: true });
      response.cookies.set('device_id', deviceId, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 60 * 60 * 24 * 365 * 10 // 10 years
      });
      return response;
    }
    
    return NextResponse.json({ verified: false }, { status: 400 });
  } catch (error: any) {
    console.error("2FA Verification failed:", error);
    return NextResponse.json({ error: "Verification failed" }, { status: 400 });
  }
}
