import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "@netlify/functions";

export const REFRESH_COOKIE_NAME = "junhouse_rt";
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
  cookieKey: Buffer;
  allowedEmails: string[];
}

export function getOAuthEnvConfig(): OAuthEnvConfig | null {
  const clientId = (Netlify.env.get("GOOGLE_CLIENT_ID") || "").trim();
  const clientSecret = (Netlify.env.get("GOOGLE_CLIENT_SECRET") || "").trim();
  if (!clientId || !clientSecret) return null;

  const rawCookieSecret = (Netlify.env.get("AUTH_COOKIE_SECRET") || "").trim() || clientSecret;
  const cookieKey = createHash("sha256").update(rawCookieSecret, "utf8").digest();

  const rawAllowed = (Netlify.env.get("ALLOWED_EMAILS") || "").trim();
  const allowedEmails = rawAllowed
    ? rawAllowed
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [];

  return { clientId, clientSecret, cookieKey, allowedEmails };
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
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function isHttpsRequest(req: Request): boolean {
  const url = new URL(req.url);
  if (url.protocol === "https:") return true;
  const proto = req.headers.get("x-forwarded-proto") || "";
  return proto.toLowerCase() === "https";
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

export function setCookieOptions(req: Request, maxAge: number) {
  return {
    path: "/",
    httpOnly: true,
    secure: isHttpsRequest(req),
    sameSite: "Lax" as const,
    maxAge,
  };
}
