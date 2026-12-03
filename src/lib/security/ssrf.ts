import dns from "dns/promises";
import net from "net";

/**
 * Checks whether an IP address belongs to private, loopback, link-local, or cloud metadata ranges.
 */
export function isPrivateOrReservedIP(ip: string): boolean {
  if (!net.isIP(ip)) return true;

  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) return true;

    // 0.0.0.0/8 (Current network)
    if (parts[0] === 0) return true;
    // 127.0.0.0/8 (Loopback)
    if (parts[0] === 127) return true;
    // 10.0.0.0/8 (Private)
    if (parts[0] === 10) return true;
    // 172.16.0.0/12 (Private: 172.16.0.0 - 172.31.255.255)
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    // 192.168.0.0/16 (Private)
    if (parts[0] === 192 && parts[1] === 168) return true;
    // 169.254.0.0/16 (Link-local & AWS/Cloud metadata 169.254.169.254)
    if (parts[0] === 169 && parts[1] === 254) return true;
    // 100.64.0.0/10 (Carrier-grade NAT)
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    // 224.0.0.0/4 (Multicast) & 240.0.0.0/4 (Reserved)
    if (parts[0] >= 224) return true;

    return false;
  }

  // IPv6
  const normalized = ip.toLowerCase();
  // Loopback ::1
  if (normalized === "::1" || normalized === "0000:0000:0000:0000:0000:0000:0000:0001") return true;
  // Unspecified ::
  if (normalized === "::" || normalized === "0000:0000:0000:0000:0000:0000:0000:0000") return true;
  // IPv4-mapped IPv6 (::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (normalized.startsWith("::ffff:")) {
    const rest = normalized.slice(7);
    if (net.isIPv4(rest)) return isPrivateOrReservedIP(rest);
    const hexParts = rest.split(":");
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!isNaN(hi) && !isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIP(ipv4);
      }
    }
    return true;
  }
  // Unique local addresses (fc00::/7), link-local (fe80::/10), multicast (ff00::/8), 6to4 (2002::/16), Teredo (2001:0::/32)
  if (
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("ff") ||
    normalized.startsWith("2002:") ||
    normalized.startsWith("2001:0:") ||
    normalized.startsWith("2001::")
  ) {
    return true;
  }
  if (normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb")) return true;

  return false;
}

/**
 * Validates a target URL against SSRF attacks:
 * 1. Must be http: or https:
 * 2. Hostname must not resolve to private, loopback, or cloud metadata IP
 */
export async function validateSafeUrl(urlStr: string): Promise<{ safe: boolean; error?: string; url?: URL }> {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { safe: false, error: "Only HTTP and HTTPS protocols are permitted." };
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

    // Disallow obvious local hostnames
    if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
      return { safe: false, error: "Access to local or internal hostnames is prohibited." };
    }

    // Direct IP check
    if (net.isIP(hostname)) {
      if (isPrivateOrReservedIP(hostname)) {
        return { safe: false, error: "Access to private or reserved IP addresses is prohibited." };
      }
      return { safe: true, url: parsed };
    }

    // Resolve DNS and check resulting IP
    try {
      const lookupResult = await dns.lookup(hostname, { all: true });
      for (const entry of lookupResult) {
        if (isPrivateOrReservedIP(entry.address)) {
          return { safe: false, error: "Destination resolves to a prohibited private or internal IP address." };
        }
      }
    } catch {
      return { safe: false, error: "Could not resolve hostname." };
    }

    return { safe: true, url: parsed };
  } catch {
    return { safe: false, error: "Invalid URL format." };
  }
}

/**
 * Fetches an external image safely with SSRF validation on every redirect hop (max 3)
 * and binary magic-byte verification (disallowing SVG/HTML/arbitrary content).
 */
export async function safeFetchExternalImage(
  initialUrl: string,
  options: { maxBytes?: number; timeoutMs?: number; userAgent?: string } = {}
): Promise<
  | { ok: true; buffer: Buffer; contentType: string }
  | { ok: false; status: number; error: string }
> {
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 10000;
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= 3; hop++) {
    const ssrfCheck = await validateSafeUrl(currentUrl);
    if (!ssrfCheck.safe) {
      return { ok: false, status: 400, error: ssrfCheck.error || "Prohibited destination URL" };
    }

    const res = await fetch(currentUrl, {
      redirect: "manual",
      cache: "no-store",
      headers: {
        "User-Agent": options.userAgent || "Framebooks-ImageProxy/1.0",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location || hop === 3) {
        return { ok: false, status: 400, error: "Too many redirects or invalid redirect target." };
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!res.ok) {
      return { ok: false, status: res.status, error: `Upstream failed with status ${res.status}` };
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase().split(";")[0].trim();
    const allowedTypes = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"];
    if (!allowedTypes.includes(contentType)) {
      return { ok: false, status: 400, error: "Only standard raster images (PNG, JPEG, WebP, GIF) are allowed" };
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > maxBytes) {
      return { ok: false, status: 400, error: `Image exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))}MB` };
    }

    const { detectSafeFileMagic } = await import("./upload");
    const detected = detectSafeFileMagic(buffer, { allowPdf: false });
    if (!detected) {
      return { ok: false, status: 400, error: "Invalid image signature." };
    }

    return { ok: true, buffer, contentType: detected.mime };
  }

  return { ok: false, status: 400, error: "Redirect limit exceeded." };
}
