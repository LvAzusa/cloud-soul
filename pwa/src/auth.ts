export interface AuthEnv {
  APP_PASSWORD?: string;
}

const SESSION_COOKIE = "cs_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const SESSION_SCOPE = "cloud-soul-pwa-session-v1";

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
    out[key] = decodeURIComponent(val);
  }
  return out;
}

export function isAuthEnabled(env: AuthEnv): boolean {
  return Boolean(env.APP_PASSWORD && env.APP_PASSWORD.trim().length > 0);
}

export async function verifyPassword(input: string, env: AuthEnv): Promise<boolean> {
  if (!isAuthEnabled(env)) return true;
  const expected = env.APP_PASSWORD!.trim();
  const [a, b] = await Promise.all([sha256Bytes(input), sha256Bytes(expected)]);
  return timingSafeEqual(a, b);
}

export async function createSessionCookie(request: Request, env: AuthEnv): Promise<string> {
  const secret = env.APP_PASSWORD!.trim();
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const payload = `v1.${exp}`;
  const sig = await hmacSign(secret, payload);
  const token = `${payload}.${toBase64Url(sig)}`;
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

export async function isRequestAuthenticated(request: Request, env: AuthEnv): Promise<boolean> {
  if (!isAuthEnabled(env)) return true;
  const secret = env.APP_PASSWORD!.trim();

  // 1. Optional Bearer token support for scripts / shortcuts
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const candidate = authHeader.slice(7).trim();
    if (await verifyPassword(candidate, env)) {
      return true;
    }
  }

  // 2. Signed HttpOnly session cookie
  const cookies = parseCookies(request.headers.get("cookie"));
  const token = cookies[SESSION_COOKIE];
  if (!token) return false;

  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }

  const providedSig = fromBase64Url(parts[2]);
  if (!providedSig) return false;
  const expectedSig = await hmacSign(secret, `${parts[0]}.${parts[1]}`);
  return timingSafeEqual(providedSig, expectedSig);
}
