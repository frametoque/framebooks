import { NextResponse } from 'next/server';
export const dynamic = 'force-dynamic';
import sql from '@/lib/db';
import { auth } from '@/lib/auth';

export async function GET() {
  const session = await auth();
  const userId = session.userId;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const count = await sql`
      SELECT COUNT(*) as count 
      FROM passkeys 
      WHERE user_id = ${userId}
    `;
    
    return NextResponse.json({ 
      hasPasskeys: Number(count[0].count) > 0,
    });
  } catch (error) {
    console.error("Failed to check passkeys:", error);
    return NextResponse.json({ hasPasskeys: false });
  }
}
