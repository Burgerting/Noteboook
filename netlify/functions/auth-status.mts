import type { Config, Context } from "@netlify/functions";
import { REFRESH_COOKIE_NAME, getOAuthEnvConfig } from "./_authCrypto.mts";

export default async (req: Request, context: Context) => {
  const cfg = getOAuthEnvConfig();
  const hasSession = Boolean(cfg && context.cookies.get(REFRESH_COOKIE_NAME));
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
