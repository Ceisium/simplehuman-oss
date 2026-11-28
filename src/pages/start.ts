import { env } from "cloudflare:workers";
import { sessionFor, workspace } from "../backend/http.mjs";
export async function GET({ request }: { request: Request }) {
  const session = await sessionFor(env, request);
  if (!session) return Response.redirect(new URL("/", request.url), 302);
  const state = await workspace(env, session.user.id).call(
    session.user.id,
    "BOOT",
    {},
  );
  const found = state.accounts.find(
    (a: any) => a.email.toLowerCase() === session.user.email.toLowerCase(),
  );
  if (found) {
    await workspace(env, session.user.id).call(session.user.id, "SWITCH", {
      accountId: found.id,
    });
    return Response.redirect(new URL("/mail", request.url), 302);
  }
  // Google returns through a cross-site navigation. An HTTP redirect would keep
  // that provenance and fail the Gmail connection endpoint's CSRF check. Commit
  // a first-party document before starting the separate Gmail consent flow.
  return new Response(
    `<!doctype html><html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="refresh" content="0;url=/api/gmail/connect?intent=primary">
  <title>Connecting Gmail · Simplehuman</title></head><body>
  <p>Connecting Gmail… <a href="/api/gmail/connect?intent=primary">Continue</a></p>
  </body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      },
    },
  );
}
