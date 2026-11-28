import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { createServer as httpServer } from "node:http";
import { build } from "esbuild";
import { workerCompatibleSource } from "../build/worker-compat.mjs";

const require = createRequire(
  new URL("../package.json", import.meta.url),
);
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");

async function setup(identity = "owner") {
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  const origin = `http://127.0.0.1:${port}`;
  // A different loopback site gives the browser a real cross-site navigation.
  // Consent and code exchange use synthetic providers and never reach Google.
  const google = httpServer((request, response) => {
    const url = new URL(request.url!, "http://synthetic-google.test");
    const callback = new URL(url.searchParams.get("redirect_uri")!);
    if (callback.origin !== origin) {
      response.writeHead(400).end();
      return;
    }
    callback.searchParams.set("state", url.searchParams.get("state")!);
    callback.searchParams.set("code", identity);
    const label = callback.pathname.includes("/auth/")
      ? "Approve synthetic Google sign-in"
      : "Allow synthetic Gmail access";
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      `<!doctype html><a href="${callback.href.replaceAll("&", "&amp;")}">${label}</a>`,
    );
  });
  await new Promise<void>((resolve) => google.listen(0, "127.0.0.2", resolve));
  const googleOrigin = `http://127.0.0.2:${(google.address() as { port: number }).port}`;
  await mkdir(".local/cloudflare-tests", { recursive: true });
  const path = ".local/cloudflare-tests/sign-in-worker.mjs";
  await build({
    entryPoints: ["tests/fixtures/cloudflare-sign-in-worker.ts"],
    outfile: path,
    bundle: true,
    format: "esm",
    platform: "node",
    external: ["cloudflare:workers"],
    logLevel: "silent",
    plugins: [
      {
        name: "worker-compat",
        setup(builder) {
          builder.onLoad(
            { filter: /email-reply-parser[\\/]dist[\\/]regex\.js$/ },
            async ({ path }) => ({
              contents: workerCompatibleSource(
                path,
                await readFile(path, "utf8"),
              ),
              loader: "js",
            }),
          );
        },
      },
    ],
  });
  const providerCalls: string[] = [];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port,
      modules: true,
      scriptPath: path,
      compatibilityDate: "2026-10-23",
      compatibilityFlags: ["nodejs_compat"],
      d1Databases: ["DB"],
      r2Buckets: ["ATTACHMENTS"],
      durableObjects: {
        MAILBOX: { className: "Mailbox", useSQLite: true },
        PROVIDER: { className: "ProviderGate", useSQLite: true },
        COLLABORATION: { className: "Collaboration", useSQLite: true },
      },
      bindings: {
        SITE_URL: origin,
        TEST_GOOGLE_ORIGIN: googleOrigin,
        ALLOWED_EMAILS: "owner@example.test",
        BETTER_AUTH_SECRET:
          "synthetic-local-session-secret-at-least-32-characters",
        MAIL_TOKEN_KEY: "ab".repeat(32),
        SIMPLEHUMAN_RECOVERY_MODE: "0",
        GOOGLE_CLIENT_ID: "synthetic-client",
        GOOGLE_CLIENT_SECRET: "synthetic-secret",
      },
      outboundService: async (request: Request) => {
        const url = new URL(request.url);
        providerCalls.push(url.href);
        if (url.href === "https://oauth2.googleapis.com/token") {
          const params = new URLSearchParams(await request.text());
          const email =
            params.get("code") === "outsider"
              ? "outsider@example.test"
              : "owner@example.test";
          const jwt = [
            { alg: "RS256", typ: "JWT" },
            {
              sub: email,
              email,
              email_verified: true,
              name: "Synthetic Owner",
              iss: "https://accounts.google.com",
              aud: "synthetic-client",
              iat: Math.floor(Date.now() / 1000),
              exp: Math.floor(Date.now() / 1000) + 3600,
            },
          ];
          return Response.json({
            access_token: "synthetic-access",
            refresh_token: "synthetic-refresh",
            expires_in: 3600,
            token_type: "Bearer",
            scope:
              "openid email profile https://www.googleapis.com/auth/gmail.modify",
            id_token:
              jwt
                .map((p) =>
                  Buffer.from(JSON.stringify(p)).toString("base64url"),
                )
                .join(".") + ".synthetic-signature",
          });
        }
        if (
          url.href === "https://gmail.googleapis.com/gmail/v1/users/me/profile"
        )
          return Response.json({ emailAddress: "owner@example.test" });
        throw new Error("Unexpected test provider request: " + url.hostname);
      },
    }),
  );
  await mf.ready;
  const db = await mf.getD1Database("DB");
  await db
    .prepare("CREATE TABLE test_requests(path TEXT,site TEXT,status INTEGER)")
    .run();
  for (const file of [
    "0001_application.sql",
    "0002_auth.sql",
    "0003_fresh.sql",
  ])
    for (const sql of (
      await readFile("migrations/" + file, "utf8")
    )
      .replace(/^--.*$/gm, "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean))
      await db.prepare(sql).run();
  return {
    mf,
    origin,
    googleOrigin,
    db,
    providerCalls,
    dispose: async () => {
      await mf.dispose();
      await new Promise<void>((resolve) => google.close(() => resolve()));
    },
  };
}

test("Google sign-up returns through the real start route and connects the fresh owner inbox", async ({
  page,
}) => {
  const { origin, googleOrigin, db, providerCalls, dispose } = await setup();
  try {
    await page.goto(origin);
    await page.getByRole("button", { name: "Sign in with Gmail" }).click();
    await expect(
      page.getByRole("link", { name: "Approve synthetic Google sign-in" }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Approve synthetic Google sign-in" })
      .click();
    await expect(
      page.getByRole("link", { name: "Allow synthetic Gmail access" }),
    ).toBeVisible();
    const start = await db
      .prepare("SELECT status,site FROM test_requests WHERE path = '/start'")
      .first();
    expect(start.status).toBe(200);
    const connection = await db
      .prepare(
        "SELECT status,site FROM test_requests WHERE path = '/api/gmail/connect'",
      )
      .first();
    expect(connection.status).toBe(302);
    expect(connection.site).toBe("same-origin");
    await page
      .getByRole("link", { name: "Allow synthetic Gmail access" })
      .click();
    await expect(page).toHaveURL(origin + "/mail");
    await expect(page.getByText("Synthetic inbox ready")).toBeVisible();
    const session = await page.request.get(origin + "/api/auth/get-session");
    expect((await session.json()).user.email).toBe("owner@example.test");
    expect(
      (await db.prepare("SELECT count(*) AS count FROM user").first()).count,
    ).toBe(1);
    expect(
      (await db.prepare("SELECT count(*) AS count FROM fresh_oauth").first())
        .count,
    ).toBe(0);
    const state = await db
      .prepare("SELECT value FROM fresh_workspaces")
      .first();
    expect(JSON.parse(state.value).db.accounts[0].email).toBe(
      "owner@example.test",
    );
    expect(
      providerCalls.filter((u) => u.includes("oauth2.googleapis.com")).length,
    ).toBe(2);
    expect(providerCalls.some((u) => u.includes("/messages/send"))).toBe(false);
    // An existing owner signs in again without another Gmail connection.
    await page.goto(origin);
    await page.getByRole("button", { name: "Sign in with Gmail" }).click();
    await page
      .getByRole("link", { name: "Approve synthetic Google sign-in" })
      .click();
    await expect(page).toHaveURL(origin + "/mail");
    expect(
      providerCalls.filter((u) => u.includes("oauth2.googleapis.com")).length,
    ).toBe(3);

    // An unrelated site still cannot start a Gmail grant directly.
    await page.goto(
      googleOrigin +
        "/?redirect_uri=" +
        encodeURIComponent(origin + "/api/gmail/connect") +
        "&state=forged",
    );
    await page
      .getByRole("link", { name: "Allow synthetic Gmail access" })
      .click();
    await expect(
      page.getByText("Start sign-in from Simplehuman.", { exact: false }),
    ).toBeVisible();
    expect(
      (await db.prepare("SELECT count(*) AS count FROM fresh_oauth").first())
        .count,
    ).toBe(0);
    expect(
      providerCalls.filter((u) => u.includes("oauth2.googleapis.com")).length,
    ).toBe(3);
  } finally {
    await dispose();
  }
});

test("a verified Google account outside the allowlist cannot create a user or session", async ({
  page,
}) => {
  const { origin, db, providerCalls, dispose } = await setup("outsider");
  try {
    await page.goto(origin);
    await page.getByRole("button", { name: "Sign in with Gmail" }).click();
    await page
      .getByRole("link", { name: "Approve synthetic Google sign-in" })
      .click();
    await expect(page).toHaveURL(/\/api\/auth\/error\?error=/);
    expect(
      await (await page.request.get(origin + "/api/auth/get-session")).json(),
    ).toBeNull();
    for (const table of ["user", "session", "fresh_oauth", "fresh_workspaces"])
      expect(
        (await db.prepare("SELECT count(*) AS count FROM " + table).first())
          .count,
      ).toBe(0);
    expect(
      providerCalls.filter((u) => u.includes("oauth2.googleapis.com")).length,
    ).toBe(1);
  } finally {
    await dispose();
  }
});
