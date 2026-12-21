import type { Config, Context } from "@netlify/functions";
import {
  GOOGLE_OAUTH_SCOPES,
  REFRESH_COOKIE_NAME,
  STATE_COOKIE_NAME,
  createSignedState,
  decryptSessionPayload,
  getOAuthEnvConfig,
  getOrigin,
  setCookieOptions,
} from "./_authCrypto.mts";

export default async (req: Request, context: Context) => {
  const cfg = getOAuthEnvConfig();
  if (!cfg) {
    return Response.json({ error: "Server OAuth not configured" }, { status: 503 });
  }

  const reqUrl = new URL(req.url);
  const hint = (reqUrl.searchParams.get("hint") || "").trim().slice(0, 120);
  const mode = (reqUrl.searchParams.get("mode") || "").trim();
  const forceConsent = reqUrl.searchParams.get("force_consent") === "1";
  const retryConsent = reqUrl.searchParams.get("retry_consent") === "1";

  const existingSealed = context.cookies.get(REFRESH_COOKIE_NAME);
  const hasValidExistingSession = Boolean(existingSealed && decryptSessionPayload(existingSealed, cfg.encKey));
  const shouldConsent = forceConsent || !hasValidExistingSession;

  const state = createSignedState(cfg.hmacKey);
  const origin = getOrigin(req, context);
  const redirectUri = `${origin}/api/auth/callback`;

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", cfg.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPES);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", shouldConsent ? "select_account consent" : "select_account");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("state", state);
  if (hint) {
    authUrl.searchParams.set("login_hint", hint);
  }

  const stateCookieValue = retryConsent ? `${state}|retry` : state;
  context.cookies.set({
    name: STATE_COOKIE_NAME,
    value: stateCookieValue,
    ...setCookieOptions(req, 600),
  });

  if (mode === "json") {
    return Response.json(
      { url: authUrl.toString() },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  return Response.redirect(authUrl.toString(), 302);
};

export const config: Config = {
  path: "/api/auth/login",
  method: ["GET"],
};
