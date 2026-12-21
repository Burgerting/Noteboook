import type { Config, Context } from "@netlify/functions";
import {
  GOOGLE_OAUTH_SCOPES,
  createSignedState,
  getOAuthEnvConfig,
  getOrigin,
} from "./_authCrypto.mts";

export default async (req: Request, context: Context) => {
  const cfg = getOAuthEnvConfig();
  if (!cfg) {
    return Response.json({ error: "Server OAuth not configured" }, { status: 503 });
  }

  const reqUrl = new URL(req.url);
  const hint = (reqUrl.searchParams.get("hint") || "").trim();
  const mode = (reqUrl.searchParams.get("mode") || "").trim();
  const forceConsent = reqUrl.searchParams.get("force_consent") === "1";
  const state = createSignedState(cfg.cookieKey);
  const origin = getOrigin(req, context);
  const redirectUri = `${origin}/api/auth/callback`;

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", cfg.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPES);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", forceConsent ? "consent" : "select_account");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("state", state);
  if (hint) {
    authUrl.searchParams.set("login_hint", hint);
  }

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
