// Synthetic browser harness. All app auth, start, and connection routes are real.
import { env } from "cloudflare:workers";
import { GET as start } from "../../src/pages/start";
import {
  handleAPI,
  sessionFor,
} from "../../src/backend/http.mjs";
export {
  Mailbox,
  ProviderGate,
  Collaboration,
} from "../../src/backend/objects";

export default {
  async fetch(request: Request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/")
      return new Response(
        `<!doctype html>
      <button id="signin">Sign in with Gmail</button>
      <script>document.querySelector('#signin').onclick = async () => {
        await fetch('/api/auth/sign-out', {method:'POST',headers:{'content-type':'application/json'},body:'{}'});
        const response = await fetch('/api/auth/sign-in/social', {
          method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({provider:'google',callbackURL:'/start'})
        });
        const result = await response.json();
        location.assign(result.url.replace('https://accounts.google.com', ${JSON.stringify(env.TEST_GOOGLE_ORIGIN)}));
      };</script>`,
        { headers: { "content-type": "text/html" } },
      );
    if (pathname === "/start") {
      const response = await start({ request });
      await trace(request, response.status);
      return response;
    }
    if (pathname === "/mail") {
      const session = await sessionFor(env, request);
      return new Response(
        session ? "Synthetic inbox ready" : "Sign in to continue.",
        { status: session ? 200 : 401 },
      );
    }
    const response = await handleAPI(request, env);
    if (pathname === "/api/gmail/connect")
      await trace(request, response.status);
    const location = response.headers.get("location");
    if (location?.startsWith("https://accounts.google.com/")) {
      const headers = new Headers(response.headers);
      headers.set(
        "location",
        location.replace("https://accounts.google.com", env.TEST_GOOGLE_ORIGIN),
      );
      return new Response(response.body, { status: response.status, headers });
    }
    return response;
  },
};

async function trace(request: Request, status: number) {
  await env.DB.prepare(
    "INSERT INTO test_requests(path,site,status) VALUES(?,?,?)",
  )
    .bind(
      new URL(request.url).pathname,
      request.headers.get("sec-fetch-site"),
      status,
    )
    .run();
}
