import { randomBytes } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import {
  GOOGLE_OAUTH_SCOPES,
  STATE_COOKIE_NAME,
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
  const hint = (reqUrl.searchParams.get("hint") || "").trim();
  const state = randomBytes(24).toString("base64url");
  const origin = getOrigin(req, context);
  const redirectUri = `${origin}/api/auth/callback`;

  context.cookies.set({
    name: STATE_COOKIE_NAME,
    value: state,
    ...setCookieOptions(req, 600),
  });

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", cfg.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPES);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("state", state);
  if (hint) {
    authUrl.searchParams.set("login_hint", hint);
  }

  return Response.redirect(authUrl.toString(), 302);
};

export const config: Config = {
  path: "/api/auth/login",
  method: ["GET"],
};
