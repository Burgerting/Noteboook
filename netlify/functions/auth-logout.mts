import type { Config, Context } from "@netlify/functions";
import { deleteCookieOptions, verifySameOriginPost } from "./_authCrypto.mts";

export default async (req: Request, context: Context) => {
  if (!verifySameOriginPost(req, context)) {
    return Response.json({ ok: false, error: "forbidden_origin" }, { status: 403 });
  }
  context.cookies.delete(deleteCookieOptions(req));
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
};

export const config: Config = {
  path: "/api/auth/logout",
  method: ["POST"],
};
