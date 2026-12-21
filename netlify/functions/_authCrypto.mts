import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "@netlify/functions";

export const REFRESH_COOKIE_NAME = "junhouse_rt";
export const STATE_COOKIE_NAME = "junhouse_oauth_state";
export const REFRESH_COOKIE_MAX_AGE = 180 * 24 * 60 * 60; // 180 days

export const GOOGLE_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/userinfo.email",
].join(" ");

export interface OAuthEnvConfig {
  clientId: string;
  clientSecret: string;
  encKey: Buffer;
  hmacKey: Buffer;
  allowedEmails: string[];
}

export function getOAuthEnvConfig(): OAuthEnvConfig | null {
  const clientId = (Netlify.env.get("GOOGLE_CLIENT_ID") || "").trim();
  const clientSecret = (Netlify.env.get("GOOGLE_CLIENT_SECRET") || "").trim();
  if (!clientId || !clientSecret) return null;

  const rawCookieSecret = (Netlify.env.get("AUTH_COOKIE_SECRET") || "").trim() || clientSecret;
  const encKey = createHash("sha256").update(`enc:${rawCookieSecret}`, "utf8").digest();
  const hmacKey = createHash("sha256").update(`hmac:${rawCookieSecret}`, "utf8").digest();

  const rawAllowed = (Netlify.env.get("ALLOWED_EMAILS") || Netlify.env.get("ALLOWED_RECEIPT_EMAILS") || "").trim();
  const allowedEmails = rawAllowed
    ? rawAllowed
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [];

  return { clientId, clientSecret, encKey, hmacKey, allowedEmails };
}

export function getOrigin(req: Request, context: Context): string {
  const siteUrl = (context.site?.url || "").trim().replace(/\/+$/, "");
  if (siteUrl) return siteUrl;
  return new URL(req.url).origin;
}

