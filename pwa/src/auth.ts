import {
  loadRuntimeConfig,
  type PwaRuntimeConfig,
  type ResolvedRuntimeConfig,
  type RuntimeConfigEnv
} from "./config.ts";

export type AuthEnv = RuntimeConfigEnv;

const SESSION_COOKIE = "cs_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const SESSION_SCOPE = "cloud-soul-pwa-session-v1";
const SESSION_TOKEN_PREFIX = "cs1";
const PWA_PASSWORD_HASH_PREFIX = "cloud-soul-pwa-pw-v1:";
const FALLBACK_SESSION_SECRET = "cloud-soul-pwa-insecure-session-secret";

const encoder = new TextEncoder();

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return new Uint8Array(digest);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[a-f0-9]+$/i.test(hex) || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function hmacSign(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`${SESSION_SCOPE}:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(sig);
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function sessionSecret(env: AuthEnv): string {
  return (
    (env.PWA_CONFIG_KEY || "").trim() ||
    (env.APP_PASSWORD || "").trim() ||
    FALLBACK_SESSION_SECRET
  );
}

function normalizeAuthVersion(config: PwaRuntimeConfig): number {
  const version = config.auth.authVersion;
  return typeof version === "number" && Number.isInteger(version) && version >= 1 ? version : 1;
}

/** `SHA-256(utf8("cloud-soul-pwa-pw-v1:" + passwordSalt + ":" + password.trim()))` hex. */
export async function hashPwaPassword(password: string, passwordSalt: string): Promise<string> {
  return bytesToHex(
    await sha256Bytes(`${PWA_PASSWORD_HASH_PREFIX}${passwordSalt}:${String(password ?? "").trim()}`)
  );
}

/** Timing-safe verification against the desktop-generated salted password hash. */
export async function verifyPwaPasswordHash(
  password: string,
  passwordSalt: string,
  passwordHash: string
): Promise<boolean> {
  if (!passwordSalt || typeof passwordHash !== "string" || !/^[a-f0-9]{64}$/i.test(passwordHash)) {
    return false;
  }
  const expected = hexToBytes(passwordHash);
  if (!expected) return false;
  const actual = hexToBytes(await hashPwaPassword(password, passwordSalt));
  if (!actual) return false;
  return timingSafeEqual(actual, expected);
}

async function verifyEnvPassword(input: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256Bytes(input), sha256Bytes(expected.trim())]);
  return timingSafeEqual(a, b);
}

function hasR2PasswordHash(config: PwaRuntimeConfig): boolean {
  return Boolean(config.auth.passwordSalt && config.auth.passwordHash);
}

/** Whether the effective config requires a login password. */
export async function isAuthEnabled(env: AuthEnv): Promise<boolean> {
  const resolved = await loadRuntimeConfig(env);
  return resolved.config.auth.enabled === true;
}

/**
 * Verify a login password (or Bearer token). R2 configs use the salted hash contract;
 * the legacy `.dev.vars` APP_PASSWORD keeps working unchanged when no R2 hash exists.
 */
export async function verifyPassword(
  input: string,
  env: AuthEnv,
  preloaded?: ResolvedRuntimeConfig
): Promise<boolean> {
  const resolved = preloaded ?? (await loadRuntimeConfig(env));
  const config = resolved.config;
  if (config.auth.enabled !== true) return true;
  if (hasR2PasswordHash(config)) {
    return verifyPwaPasswordHash(
      input,
      config.auth.passwordSalt!,
      config.auth.passwordHash!
    );
  }
  const envPassword = (env.APP_PASSWORD || "").trim();
  if (envPassword) {
    return verifyEnvPassword(input, envPassword);
  }
  // Auth is required but no verifiable credential exists → fail closed.
  return false;
}

export async function createSessionCookie(
  request: Request,
  env: AuthEnv,
  preloaded?: ResolvedRuntimeConfig
): Promise<string> {
  const resolved = preloaded ?? (await loadRuntimeConfig(env));
  const authVersion = normalizeAuthVersion(resolved.config);
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const payloadJson = JSON.stringify({ v: authVersion, exp });
  const payloadB64 = toBase64Url(encoder.encode(payloadJson));
  const signedPart = `${SESSION_TOKEN_PREFIX}.${payloadB64}`;
  const sig = await hmacSign(sessionSecret(env), signedPart);
  const token = `${signedPart}.${toBase64Url(sig)}`;
  const isHttps = new URL(request.url).protocol === "https:";

  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    isHttps ? "Secure" : ""
  ]
    .filter(Boolean)
    .join("; ");
}

export function clearSessionCookie(request: Request): string {
  const isHttps = new URL(request.url).protocol === "https:";
  return [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    isHttps ? "Secure" : ""
  ]
    .filter(Boolean)
    .join("; ");
}

export type SessionCheck =
  | { ok: true }
  | { ok: false; reason: "malformed" | "expired" | "bad_signature" | "version_mismatch" };

/**
 * Validate a signed session token against the supplied runtime config.
 * Token format: `cs1.<base64url(JSON{v,exp})>.<base64url(hmac-sha256)>`.
 */
export async function verifySessionToken(
  token: string,
  env: AuthEnv,
  resolved: ResolvedRuntimeConfig
): Promise<SessionCheck> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== SESSION_TOKEN_PREFIX) {
    return { ok: false, reason: "malformed" };
  }
  const payloadBytes = fromBase64Url(parts[1]);
  const providedSig = fromBase64Url(parts[2]);
  if (!payloadBytes || !providedSig) {
    return { ok: false, reason: "malformed" };
  }

  const expectedSig = await hmacSign(sessionSecret(env), `${parts[0]}.${parts[1]}`);
  if (!timingSafeEqual(providedSig, expectedSig)) {
    return { ok: false, reason: "bad_signature" };
  }

  let payload: { v?: unknown; exp?: unknown };
  try {
    payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as { v?: unknown; exp?: unknown };
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const exp = typeof payload.exp === "number" ? payload.exp : NaN;
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return { ok: false, reason: "expired" };
  }
  const version = typeof payload.v === "number" ? payload.v : NaN;
  if (!Number.isInteger(version) || version < 1) {
    return { ok: false, reason: "malformed" };
  }
  if (version !== normalizeAuthVersion(resolved.config)) {
    return { ok: false, reason: "version_mismatch" };
  }
  return { ok: true };
}

/**
 * Authenticate a request using the effective runtime config.
 *
 * Sessions embed `v: authVersion`. If the token's version differs from the cached effective
 * config (password change / "一键全员下线" bumped authVersion), we force-refresh the R2
 * runtime config once and re-check; a still-mismatched token is rejected with 401.
 */
export async function isRequestAuthenticated(request: Request, env: AuthEnv): Promise<boolean> {
  let resolved = await loadRuntimeConfig(env);
  if (resolved.config.auth.enabled !== true) return true;

  // 1. Optional Bearer token support for scripts / shortcuts
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const candidate = authHeader.slice(7).trim();
    if (await verifyPassword(candidate, env, resolved)) {
      return true;
    }
  }

  // 2. Signed HttpOnly session cookie
  const cookies = parseCookies(request.headers.get("cookie"));
  const token = cookies[SESSION_COOKIE];
  if (!token) return false;

  let check = await verifySessionToken(token, env, resolved);
  if (check.ok) return true;
  if (!check.ok && check.reason === "version_mismatch") {
    // Force-refresh R2 config once to pick up password changes / remote logout.
    resolved = await loadRuntimeConfig(env, { forceRefresh: true });
    check = await verifySessionToken(token, env, resolved);
    return check.ok;
  }
  return false;
}
