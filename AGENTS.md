# Instructions for coding agents

This file is for AI coding agents (Claude Code, Codex, and others). There are
two jobs: **setting up a copy** for a person, and **changing the code**.

## Job 1: Set up a copy of Simplehuman for the user

Goal: the user signs in at their own address, behind Cloudflare Access, and
sees their Gmail inbox. Their copy of the code lives in their GitHub account,
deploys itself when it changes, and gets each new release by pull request.

`docs/self-hosting.md` is the full procedure. Use **way B** ("Setup command
and your GitHub copy"). It is what the maintainers use for their own copy.
The rules below add to that guide.

### Ask the user first

Get these answers before you change anything:

1. Which Cloudflare account to use, if they have more than one.
2. The app address: a hostname on one of their Cloudflare domains, or their
   workers.dev subdomain.
3. The Google accounts that may sign in. These are also the only emails that
   Cloudflare Access lets in.
4. The GitHub account for their copy. Check `gh auth status`.
5. Updates: a pull request each week (default), or full auto updates.
6. AI help: off (default), or on with their own OpenAI key.

Do not ask whether to use Cloudflare Access. It is always on. Turn it off
only if the user asks for that in plain words, and tell them first that only
the Google sign-in then protects their mail.

### Steps

1. **Copy.** Make the user's private copy and push this code to it (way B,
   step 1). Name it `simplehuman` unless the user wants another name.
2. **Cloudflare login.** Run `npm ci`. Check the login with
   `npx cf accounts list`. If it fails, ask the user to run `npx cf login`.
   Do not ask for an API token unless the user prefers one.
3. **Google.** Make the OAuth client (see "Google Cloud steps" below).
4. **Setup.** Run setup with flags, so it does not wait for input:

   ```sh
   GOOGLE_CLIENT_SECRET=<secret> npm run setup -- --yes --account <id> \
     --zone <domain> --host <hostname> --emails <a@x.com,b@y.com> \
     --google-client-id <id>
   ```

   Use `--workers-subdomain <sub>` instead of `--zone`/`--host` for
   workers.dev. Add `--ai` with `OPENAI_API_KEY` in the environment for AI.
   Setup makes the database, bucket, keys and the Cloudflare Access
   application, saves the Access team domain and AUD tag in
   `simplehuman.config.json`, and deploys. It is safe to run again: it reuses what exists.
   If setup says Zero Trust is not reachable, ask the user to turn on Zero
   Trust in the Cloudflare dashboard (free for up to 50 people), then run
   `npm run setup -- deploy`.
5. **Connect the copy to Cloudflare** (way B, step 5). Workers Builds has no
   setup command here, so this is a dashboard step: **Workers & Pages → the
   Worker → Settings → Build → Connect**. Repository: the copy, branch
   `main`. Build command: empty. Deploy command: `npm run deploy`. Build
   variable `SIMPLEHUMAN_CONFIG`: the content of `simplehuman.config.json`
   (it holds no secrets). The build's API token needs **Account → D1 →
   Edit**: the default one does not have it (see "Build token" in the
   guide).
   With browser control you may do it in the user's signed-in browser.
   Otherwise give the user these exact values.
6. **Updates.** Let the update workflow open pull requests in the copy:

   ```sh
   echo '{"default_workflow_permissions":"read","can_approve_pull_request_reviews":true}' |
     gh api -X PUT repos/<owner>/<copy>/actions/permissions/workflow --input -
   gh api repos/<owner>/<copy>/actions/permissions/workflow   # must show true
   ```

   For full auto updates, also run
   `gh variable set SIMPLEHUMAN_AUTO_UPDATE --body on -R <owner>/<copy>`.
7. **Check** (see below), then ask the user to sign in.

If the user wants no GitHub copy, use way C. If they want no terminal at all,
send them to way A (the Deploy to Cloudflare button) and guide them.

### Google Cloud steps

Google has no public API to create a normal OAuth Web client, so these steps
use the Google Cloud console. Follow "Make the Google OAuth client" in
`docs/self-hosting.md` exactly.

- If you can control a browser (browser use or computer use), you may do the
  console steps for the user in their signed-in browser. Tell them first what
  you will create. Stop and hand control to the user for passwords,
  two-factor prompts and Google's verification screens.
- If you cannot control a browser, give the user the steps one at a time, with
  the exact origin and redirect URIs for their address. Wait for each to be
  done.
- The audience must be **In production**, not **Testing**. Testing grants end
  after seven days.
