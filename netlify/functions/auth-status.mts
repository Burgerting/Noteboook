import type { Config, Context } from "@netlify/functions";
import { REFRESH_COOKIE_NAME, decryptSessionPayload, getOAuthEnvConfig } from "./_authCrypto.mts";

export default async (req: Request, context: Context) => {
  const cfg = getOAuthEnvConfig();
  const sealed = cfg ? context.cookies.get(REFRESH_COOKIE_NAME) : undefined;
  const session = cfg && sealed ? decryptSessionPayload(sealed, cfg.encKey) : null;
  const hasSession = Boolean(
    session &&
      cfg!.allowedEmails.length > 0 &&
      (!session.email || cfg!.allowedEmails.includes(session.email))
  );
  return Response.json(
    {
      enabled: Boolean(cfg),
      hasSession,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
};

export const config: Config = {
  path: "/api/auth/status",
  method: ["GET"],
};
