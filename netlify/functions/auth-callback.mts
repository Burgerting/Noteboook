import type { Config, Context } from "@netlify/functions";
import {
  REFRESH_COOKIE_MAX_AGE,
  REFRESH_COOKIE_NAME,
  encryptToken,
  getOAuthEnvConfig,
  getOrigin,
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
  const errorParam = reqUrl.searchParams.get("error");
  if (errorParam) {
    return Response.redirect(`${origin}/#web_auth=error&reason=${encodeURIComponent(errorParam)}`, 302);
  }

  const code = reqUrl.searchParams.get("code") || "";
  const state = reqUrl.searchParams.get("state") || "";

  if (!code || !state || !verifySignedState(state, cfg.cookieKey)) {
    return Response.redirect(`${origin}/#web_auth=error&reason=invalid_state`, 302);
  }

  const redirectUri = `${origin}/api/auth/callback`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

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

  if (cfg.allowedEmails.length > 0) {
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const info = infoRes.ok ? ((await infoRes.json()) as { email?: string }) : {};
    const email = (info.email || "").trim().toLowerCase();
    if (!email || !cfg.allowedEmails.includes(email)) {
      context.cookies.delete({ name: REFRESH_COOKIE_NAME, path: "/" });
      return Response.redirect(`${origin}/#web_auth=error&reason=forbidden_email`, 302);
    }
  }

  if (tokenData.refresh_token) {
    const sealed = encryptToken(tokenData.refresh_token, cfg.cookieKey);
    context.cookies.set({
      name: REFRESH_COOKIE_NAME,
      value: sealed,
      ...setCookieOptions(req, REFRESH_COOKIE_MAX_AGE),
    });
  } else if (!context.cookies.get(REFRESH_COOKIE_NAME)) {
    return Response.redirect(`${origin}/#web_auth=error&reason=missing_refresh_token`, 302);
  }

  return Response.redirect(`${origin}/#web_auth=ok`, 302);
};

export const config: Config = {
  path: "/api/auth/callback",
  method: ["GET"],
};
