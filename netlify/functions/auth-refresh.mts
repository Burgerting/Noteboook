import type { Config, Context } from "@netlify/functions";
import {
  REFRESH_COOKIE_MAX_AGE,
  REFRESH_COOKIE_NAME,
  decryptToken,
  encryptToken,
  getOAuthEnvConfig,
  setCookieOptions,
} from "./_authCrypto.mts";

export default async (req: Request, context: Context) => {
  const cfg = getOAuthEnvConfig();
  if (!cfg) {
    return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  }

  const sealed = context.cookies.get(REFRESH_COOKIE_NAME);
  if (!sealed) {
    return Response.json({ ok: false, error: "no_session" }, { status: 401 });
  }

  const refreshToken = decryptToken(sealed, cfg.cookieKey);
  if (!refreshToken) {
    context.cookies.delete({ name: REFRESH_COOKIE_NAME, path: "/" });
    return Response.json({ ok: false, error: "invalid_cookie" }, { status: 401 });
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    if (errBody.includes("invalid_grant")) {
      context.cookies.delete({ name: REFRESH_COOKIE_NAME, path: "/" });
    }
    return Response.json(
      { ok: false, error: "refresh_failed" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
  };

  if (!data.access_token) {
    return Response.json(
      { ok: false, error: "missing_access_token" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Sliding refresh cookie expiration + rotation if Google issued a new refresh token
  const nextRefresh = data.refresh_token || refreshToken;
  context.cookies.set({
    name: REFRESH_COOKIE_NAME,
    value: encryptToken(nextRefresh, cfg.cookieKey),
    ...setCookieOptions(req, REFRESH_COOKIE_MAX_AGE),
  });

  return Response.json(
    {
      ok: true,
      access_token: data.access_token,
      expires_in: Number(data.expires_in) || 3600,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
};

export const config: Config = {
  path: "/api/auth/refresh",
  method: ["POST"],
};
