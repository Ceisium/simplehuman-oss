# Architecture

Simplehuman is one Cloudflare Worker. Astro serves the pages. React draws the
mail interface. The Worker handles sign-in, the API and background jobs.

```
Browser ──► Worker (Astro pages + /api)
              ├── Better Auth ──► D1 (users, sessions)
              ├── API ──► Durable Objects
              │            ├── Mailbox      one per mailbox: actions in order, jobs by alarm
              │            ├── ProviderGate Gmail and Calendar rate limits
              │            └── Collaboration team sharing and comments
              ├── D1  settings, drafts, jobs, encrypted Google grants
              └── R2  attachments that you upload
                     │
                     ▼
               Gmail API and Calendar API
```

## Sign-in and mailboxes

- Cloudflare Access comes first. `src/worker.ts` runs `src/access.mjs` before
  any page or API call. The app checks the signed token that Access adds to
  each request (`Cf-Access-Jwt-Assertion`): the signature against the Access
  team's public keys, the issuer (`ACCESS_TEAM`), the application AUD tag
  (`ACCESS_AUD`) and the expiry. Without a valid token, the app returns an
  Access page (or 403 for the API). Only `/api/health` answers without
  Access. The owner can turn the check off on purpose (`ACCESS_REQUIRED=off`,
  set from the install settings at build time). Cloudflare's `ctx.access`
  is not used, because Workers with static assets do not receive it.
- Better Auth signs people in with Google. Before it creates a user or a
  session, it checks the verified email against `ALLOWED_EMAILS`. It checks
  again on every request.
- A Gmail mailbox is a separate grant. The first mailbox is the sign-in
  account. You can add other Gmail accounts after that. They do not need to be
  on the allowlist, because they never sign in to the app.
- Google refresh tokens are encrypted with AES-GCM before they go into D1. The
  key is `MAIL_TOKEN_KEY`, and the owner's ID is bound to each grant. The
  browser never receives a Google token.

## Mail data

- Lists use Gmail metadata, small caches and Gmail history markers.
- Message bodies are read from Gmail when you open a message. Saved copies do
  not include the bodies of received mail.
- Email HTML is sanitized with DOMPurify and shown in a sandboxed frame. Mail
  scripts and forms never run.

## Sends and jobs

- Each mailbox has one Durable Object. It runs the mailbox's actions in order.
  It runs scheduled sends, snoozes and reminders with alarms, so the browser
  can be closed.
- A send is saved as "sending" before the call to Google. If the result is not
  clear, the send becomes `needs_review` and is not retried. This prevents
  duplicate mail.
- The ProviderGate Durable Object keeps Gmail and Calendar calls inside
  Google's rate limits.

## Settings

A copy made with the Deploy to Cloudflare button works in a different way.
The button reads `wrangler.json` to make the resources, and Workers Builds
runs `npm run deploy` (`scripts/deploy.mjs`) after each push. That script
reads the names from `wrangler.json`, applies the migrations and runs
`cf deploy` with `SIMPLEHUMAN_DEPLOY=button`. Such a copy has no `SITE_URL`:
the app uses the address of the request (`src/site.mjs`). `ALLOWED_EMAILS` is
a secret, so it can change in the dashboard. Until all secrets have real
values, the home page shows a setup page with the Google values to use.

With `npm run setup`, `cloudflare.config.ts` reads `simplehuman.config.json` (or the
`SIMPLEHUMAN_CONFIG` environment variable). That file holds the account ID,
the app address, the database, the bucket and the allowed emails. Secrets are
in `.simplehuman/secrets.json` and go to Cloudflare as Worker secrets:

| Secret | Use |
| --- | --- |
| `BETTER_AUTH_SECRET` | Signs sessions |
| `MAIL_TOKEN_KEY` | Encrypts Google grants (64 hex characters) |
| `GOOGLE_CLIENT_ID` | Your OAuth Web client |
| `GOOGLE_CLIENT_SECRET` | Your OAuth Web client |

## Sorting mail: rules first, AI optional

`src/core/insights.js` gives every conversation an insight: category,
whether it needs action (and which action, why and by when), importance,
facts such as amounts or trip details, and matching labels. The rules run in
the browser and on the server, so the app works with no AI.

With AI on, the Worker refines insights with the OpenAI Decisions API
(`gpt-6-luna`) and reads exact facts for views with the Responses API and a
strict JSON schema. Both run outside the mailbox's request queue, so they
never delay mail actions, and their answers are cached in the `insights`
table per message.

The combined inbox loads one page from every account in one `LIST_ALL`
call. Mail older than an account that still has more pages stays hidden
until "Load more", so the list never skips a slower account's mail.

Labels are filters: a description (AI) or senders and words (rules), plus
actions. `FILTER_APPLY` runs a label's actions once per conversation and
records it, so a change you make by hand in Gmail is never undone.
