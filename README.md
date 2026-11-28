# Simplehuman

Simplehuman is a fast, keyboard-first Gmail client. You host it on your own
Cloudflare account. Your mail goes only between Google, your browser and your
Cloudflare account.

Project site: [simplehuman.cc](https://simplehuman.cc)

## Features

- One combined inbox for all your Gmail accounts, with quick filters
  (Unread, People, Attachments, Starred) and a small mark for each account.
- **Needs action**: replies people wait for, bills, approvals, RSVPs and
  deadlines, ordered by due date, each with a short reason. Separate from
  Important.
- **Views** you choose to keep: Subscriptions, Spending, Travel, Packages,
  Events, Security and Newsletters, with month-over-month charts.
- **Labels that work like filters**: describe what belongs (or match senders
  and words), test on real mail, then label, skip the inbox, mark read or
  star matching mail automatically.
- Keyboard control for most actions. Press `Cmd/Ctrl-K` for the command menu
  and `?` for the shortcut list.
- Archive, labels, stars, snooze, mute and undo.
- A rich-text composer with saved drafts, snippets, Undo Send and Send Later.
- Scheduled sends and reminders run on Cloudflare, so your browser can be
  closed.
- Safe email display: sanitized HTML in a sandbox. Mail scripts and forms
  never run.
- Optional Google Calendar: day and week views, events and booking links.
- Light and dark themes. The layout works on narrow screens.

Optional AI help (off by default): better sorting, short summaries of long
threads, reply ideas, ⌘J drafting and Polish. It uses OpenAI `gpt-6-luna`
with your own key. When you turn it on, the sender, subject and short text of
the emails it reads go to OpenAI. Nothing is sent while it is off, and the
built-in rules still sort your mail. Simplehuman has no tracking.

## Host your own copy

Each person runs their own copy on their own Cloudflare account. There is no
Simplehuman server, and nobody else can read your mail.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Ceisium/simplehuman-oss)

You need:

- A Cloudflare account. The Workers Free plan should be enough for one
  person. Cloudflare Zero Trust (for Access) is free for up to 50 people. To
  turn on R2 file storage, Cloudflare asks for a payment method, even for
  its free tier.
- A Google Cloud project for your own OAuth client.
- For the setup command: Node.js 24, Git and the GitHub CLI.

Three ways to install:

| Way | What you do |
| --- | --- |
| **Button** | Select the button above. Cloudflare copies this code to your GitHub account and deploys it to a `workers.dev` address. |
| **Setup command and your GitHub copy** | Copy this code to your GitHub account, run `npm run setup` once, then connect the copy to Cloudflare. Works with your own domain. The maintainers run their copy this way. |
| **Setup command only** | Clone and run `npm run setup`. To update, pull and run `npm run setup -- deploy`. |

Every way works the same after setup:

- **Cloudflare Access is on by default.** Until Access protects the app, it
  shows only how to turn Access on, never your mail. You can turn Access off
  on purpose, but it is not recommended.
- **Updates come to your copy.** Once a week, a GitHub workflow in your copy
  checks for a new release. It opens a pull request; merge it and Cloudflare
  deploys the new version. You can also turn on full auto updates. The app
  shows its version and "Update available" in Settings.

Guides:

- Step by step: [docs/self-hosting.md](docs/self-hosting.md)
- Let a coding agent do it: [AGENTS.md](AGENTS.md) has the full procedure for
  agents such as Claude Code or Codex. Tell your agent: "Set up Simplehuman
  for me from https://github.com/Ceisium/simplehuman-oss. Follow AGENTS.md."

## How it works

Simplehuman is one Cloudflare Worker:

| Part | Use |
| --- | --- |
| Astro + React | The app shell and mail interface |
| Better Auth | Google sign-in, limited to the emails you approve |
| D1 | Settings, drafts, scheduled jobs and encrypted Google grants |
| R2 | Private attachments that you upload |
| Durable Objects | Mailbox actions in order, Gmail rate limits and background jobs |

The app reads message bodies from Gmail when you open them. It does not keep
a copy of your mailbox. See [docs/architecture.md](docs/architecture.md).

## Development

```sh
npm ci
npm run dev        # http://127.0.0.1:3000/preview shows demo mail
npm run check      # type checks
npm test           # unit and Worker tests
npm run test:browser
```

Local secrets go in `.dev.vars` (ignored by Git). Use test values only.

## Security

Report a security problem privately. See [SECURITY.md](SECURITY.md).

## License

Simplehuman is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only).

You can use, change and self-host it, including your own copy made with the Deploy to Cloudflare button. If you change it and let other people use your changed version over a network, you must offer them its source code under the same license.

Code from other projects keeps its own license. See, for example, `src/vendor/email-reply-parser/LICENSE` and `site/public/fonts/LICENSE.txt`.
