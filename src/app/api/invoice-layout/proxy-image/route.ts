import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

import { auth } from "@/lib/auth";
import { safeFetchExternalImage } from "@/lib/security/ssrf";
import { checkRateLimit } from "@/lib/security/rate-limit";

export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const rateCheck = checkRateLimit(req, { prefix: "layout-image-proxy", limit: 30, windowMs: 60 * 1000 });
  if (!rateCheck.allowed) {
    return new NextResponse("Rate limit exceeded for image proxy", {
      status: 429,
      headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
    });
  }

  const url = req.nextUrl.searchParams.get("url");
  if (!url) {
    return new NextResponse("Missing url query parameter", { status: 400 });
  }

  try {
    const res = await safeFetchExternalImage(url, {
      maxBytes: 5 * 1024 * 1024,
      userAgent: "Framebooks-Proxy/1.0",
    });

    if (!("buffer" in res)) {
      return new NextResponse(res.error, { status: res.status });
    }

    return new NextResponse(new Uint8Array(res.buffer), {
      status: 200,
      headers: {
        "Content-Type": res.contentType,
        "Cache-Control": "private, max-age=86400, stale-while-revalidate=604800",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err: any) {
    console.error("Image proxy error:", err);
    return new NextResponse("Failed to proxy image", { status: 500 });
  }
}