export function encryptToken(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptToken(payload: string, key: Buffer): string | null {
  try {
    const parts = payload.split(".");
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], "base64url");
    const tag = Buffer.from(parts[1], "base64url");
    const encrypted = Buffer.from(parts[2], "base64url");
    if (iv.length !== 12 || tag.length !== 16 || encrypted.length === 0) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export interface SessionCookiePayload {
  rt: string;
  email: string;
}

export function encryptSessionPayload(data: SessionCookiePayload, key: Buffer): string {
  return encryptToken(JSON.stringify({ rt: data.rt, email: (data.email || "").trim().toLowerCase() }), key);
}

export function decryptSessionPayload(sealed: string, key: Buffer): SessionCookiePayload | null {
  const plain = decryptToken(sealed, key);
  if (!plain) return null;
  try {
    const parsed = JSON.parse(plain) as Partial<SessionCookiePayload>;
    if (parsed && typeof parsed.rt === "string" && parsed.rt) {
      return {
        rt: parsed.rt,
        email: typeof parsed.email === "string" ? parsed.email.trim().toLowerCase() : "",
      };
    }
  } catch {
    // Legacy format: plain refresh_token string
  }
  return { rt: plain, email: "" };
}

export function isHttpsRequest(req: Request): boolean {
  const url = new URL(req.url);
  if (url.protocol === "https:") return true;
  const proto = (req.headers.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();
  return proto === "https";
}

export function verifySameOriginPost(req: Request, context: Context): boolean {
  const fetchSite = (req.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }
  const reqOrigin = (req.headers.get("origin") || "").trim();
  if (reqOrigin) {
    const expected = getOrigin(req, context);
    if (reqOrigin !== expected) return false;
  }
  return true;
}

export function safeTimingEqual(aStr: string, bStr: string): boolean {
  const a = Buffer.from(aStr, "utf8");
  const b = Buffer.from(bStr, "utf8");
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function createSignedState(key: Buffer): string {
  const ts = Math.floor(Date.now() / 1000).toString(36);
  const nonce = randomBytes(16).toString("base64url");
  const payload = `${ts}.${nonce}`;
  const sig = createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySignedState(state: string, key: Buffer, maxAgeSec = 600): boolean {
  try {
    const parts = state.split(".");
    if (parts.length !== 3) return false;
    const [tsStr, nonce, sig] = parts;
    if (!tsStr || !nonce || !sig) return false;
    const ts = Number.parseInt(tsStr, 36);
    if (!Number.isFinite(ts)) return false;
    const age = Math.floor(Date.now() / 1000) - ts;
    if (age < -60 || age > maxAgeSec) return false;
    const expected = createHmac("sha256", key).update(`${tsStr}.${nonce}`).digest("base64url");
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function deleteCookieOptions(req: Request) {
  return {
    name: REFRESH_COOKIE_NAME,
    path: "/",
    httpOnly: true,
    secure: isHttpsRequest(req),
    sameSite: "Lax" as const,
  };
}

export function setCookieOptions(req: Request, maxAge: number) {
  return {
    path: "/",
    httpOnly: true,
    secure: isHttpsRequest(req),
    sameSite: "Lax" as const,
    maxAge,
  };
}

const ALLOWED_CORS_ORIGINS = new Set([
  "https://pokeman-syncapp.netlify.app",
  "https://burgerting.github.io",
  "capacitor://localhost",
  "https://localhost",
  "http://localhost",
]);

export function isAllowedCorsOrigin(origin: string | null): boolean {
  if (!origin) return true;
  if (ALLOWED_CORS_ORIGINS.has(origin.toLowerCase())) return true;
  return /^http:\/\/localhost(:\d+)?$/i.test(origin);
}

export function buildCorsHeaders(origin: string | null): Record<string, string> {
  const allowOrigin = origin && isAllowedCorsOrigin(origin) ? origin : "https://pokeman-syncapp.netlify.app";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
    "Cache-Control": "no-store",
  };
}

export function getEnvVar(name: string): string {
  return (Netlify.env.get(name) || process.env[name] || "").trim();
}

export async function verifyGoogleBearerAuth(
  req: Request,
  corsHeaders: Record<string, string>,
  forbiddenMessage: string
): Promise<{ ok: true; email: string } | { ok: false; response: Response }> {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return {
      ok: false,
      response: Response.json({ ok: false, error: "缺少登入驗證權杖" }, { status: 401, headers: corsHeaders }),
    };
  }

  let verifiedEmail = "";
  let emailVerified = false;
  let tokenAud = "";
  let tokenValid = false;

  try {
    const [userRes, infoRes] = await Promise.all([
      fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        signal: AbortSignal.timeout(7000),
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => null),
      fetch("https://oauth2.googleapis.com/tokeninfo", {
        method: "POST",
        signal: AbortSignal.timeout(7000),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ access_token: token }),
      }).catch(() => null),
    ]);

    if (userRes && userRes.ok) {
      const userInfo = (await userRes.json()) as { email?: string; email_verified?: boolean };
      verifiedEmail = (userInfo.email || "").trim().toLowerCase();
      emailVerified = userInfo.email_verified !== false;
      tokenValid = true;
    }

    if (infoRes && infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string; email_verified?: string | boolean; aud?: string; azp?: string };
      if (!verifiedEmail && info.email) {
        verifiedEmail = info.email.trim().toLowerCase();
        emailVerified = info.email_verified !== false && info.email_verified !== "false";
      }
      tokenAud = (info.aud || info.azp || "").trim();
      tokenValid = true;
    }
  } catch {
    return {
      ok: false,
      response: Response.json({ ok: false, error: "無法驗證 Google 登入狀態" }, { status: 401, headers: corsHeaders }),
    };
  }

  if (!tokenValid) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Google 登入已逾時，請重新授權後再試" },
        { status: 401, headers: corsHeaders }
      ),
    };
  }

  const allowedClients = [getEnvVar("GOOGLE_CLIENT_ID"), getEnvVar("GOOGLE_ANDROID_CLIENT_ID")].filter(Boolean);
  if (allowedClients.length === 0 || !tokenAud || !allowedClients.includes(tokenAud)) {
    return {
      ok: false,
      response: Response.json({ ok: false, error: forbiddenMessage }, { status: 403, headers: corsHeaders }),
    };
  }

  const allowListRaw = getEnvVar("ALLOWED_EMAILS") || getEnvVar("ALLOWED_RECEIPT_EMAILS");
  if (allowListRaw) {
    const allowedEmails = new Set(
      allowListRaw
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    );
    if (!verifiedEmail || !emailVerified || !allowedEmails.has(verifiedEmail)) {
      return {
        ok: false,
        response: Response.json({ ok: false, error: forbiddenMessage }, { status: 403, headers: corsHeaders }),
      };
    }
  }

  return { ok: true, email: verifiedEmail };
}
