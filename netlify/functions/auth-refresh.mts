import type { Config, Context } from "@netlify/functions";
import {
  REFRESH_COOKIE_MAX_AGE,
  REFRESH_COOKIE_NAME,
  decryptSessionPayload,
  deleteCookieOptions,
  encryptSessionPayload,
  getOAuthEnvConfig,
  setCookieOptions,
  verifySameOriginPost,
} from "./_authCrypto.mts";

export default async (req: Request, context: Context) => {
  if (!verifySameOriginPost(req, context)) {
    return Response.json({ ok: false, error: "forbidden_origin" }, { status: 403 });
  }

  const cfg = getOAuthEnvConfig();
  if (!cfg) {
    return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  }

  const sealed = context.cookies.get(REFRESH_COOKIE_NAME);
  if (!sealed) {
    return Response.json({ ok: false, error: "no_session" }, { status: 401 });
  }

  const session = decryptSessionPayload(sealed, cfg.encKey);
  if (!session) {
    context.cookies.delete(deleteCookieOptions(req));
    return Response.json({ ok: false, error: "invalid_cookie" }, { status: 401 });
  }

  if (cfg.allowedEmails.length === 0) {
    context.cookies.delete(deleteCookieOptions(req));
    return Response.json({ ok: false, error: "forbidden_email" }, { status: 403 });
  }

  if (session.email && !cfg.allowedEmails.includes(session.email)) {
    context.cookies.delete(deleteCookieOptions(req));
    return Response.json({ ok: false, error: "forbidden_email" }, { status: 403 });
  }

  let res: Response;
  try {
    res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: session.rt,
        grant_type: "refresh_token",
      }),
    });
  } catch {
    return Response.json(
      { ok: false, error: "refresh_timeout" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    if (errBody.includes("invalid_grant")) {
      context.cookies.delete(deleteCookieOptions(req));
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

  let verifiedEmail = session.email;
  if (!verifiedEmail) {
    try {
      const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${data.access_token}` },
      });
      if (infoRes.ok) {
        const info = (await infoRes.json()) as { email?: string; email_verified?: boolean };
        if (info.email_verified !== false) {
          verifiedEmail = (info.email || "").trim().toLowerCase();
        }
      }
    } catch {
      // ignore transient error; will fail allowlist check below
    }
    if (!verifiedEmail || !cfg.allowedEmails.includes(verifiedEmail)) {
      context.cookies.delete(deleteCookieOptions(req));
      return Response.json({ ok: false, error: "forbidden_email" }, { status: 403 });
    }
  }

  // Sliding refresh cookie expiration + rotation if Google issued a new refresh token
  const nextRefresh = data.refresh_token || session.rt;
  context.cookies.set({
    name: REFRESH_COOKIE_NAME,
    value: encryptSessionPayload({ rt: nextRefresh, email: verifiedEmail }, cfg.encKey),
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
