/**
 * Shared binary magic-byte inspection and data-URL upload validation.
 * Rejects SVG, HTML, scripts, and disguised payloads regardless of file extension or client MIME.
 */

export interface DetectedFileType {
  ext: "png" | "jpg" | "gif" | "webp" | "pdf";
  mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "application/pdf";
}

export function detectSafeFileMagic(
  buffer: Buffer,
  options: { allowPdf?: boolean } = {}
): DetectedFileType | null {
  if (!buffer || buffer.length < 4) return null;

  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { ext: "png", mime: "image/png" };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (buffer.length >= 4 && buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return { ext: "gif", mime: "image/gif" };
  }
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return { ext: "webp", mime: "image/webp" };
  }
  if (
    options.allowPdf &&
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return { ext: "pdf", mime: "application/pdf" };
  }

  return null;
}

export function decodeAndValidateBase64Upload(
  dataUrl: string,
  options: { allowPdf?: boolean; maxBytes?: number } = {}
): { buffer: Buffer; detected: DetectedFileType } {
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) {
    throw new Error("Invalid upload format: base64 data URL required.");
  }

  const matches = dataUrl.match(/^data:([a-zA-Z0-9.+/-]+);base64,(.+)$/);
  if (!matches) {
    throw new Error("Malformed base64 data URL.");
  }

  const declaredMime = matches[1].toLowerCase();
  if (declaredMime.includes("svg") || declaredMime.includes("html") || declaredMime.includes("xml")) {
    throw new Error("SVG, HTML, and XML uploads are prohibited.");
  }

  const buffer = Buffer.from(matches[2], "base64");
  if (buffer.length === 0 || buffer.length > maxBytes) {
    throw new Error(`File size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))}MB.`);
  }

  const detected = detectSafeFileMagic(buffer, { allowPdf: options.allowPdf });
  if (!detected) {
    throw new Error("Unsupported or unrecognized file signature.");
  }

  return { buffer, detected };
}