- Never print the client secret in your reply, a log, a commit or an issue.
  Pass it to setup through the `GOOGLE_CLIENT_SECRET` environment variable.

### Check the result

- `curl -sI https://<address>/api/health` must return a redirect (302) or 403
  from Cloudflare Access. That means Access is in front of the app.
- If it returns 200, Access is not in front of the address. With
  `"access":"not-configured"` the app also lacks the Access team and AUD
  tag. Either way it shows only an Access page. Fix Access (see "Turn on
  Cloudflare Access" in the guide).
- In the copy on GitHub, run **Actions → Update Simplehuman → Run workflow**
  once. It must end with "Up to date".
- Ask the user to open the address and sign in. Only the user can pass
  Cloudflare Access and approve Google's consent screen.

### Never

- Never commit `simplehuman.config.json` or `.simplehuman/`. Never put a
  secret in a build variable, an issue or a commit. Secrets go to the
  Worker's secrets only.
- Never make a new `MAIL_TOKEN_KEY` for a copy that is in use. The saved Gmail
  grants would become unreadable.
- Never turn off Cloudflare Access unless the user asks for it in plain words.
- Never read, send, delete or change the user's mail to "test" the install.
  Opening the inbox is enough.
- Never change Cloudflare or Google resources that setup did not create.

## Job 2: Change the code

### Layout

| Path | Contents |
| --- | --- |
| `src/pages/` | Astro routes. `api/[...path].ts` sends all API calls to `src/backend/http.mjs`. |
| `src/backend/` | Worker API, workspace logic and Durable Objects (`objects.ts`). |
| `src/data/` | D1 schema and data access. Change the schema only with a new file in `migrations/`. |
| `src/auth.mjs` | Better Auth, with the email allowlist. |
| `src/ui/` | React mail interface and shadcn components. |
| `src/core/` | Gmail, Calendar and message parsing shared by UI and Worker. |
| `tests/` | Node tests, Vitest tests and Playwright browser tests. |
| `cloudflare.config.ts` | Worker config. It reads the install settings. |
| `scripts/setup.mjs` | Self-hosting setup and deploy. |
| `wrangler.json`, `.dev.vars.example`, `scripts/deploy.mjs` | Deploy to Cloudflare button. `cf` does not read `wrangler.json`; only the button does. Keep its names and Durable Objects in step with `cloudflare.config.ts`. |
| `src/site.mjs` | The app address and the first-run setup check. |
| `src/access.mjs` | The Cloudflare Access check in front of every request. |
| `src/release.mjs`, `scripts/update.mjs`, `.github/workflows/update.yml` | Versions, the "Update available" notice and the weekly update of copies. |
| `src/core/insights.js` | Rules that sort mail: category, Needs action, due dates, facts for views. |
| `src/backend/ai.mjs` | Optional AI (OpenAI `gpt-6-luna`): Decisions for sorting, Responses for facts and writing. |
| `src/ui/mail/views.ts`, `redesign.tsx` | Sidebar, combined inbox tabs and filters, row details. |
| `src/ui/mail/insight-views.tsx`, `view-data.ts` | Views (Subscriptions, Spending…) and their numbers. |
| `src/ui/mail/classifier-builder.tsx` | Labels that work like filters. |
| `src/core/fixtures/` | Fictional demo mail for `/preview` and tests. Never real mail. |

### Rules

- Keep the interface compact and keyboard-first. Every new action needs a
  keyboard path.
- Use test data only. Never put real mail, addresses or keys in tests,
  fixtures or screenshots.
- A send that may have reached Google must not be retried on its own. Mark it
  for review instead.
- Run `npm run check` and `npm test` before you open a pull request. Run the
  browser tests with one worker: `npm run test:browser`.
- Write user-facing text in short, plain sentences.
- Never weaken the Access check in `src/access.mjs`. Only `ctx.access` from
  Cloudflare counts as proof. A request header is not proof.
- Never commit keys, tokens, account IDs, personal emails or real domains.
  Use `example.com` and `example.test` in docs and tests.

## Job 3: Release a new version

Copies update from GitHub releases. To release:

1. In a pull request, raise `version` in `package.json` (for example
   `0.1.0` → `0.2.0`). Note what changed in the description.
2. After it merges, tag the merge commit and publish the release:
   `gh release create v0.2.0 --target main --generate-notes`.
3. Copies get a pull request within a week, and the app shows "Update
   available" in Settings.

If a release changes a file in `.github/workflows`, say so in the release
notes: copies must copy that file by hand.
