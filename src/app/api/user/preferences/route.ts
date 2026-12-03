import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import sql from "@/lib/db";
import { logSystemAction } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rows = await sql`
      SELECT currency, invoice_prefix, max_upload_size, default_view_range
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

    const { currency, invoicePrefix, maxUploadSize, defaultViewRange } = await request.json();

    await sql`
      INSERT INTO user_preferences (user_id, currency, invoice_prefix, max_upload_size, default_view_range, updated_at)
      VALUES (${String(userId)}, ${currency || "LKR"}, ${invoicePrefix || "INV"}, ${maxUploadSize || "5"}, ${defaultViewRange || "lifetime"}, NOW())
      ON CONFLICT (user_id)
      DO UPDATE SET
        currency = EXCLUDED.currency,
        invoice_prefix = EXCLUDED.invoice_prefix,
        max_upload_size = EXCLUDED.max_upload_size,
        default_view_range = EXCLUDED.default_view_range,
        updated_at = NOW()
    `;

    await logSystemAction(
      `Updated User Preferences: Currency=${currency || "LKR"}, Prefix=${invoicePrefix || "INV"}, MaxUpload=${maxUploadSize || "5"}MB, DefaultRange=${defaultViewRange || "lifetime"}`
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("POST user preferences error:", error);
    return NextResponse.json({ success: false, error: "Failed to save preferences" }, { status: 500 });
  }
}
