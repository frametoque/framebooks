import crypto from "crypto";

export interface CryptoContext {
  tenantId: string | number;
  table: string;
  column: string;
  recordId?: string | number;
}

const DEFAULT_DEV_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const CURRENT_KEY_VERSION = "v1";

// Legacy table names kept as decryption AAD fallbacks for rows encrypted before the SaaS table rename
const LEGACY_TABLE_AAD_ALIASES: Record<string, string> = {
  clients: "admin_clients",
  users: "admin_users",
  incomes: "admin_incomes",
  expenses: "admin_expenses",
  inventory: "admin_inventory",
  quotations: "admin_quotations",
  scheduled_expenses: "admin_scheduled_expenses",
  transfers: "admin_transfers",
};

const MAX_CACHED_DEKS = 500;
const masterKeyCache = new Map<string, Buffer>();
const blindIndexKeyCache = new Map<string, Buffer>();
const tenantDekCache = new Map<string, Buffer>();

/**
 * Retrieves the 256-bit master key (KEK) from environment.
 * In development/test, provides a stable fallback if not explicitly configured.
 */
function getMasterKey(): Buffer {
  const envKey = process.env.APP_MASTER_KEY?.trim();
  if (process.env.NODE_ENV === "production" && (!envKey || envKey === DEFAULT_DEV_KEY)) {
    throw new Error("Critical Security Misconfiguration: APP_MASTER_KEY must be configured with a 32-byte hex secret in production.");
  }
  const keyToUse = envKey || DEFAULT_DEV_KEY;
  const cached = masterKeyCache.get(keyToUse);
  if (cached) return cached;

  const derived = /^[0-9a-fA-F]{64}$/.test(keyToUse)
    ? Buffer.from(keyToUse, "hex")
    : crypto.createHash("sha256").update(keyToUse).digest();

  if (masterKeyCache.size > 10) masterKeyCache.clear();
  masterKeyCache.set(keyToUse, derived);
  return derived;
}

/**
 * Retrieves or derives the blind index key used for exact match lookups.
 */
function getBlindIndexKey(): Buffer {
  const envKey = process.env.BLIND_INDEX_KEY?.trim() || "";
  const master = getMasterKey();
  const cacheId = `${envKey}|${master.toString("hex")}`;
  const cached = blindIndexKeyCache.get(cacheId);
  if (cached) return cached;

  let derived: Buffer;
  if (envKey && /^[0-9a-fA-F]{64}$/.test(envKey)) {
    derived = Buffer.from(envKey, "hex");
  } else {
    // Derive deterministically from Master Key using HKDF
    derived = Buffer.from(
      crypto.hkdfSync("sha256", master, "framebooks-blind-index-salt", "framebooks-blind-index-key-v1", 32)
    );
  }

  if (blindIndexKeyCache.size > 10) blindIndexKeyCache.clear();
  blindIndexKeyCache.set(cacheId, derived);
  return derived;
}

/**
 * Derives a dedicated 256-bit Data Encryption Key (DEK) isolated per tenant.
 * Uses HKDF-SHA256 to ensure Tenant A's key can never decrypt Tenant B's data.
 * Caches derived DEKs in memory per instance (never plaintext data).
 */
export function getTenantDek(tenantId: string | number): Buffer {
  const master = getMasterKey();
  const cacheKey = `${master.toString("hex")}:${tenantId}`;
  const cached = tenantDekCache.get(cacheKey);
  if (cached) return cached;

  const salt = Buffer.from(`tenant-${tenantId}`);
  const info = Buffer.from(`framebooks-dek-v1-${tenantId}`);
  const dek = Buffer.from(crypto.hkdfSync("sha256", master, salt, info, 32));

  if (tenantDekCache.size >= MAX_CACHED_DEKS) {
    const firstKey = tenantDekCache.keys().next().value;
    if (firstKey !== undefined) tenantDekCache.delete(firstKey);
  }
  tenantDekCache.set(cacheKey, dek);
  return dek;
}

/**
 * Builds canonical Associated Authenticated Data (AAD) for AES-256-GCM.
 * Cryptographically binds ciphertext to the specific tenant, table, column, and record.
 */
function buildAad(context: CryptoContext): Buffer {
  const record = context.recordId !== undefined && context.recordId !== null ? String(context.recordId) : "any";
  const canonical = `tenant:${context.tenantId}|table:${context.table}|col:${context.column}|id:${record}`;
  return Buffer.from(canonical, "utf8");
}

/**
 * Encrypts a sensitive string field using AES-256-GCM with unique random 96-bit nonce.
 *
 * @returns Formatted ciphertext string: `v1:<nonce-hex>:<ciphertext-hex>:<tag-hex>`
 */
