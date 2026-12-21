import type { Config, Context } from "@netlify/functions";
import {
  REFRESH_COOKIE_MAX_AGE,
  REFRESH_COOKIE_NAME,
  STATE_COOKIE_NAME,
  decryptSessionPayload,
  deleteCookieOptions,
  encryptSessionPayload,
  getOAuthEnvConfig,
  getOrigin,
  isHttpsRequest,
  safeTimingEqual,
  setCookieOptions,
  verifySignedState,
} from "./_authCrypto.mts";

export default async (req: Request, context: Context) => {
  const cfg = getOAuthEnvConfig();
  const origin = getOrigin(req, context);
  if (!cfg) {
    return Response.redirect(`${origin}/#web_auth=error&reason=not_configured`, 302);
  }

  const reqUrl = new URL(req.url);
  const errorParam = (reqUrl.searchParams.get("error") || "").slice(0, 64);
  if (errorParam) {
    context.cookies.delete({ name: STATE_COOKIE_NAME, path: "/", httpOnly: true, secure: isHttpsRequest(req), sameSite: "Lax" });
    return Response.redirect(`${origin}/#web_auth=error&reason=${encodeURIComponent(errorParam)}`, 302);
  }

  const code = reqUrl.searchParams.get("code") || "";
  const state = reqUrl.searchParams.get("state") || "";
  const stateCookieRaw = context.cookies.get(STATE_COOKIE_NAME) || "";
  const [cookieState, retryMarker] = stateCookieRaw.split("|");
  context.cookies.delete({ name: STATE_COOKIE_NAME, path: "/", httpOnly: true, secure: isHttpsRequest(req), sameSite: "Lax" });

  if (!code || !state || !cookieState || !safeTimingEqual(state, cookieState) || !verifySignedState(state, cfg.hmacKey)) {
    return Response.redirect(`${origin}/#web_auth=error&reason=invalid_state`, 302);
  }

  let tokenRes: Response;
  try {
    const redirectUri = `${origin}/api/auth/callback`;
    tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });
  } catch {
    return Response.redirect(`${origin}/#web_auth=error&reason=token_exchange_timeout`, 302);
  }

  if (!tokenRes.ok) {
    let errCode = String(tokenRes.status);
    try {
      const errJson = (await tokenRes.json()) as { error?: string };
      if (errJson?.error) errCode = errJson.error;
    } catch {
      // ignore parse errors
    }
    return Response.redirect(
      `${origin}/#web_auth=error&reason=${encodeURIComponent(`token_exchange_failed_${errCode}`)}`,
      302
    );
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
  };

  if (!tokenData.access_token) {
    return Response.redirect(`${origin}/#web_auth=error&reason=missing_access_token`, 302);
  }

  let email = "";
  let emailVerified = false;
  try {
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string; email_verified?: boolean };
      email = (info.email || "").trim().toLowerCase();
      emailVerified = info.email_verified !== false;
    }
  } catch {
    return Response.redirect(`${origin}/#web_auth=error&reason=userinfo_failed`, 302);
  }

  if (cfg.allowedEmails.length === 0 || !email || !emailVerified || !cfg.allowedEmails.includes(email)) {
    context.cookies.delete(deleteCookieOptions(req));
    return Response.redirect(`${origin}/#web_auth=error&reason=forbidden_email`, 302);
  }

  if (tokenData.refresh_token) {
    const sealed = encryptSessionPayload({ rt: tokenData.refresh_token, email }, cfg.encKey);
    context.cookies.set({
      name: REFRESH_COOKIE_NAME,
      value: sealed,
      ...setCookieOptions(req, REFRESH_COOKIE_MAX_AGE),
    });
  } else {
    const existingSealed = context.cookies.get(REFRESH_COOKIE_NAME);
    const existingSession = existingSealed ? decryptSessionPayload(existingSealed, cfg.encKey) : null;
    if (!existingSession || !existingSession.email || existingSession.email !== email) {
      context.cookies.delete(deleteCookieOptions(req));
      if (retryMarker !== "retry") {
        return Response.redirect(
          `${origin}/api/auth/login?force_consent=1&retry_consent=1&hint=${encodeURIComponent(email)}`,
          302
        );
      }
      return Response.redirect(`${origin}/#web_auth=error&reason=missing_refresh_token`, 302);
    }
  }

  return Response.redirect(`${origin}/#web_auth=ok`, 302);
};

export const config: Config = {
  path: "/api/auth/callback",
  method: ["GET"],
};
