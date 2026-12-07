import crypto from "crypto";

interface R2Config {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBase: string;
}

function getR2Config(): R2Config {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const endpoint = (
    process.env.R2_S3_API ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "")
  ).replace(/\/$/, "");

  if (!accessKeyId || !secretAccessKey || !endpoint) {
    throw new Error(
      "Cloudflare R2 is not configured. Missing R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, or endpoint."
    );
  }

  return {
    endpoint,
    accessKeyId,
    secretAccessKey,
    bucket: getR2BucketName(),
    publicBase: getR2PublicUrl(),
  };
}

export function getR2BucketName(): string {
  const bucket = process.env.R2_BUCKET_NAME;
  if (!bucket) {
    throw new Error("Missing R2_BUCKET_NAME environment variable.");
  }
  return bucket;
}

export function getR2PublicUrl(): string {
  const url = process.env.R2_PUBLIC_URL;
  if (!url) {
    throw new Error("Missing R2_PUBLIC_URL environment variable.");
  }
  return url.replace(/\/$/, "");
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

function sha256Hex(data: Buffer | Uint8Array | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

const EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/**
 * Issues an AWS SigV4-signed HTTP request to Cloudflare R2's S3-compatible API
 * without bundling @aws-sdk/client-s3 or @smithy/* into serverless functions.
 */
async function signedR2Request({
  method,
  config,
  key,
  query,
  body,
  contentType,
}: {
  method: "GET" | "PUT" | "DELETE";
  config: R2Config;
  key?: string;
  query?: Record<string, string>;
  body?: Buffer | Uint8Array;
  contentType?: string;
}): Promise<Response> {
  const baseUrl = new URL(config.endpoint);
  const encodedKey = key
    ? key
        .split("/")
        .filter((s) => s.length > 0)
        .map(encodeRfc3986)
        .join("/")
    : "";
  const basePath = baseUrl.pathname.replace(/\/$/, "");
  const canonicalUri = `${basePath}/${encodeRfc3986(config.bucket)}${encodedKey ? `/${encodedKey}` : ""}`;

  const canonicalQuery = query
    ? Object.keys(query)
        .sort()
        .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(query[k])}`)
        .join("&")
    : "";

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "auto";
  const service = "s3";

  const payloadHash = body ? sha256Hex(body) : EMPTY_SHA256;
  const host = baseUrl.host;

  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const requestUrl = `${baseUrl.origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ""}`;
  const headers: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: authorization,
  };
  if (contentType) {
    headers["Content-Type"] = contentType;
  }

  return fetch(requestUrl, {
    method,
    headers,
    body: body ? (Buffer.from(body) as unknown as BodyInit) : undefined,
    signal: AbortSignal.timeout(15000),
  });
}

export type StorageFolder =
  | "logos"
  | "receipts/income"
  | "receipts/expenses"
  | "payment-slips"
  | "subscriptions"
  | "inventory"
  | string;

export interface UploadOptions {
  file: File | Blob | Buffer | Uint8Array;
  fileName?: string;
  folder?: StorageFolder;
  contentType?: string;
  customKey?: string;
}

export interface UploadResult {
  url: string;
  key: string;
}

/**
 * Uploads a file/buffer to Cloudflare R2 under an organized folder structure.
 */
export async function uploadToR2({
  file,
  fileName,
  folder,
  contentType,
  customKey,
}: UploadOptions): Promise<UploadResult> {
  const config = getR2Config();

  let body: Buffer | Uint8Array;
  let resolvedContentType = contentType;

  if (file instanceof File || file instanceof Blob) {
    const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new Error("File exceeds maximum upload size of 15MB");
    }

    const arrayBuffer = await file.arrayBuffer();
    body = Buffer.from(arrayBuffer);
    if (!resolvedContentType && "type" in file && file.type) {
      resolvedContentType = file.type;
    }
  } else if (Buffer.isBuffer(file) || file instanceof Uint8Array) {
    if (file.length > 15 * 1024 * 1024) {
      throw new Error("Buffer exceeds maximum upload size of 15MB");
    }
    body = file;
  } else {
    throw new Error("Unsupported file type for upload");
  }

  // Construct the object key and validate extension unconditionally (even for customKey)
  const DANGEROUS_EXTENSIONS = ["html", "htm", "xhtml", "svg", "svgz", "js", "mjs", "cjs", "php", "sh", "exe", "bat", "cmd", "vbs", "xml", "swf"];
  let key: string;
  if (customKey) {
    const cleanCustom = customKey.replace(/^\/+/, "").replace(/\.\./g, "");
    const customExt = cleanCustom.split(".").pop()?.toLowerCase();
    if (customExt && DANGEROUS_EXTENSIONS.includes(customExt)) {
      throw new Error(`File extension '.${customExt}' is restricted for security.`);
    }
    key = cleanCustom;
  } else {
    const ext = (fileName || "").split(".").pop()?.toLowerCase();
    if (ext && DANGEROUS_EXTENSIONS.includes(ext)) {
      throw new Error(`File extension '.${ext}' is restricted for security.`);
    }

    const safeName = (fileName || `upload-${Date.now()}`)
      .replace(/[^a-zA-Z0-9.-]/g, "_")
      .replace(/_+/g, "_");
    const cleanFolder = (folder || "uploads").replace(/^\/+|\/+$/g, "");
    key = `${cleanFolder}/${safeName}`;
  }

  // Fallback content type if not provided
  if (!resolvedContentType) {
    const ext = key.split(".").pop()?.toLowerCase();
    switch (ext) {
      case "png":
        resolvedContentType = "image/png";
        break;
      case "jpg":
      case "jpeg":
        resolvedContentType = "image/jpeg";
        break;
      case "webp":
        resolvedContentType = "image/webp";
        break;
      case "gif":
        resolvedContentType = "image/gif";
        break;
      case "pdf":
        resolvedContentType = "application/pdf";
        break;
      default:
        resolvedContentType = "application/octet-stream";
    }
  }

  const res = await signedR2Request({
    method: "PUT",
    config,
    key,
    body,
    contentType: resolvedContentType,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`R2 upload failed (${res.status}): ${errText || res.statusText}`);
  }

  return {
    url: `${config.publicBase}/${key}`,
    key,
  };
}

/**
 * Deletes an object from Cloudflare R2 by key or full public URL.
 */
export async function deleteFromR2(urlOrKey: string): Promise<boolean> {
  if (!urlOrKey) return false;

  try {
    const config = getR2Config();
    let key = urlOrKey;

    if (urlOrKey.startsWith("http://") || urlOrKey.startsWith("https://")) {
      if (urlOrKey.startsWith(config.publicBase)) {
        key = urlOrKey.slice(config.publicBase.length).replace(/^\/+/, "");
      } else {
        try {
          const parsed = new URL(urlOrKey);
          key = parsed.pathname.replace(/^\/+/, "");
        } catch {
          // ignore
        }
      }
    }

    key = key.replace(/^\/+/, "");
    if (!key) return false;

    const res = await signedR2Request({
      method: "DELETE",
      config,
      key,
    });

    if (!res.ok && res.status !== 404) {
      console.warn("Failed to delete object from R2:", urlOrKey, res.status);
      return false;
    }

    return true;
  } catch (err) {
    console.warn("Failed to delete object from R2:", urlOrKey, err);
    return false;
  }
}

/**
 * Checks R2 bucket connectivity/health.
 */
export async function checkR2Health(): Promise<boolean> {
  try {
    const config = getR2Config();
    const res = await signedR2Request({
      method: "GET",
      config,
      query: {
        "list-type": "2",
        "max-keys": "1",
      },
    });
    return res.ok;
  } catch (err) {
    console.error("R2 health check failed:", err);
    return false;
  }
}
