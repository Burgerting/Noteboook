import type { Config, Context } from "@netlify/functions";
import { REFRESH_COOKIE_NAME } from "./_authCrypto.mts";

export default async (_req: Request, context: Context) => {
  context.cookies.delete({ name: REFRESH_COOKIE_NAME, path: "/" });
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
};

export const config: Config = {
  path: "/api/auth/logout",
  method: ["POST"],
};