export function encryptField(plaintext: string, context: CryptoContext): string {
  if (plaintext === null || plaintext === undefined) return plaintext;
  const rawText = String(plaintext);
  if (!rawText) return rawText;

  const dek = getTenantDek(context.tenantId);
  const iv = crypto.randomBytes(12); // 96-bit nonce
  const cipher = crypto.createCipheriv("aes-256-gcm", dek, iv);

  const aad = buildAad(context);
  cipher.setAAD(aad);

  const encrypted = Buffer.concat([cipher.update(rawText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${CURRENT_KEY_VERSION}:${iv.toString("hex")}:${encrypted.toString("hex")}:${tag.toString("hex")}`;
}

/**
 * Decrypts an encrypted field string with authentication validation.
 * Throws an error if ciphertext was tampered with or if tenant/table context does not match.
 */
export function decryptField(ciphertext: string, context: CryptoContext): string {
  if (!ciphertext || typeof ciphertext !== "string") return ciphertext;

  // Check if string follows standard encrypted format
  if (!ciphertext.startsWith(`${CURRENT_KEY_VERSION}:`)) {
    // Return unchanged if legacy unencrypted plaintext
    return ciphertext;
  }

  const parts = ciphertext.split(":");
  if (parts.length !== 4) {
    throw new Error("Invalid ciphertext payload format.");
  }

  const [, ivHex, encHex, tagHex] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const encryptedText = Buffer.from(encHex, "hex");
  const tag = Buffer.from(tagHex, "hex");

  const dek = getTenantDek(context.tenantId);

  const tryDecryptWithTable = (tableName: string): string => {
    const decipher = crypto.createDecipheriv("aes-256-gcm", dek, iv);
    const aad = buildAad({ ...context, table: tableName });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encryptedText), decipher.final()]);
    return decrypted.toString("utf8");
  };

  try {
    return tryDecryptWithTable(context.table);
  } catch {
    const legacyAlias = LEGACY_TABLE_AAD_ALIASES[context.table];
    if (legacyAlias) {
      try {
        return tryDecryptWithTable(legacyAlias);
      } catch {}
    }
    throw new Error(
      `Decryption failed for ${context.table}.${context.column}: Tampered ciphertext or wrong tenant/record context.`
    );
  }
}

/**
 * Computes an HMAC-SHA256 blind index for exact search on encrypted columns.
 * Normalizes values (lowercased, stripped of whitespace and non-alphanumeric separators)
 * and scopes to tenant.
 */
export function blindIndex(value: string, tenantId: string | number): string {
  if (!value) return "";
  const normalized = String(value)
    .trim()
    .toLowerCase()
    .replace(/[\s\-\(\)\.]+/g, "");

  const key = getBlindIndexKey();
  return crypto
    .createHmac("sha256", key)
    .update(`tenant:${tenantId}:${normalized}`)
    .digest("hex");
}

/**
 * Masks sensitive values for safe UI presentation (e.g. showing only last 4 digits).
 */
export function maskSensitive(value: string | null | undefined, type: "account" | "phone" | "tax" = "account"): string {
  if (!value) return "";
  const str = String(value).trim();
  if (str.length <= 4) return "••••";

  switch (type) {
    case "account":
      return `•••• •••• •••• ${str.slice(-4)}`;
    case "phone":
      return `•••••••${str.slice(-4)}`;
    case "tax":
      return `••••••${str.slice(-4)}`;
    default:
      return `••••${str.slice(-4)}`;
  }
}

function getDisplayTokenSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET?.trim() || process.env.APP_MASTER_KEY?.trim();
  if (process.env.NODE_ENV === "production" && !secret) {
    throw new Error("Critical Security Misconfiguration: NEXTAUTH_SECRET or APP_MASTER_KEY must be set in production.");
  }
  return secret || "fb_customer_display_dev_only_secret";
}

/**
 * Generates a tamper-proof cryptographically signed customer display token.
 * Valid for standalone customer-facing monitors/tablets (30-day default TTL).
 */
export function signCustomerDisplayToken(
  tenantId: number,
  counterId: number = 1,
  ttlSeconds: number = 30 * 24 * 60 * 60
): string {
  const secret = getDisplayTokenSecret();
  const iat = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    tenantId: Number(tenantId),
    counterId: Number(counterId || 1),
    iat,
    exp: iat + ttlSeconds,
  });
  const b64Payload = Buffer.from(payload, "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(b64Payload).digest("base64url");
  return `${b64Payload}.${sig}`;
}

/**
 * Verifies and decodes a customer display token.
 * Returns { tenantId, counterId } if valid and unexpired, or null if invalid or tampered.
 */
export function verifyCustomerDisplayToken(token: string): { tenantId: number; counterId: number } | null {
  try {
    if (!token || typeof token !== "string") return null;
    const parts = token.trim().split(".");
    if (parts.length !== 2) return null;
    const [b64Payload, sig] = parts;
    const secret = getDisplayTokenSecret();
    const expectedSig = crypto.createHmac("sha256", secret).update(b64Payload).digest("base64url");
    if (sig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(b64Payload, "base64url").toString("utf8"));
    if (!decoded.tenantId || isNaN(Number(decoded.tenantId))) return null;
    if (decoded.exp && Math.floor(Date.now() / 1000) > Number(decoded.exp)) {
      return null;
    }
    return {
      tenantId: Number(decoded.tenantId),
      counterId: Number(decoded.counterId || 1),
    };
  } catch {
    return null;
  }
}
