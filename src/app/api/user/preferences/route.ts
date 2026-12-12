import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { logSystemAction } from "@/lib/logger";

export const dynamic = "force-dynamic";

async function ensureBankInterestDayColumn() {
  await sql`
    ALTER TABLE user_preferences
    ADD COLUMN IF NOT EXISTS bank_interest_day INTEGER DEFAULT 1
  `.catch(() => {});
}

function normalizeInterestDay(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 1;
  return Math.min(31, Math.max(1, Math.floor(num)));
}

export async function GET() {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await ensureBankInterestDayColumn();

    const rows = await sql`
      SELECT currency, invoice_prefix, max_upload_size, default_view_range, bank_interest_day
      FROM user_preferences
      WHERE user_id = ${String(userId)}
      LIMIT 1
    `;

    if (rows.length === 0) {
      return NextResponse.json({
        success: true,
        prefs: {
          currency: "LKR",
          invoicePrefix: "INV",
          maxUploadSize: "5",
          defaultViewRange: "lifetime",
          bankInterestDay: 1,
        },
      });
    }

    const row = rows[0];
    return NextResponse.json({
      success: true,
      prefs: {
        currency: row.currency || "LKR",
        invoicePrefix: row.invoice_prefix || "INV",
        maxUploadSize: row.max_upload_size || "5",
        defaultViewRange: row.default_view_range || "lifetime",
        bankInterestDay: normalizeInterestDay(row.bank_interest_day ?? 1),
      },
    });
  } catch (error) {
    console.error("GET user preferences error:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch preferences" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await ensureBankInterestDayColumn();

    const { currency, invoicePrefix, maxUploadSize, defaultViewRange, bankInterestDay } = await request.json();
    const safeInterestDay = normalizeInterestDay(bankInterestDay ?? 1);

    await sql`
      INSERT INTO user_preferences (user_id, currency, invoice_prefix, max_upload_size, default_view_range, bank_interest_day, updated_at)
      VALUES (${String(userId)}, ${currency || "LKR"}, ${invoicePrefix || "INV"}, ${maxUploadSize || "5"}, ${defaultViewRange || "lifetime"}, ${safeInterestDay}, NOW())
      ON CONFLICT (user_id)
      DO UPDATE SET
        currency = EXCLUDED.currency,
        invoice_prefix = EXCLUDED.invoice_prefix,
        max_upload_size = EXCLUDED.max_upload_size,
        default_view_range = EXCLUDED.default_view_range,
        bank_interest_day = EXCLUDED.bank_interest_day,
        updated_at = NOW()
    `;

    await logSystemAction(
      `Updated User Preferences: Currency=${currency || "LKR"}, Prefix=${invoicePrefix || "INV"}, MaxUpload=${maxUploadSize || "5"}MB, DefaultRange=${defaultViewRange || "lifetime"}, BankInterestDay=${safeInterestDay}`
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("POST user preferences error:", error);
    return NextResponse.json({ success: false, error: "Failed to save preferences" }, { status: 500 });
  }
}
