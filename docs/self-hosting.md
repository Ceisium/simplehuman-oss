# Host Simplehuman yourself

This guide puts your own copy of Simplehuman on your Cloudflare account. It
takes about 20 minutes. Most of the time goes to the Google Cloud steps.

You will have:

- One Cloudflare Worker (default name `simplehuman`)
- One D1 database and one R2 bucket
- One Google OAuth client in your own Google Cloud project
- **Cloudflare Access in front of the app.** It is on by default. Until it
  is on, the app shows only how to turn it on, never your mail.
- **A copy of the code in your GitHub account** (recommended). It deploys by
  itself when it changes, and a weekly check brings each new version of
  Simplehuman to it.

Nobody else can see your copy. Your mail goes only between Google, your
browser and your Cloudflare account.

## Choose how to install

| Way | Good for | Address | Updates |
| --- | --- | --- | --- |
| [A. Deploy to Cloudflare button](#a-deploy-with-the-button) | No terminal | `workers.dev` | Weekly pull request in your copy |
| [B. Setup command and your GitHub copy](#b-setup-command-and-your-github-copy) | Your own domain, coding agents | Your domain or `workers.dev` | Weekly pull request in your copy |
| [C. Setup command only](#c-setup-command-only) | Trying it out | Your domain or `workers.dev` | You run a command |

The maintainers run their own copy with way B.

## A. Deploy with the button

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Ceisium/simplehuman-oss)

1. Select the button. Sign in to Cloudflare and to GitHub (or GitLab).
   Cloudflare copies this repository to your account, makes the database and
   file storage, and deploys the app.
2. On the Cloudflare setup page:
   - `ALLOWED_EMAILS`: the Google accounts that may sign in, separated by
     commas.
   - `BETTER_AUTH_SECRET`: paste the output of `openssl rand -base64 32`.
   - `MAIL_TOKEN_KEY`: paste the output of `openssl rand -hex 32`. Keep a copy.
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: keep `set-after-deploy`.
     You do not have the app address yet.
3. Give the build token database rights. Open **Workers & Pages → your
   Worker → Settings → Build** and see [Build token](#build-token). Without
   this, later deploys stop at the database step.
4. Open the Worker address (`https://<worker>.<your-subdomain>.workers.dev`).
   It asks you to turn on Cloudflare Access. Follow
   [Turn on Cloudflare Access](#turn-on-cloudflare-access). It ends with two
   build variables and one more deploy.
5. Reload the app. Cloudflare asks you to sign in. Then the app shows a setup
   page with the exact Google values for this address, and the values that
   are still missing.
6. Make the Google OAuth client. Follow [Make the Google OAuth client](#make-the-google-oauth-client)
   with the values from the setup page.
7. In the Cloudflare dashboard, open **Workers & Pages → your Worker →
   Settings → Variables and Secrets**. Set `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET` as **Secret** values. Fix any other value that the
   setup page shows as missing.
8. Reload the app and select **Sign in with Gmail**.
9. Turn on updates: see [Updates](#updates).

## B. Setup command and your GitHub copy

You run setup once from your computer. Then Cloudflare deploys your GitHub
copy each time it changes. Use Node.js 24 (see `.node-version`) and the
GitHub CLI (`gh`).

### 1. Make your copy

Make a private repository in your GitHub account with this code:

```sh
gh repo create simplehuman --private
git clone https://github.com/Ceisium/simplehuman-oss.git simplehuman
cd simplehuman
git remote rename origin upstream
git remote add origin https://github.com/<you>/simplehuman.git
git push -u origin main
npm ci
npx cf login
```

`npx cf login` opens your browser to sign in to Cloudflare.

### 2. Choose the app address

- **Your own domain on Cloudflare**, for example `mail.example.com`. Setup
  creates the DNS record for it.
- **A workers.dev address**, for example
  `simplehuman.your-name.workers.dev`. Find your workers.dev subdomain in
  the Cloudflare dashboard under **Workers & Pages → Account details**.

You need the exact address before the Google step, because Google checks it.

### 3. Make the Google OAuth client

Follow [Make the Google OAuth client](#make-the-google-oauth-client).

### 4. Run setup

```sh
npm run setup
```

Setup asks for your Cloudflare account, the app address, the Google accounts
that may sign in, and the Google client ID and secret. Then it:

1. Saves your settings in `simplehuman.config.json`.
2. Makes new random keys and saves them, with your Google secret, in
   `.simplehuman/secrets.json`.
3. Creates the D1 database and the R2 bucket.
4. Applies the database migrations and deploys the Worker.
5. Adds a Cloudflare Access application that lets in only your Google
   accounts, and saves its team domain and AUD tag in
   `simplehuman.config.json`, so the app trusts only that application. This
   needs Cloudflare Zero Trust, which is free for up to 50 people. Turn it on
   once in the dashboard if setup asks you to.
6. Checks that the app answers.

Both files are ignored by Git, so they never reach your copy on GitHub.
**Back up `.simplehuman/secrets.json`.** If you lose `MAIL_TOKEN_KEY`, you
must connect your Gmail accounts again.

### 5. Connect your copy to Cloudflare

In the Cloudflare dashboard, open **Workers & Pages → your Worker →
Settings → Build**, and select **Connect**:

1. Choose your GitHub copy and the `main` branch.
2. Build command: leave it empty. Deploy command: `npm run deploy`.
3. API token: one with database rights. See [Build token](#build-token).
4. Under **Variables**, add `SIMPLEHUMAN_CONFIG`. Its value is the whole
   content of your `simplehuman.config.json` (no secrets are in it). When
   you change that file later, update this variable too.
5. Save. From now on, each push to `main` deploys. Secrets stay as they are.

### 6. Sign in and turn on updates

Open your app address. Cloudflare Access asks you to sign in. Then select
**Sign in with Gmail** and use an approved Google account. To add more Gmail
accounts, open the account menu and select **Add Gmail account**.

Then turn on updates: see [Updates](#updates).

## C. Setup command only

Clone this repository directly:

```sh
git clone https://github.com/Ceisium/simplehuman-oss.git simplehuman
cd simplehuman
npm ci
npx cf login
```

Then do steps 2 to 4 of way B. There is no copy on GitHub, so there are no
automatic deploys or update pull requests. To update:

```sh
git pull
npm ci
npm run setup -- deploy
```

## Make the Google OAuth client

Do these steps in the [Google Cloud console](https://console.cloud.google.com/),
signed in with your Google account.

1. Create a project, for example `simplehuman`.
2. Go to **APIs & Services → Library**. Enable the **Gmail API**. If you want
   Calendar, also enable the **Google Calendar API**.
3. Go to **Google Auth Platform → Branding**. Enter an app name, for example
   `Simplehuman`, and your email as the support and developer contact.
4. Go to **Audience**. Choose **External**. Then select **Publish app**, so the
   status is **In production**.
   - Do not stay in **Testing**. In Testing, Google ends your sign-in after
     seven days.
   - Your app is not verified by Google. When you sign in, Google shows a
     warning. Select **Advanced → Go to Simplehuman (unsafe)**. This is
     expected for a personal app. Unverified apps can have up to 100 users.
5. Go to **Data Access → Add or remove scopes**. Add
   `https://www.googleapis.com/auth/gmail.modify`. If you use Calendar, also
   add `https://www.googleapis.com/auth/calendar.events.owned`.
6. Go to **Clients → Create client**. Choose **Web application**. Add:
   - Authorized JavaScript origin: `https://<your address>`
   - Authorized redirect URI: `https://<your address>/api/auth/callback/google`
   - Authorized redirect URI: `https://<your address>/api/gmail/callback`
7. Copy the **client ID** and **client secret**. Keep the secret private.

## Turn on Cloudflare Access

Access checks who you are before any request reaches the app. The app also
checks your Google account, so you have two locks.

Access adds a signed token to each request it lets in. The app checks that
token against two values: your Access **team domain** (like
`your-team.cloudflareaccess.com`) and the **AUD tag** of your Access
application. Without a valid token, the app shows only a page that says how
to set up Access, and refuses API calls.

Setup (ways B and C) does all of this for you, and `npm run setup -- deploy`
refreshes the two values if you made a new Access application. For a button
copy, or to do it by hand:

1. In the Cloudflare dashboard, open **Workers & Pages** and select your
   Worker.
2. Open the **Access** tab (or **Settings → Domains & Routes**) and select
   **Protect this Worker behind Access**. If Cloudflare asks, set up Zero
   Trust first. It is free for up to 50 people.
3. Choose **All traffic**. Add a policy that allows only your own email
   addresses. Apply it.
4. Reload the app and sign in to Access. The page now shows your team
   domain and AUD tag.
5. Button copy: in **Settings → Build → Variables**, add
   `SIMPLEHUMAN_ACCESS_TEAM` and `SIMPLEHUMAN_ACCESS_AUD` with those values.
   Deploy again (**Deployments → Retry build**, or push to your copy).
   Setup-made copy (ways B and C): if `simplehuman.config.json` has
   `"access": false`, remove that line first. Then run
   `npm run setup -- deploy`. It saves
   the values as `access.team` and `access.aud` in `simplehuman.config.json`.
   With way B, copy the new file content into the `SIMPLEHUMAN_CONFIG` build
   variable too.

An Access application for the app's hostname (made under **Zero Trust →
Access → Applications**) works too. Its AUD tag is under **Edit →
Additional settings**.

## Build token

Workers Builds deploys with an API token. The token that Cloudflare makes by
default cannot change D1 databases, so the database step of the deploy
fails. Give it database rights once:

1. In the Worker's **Settings → Build**, note the name of the **API token**
   (or select **Create new token** and save).
2. Open **My Profile → API Tokens** in the Cloudflare dashboard and edit that
   token.
3. Add the permission **Account → D1 → Edit**. Save.
4. Deploy again (**Deployments → Retry build**).

### Run without Access

Not recommended. Only the Google sign-in then protects the app. To turn the
check off on purpose:

- Button copy: add the build variable `SIMPLEHUMAN_ACCESS` = `off` in
  **Settings → Build**, then deploy again.
- Setup command: run `npm run setup -- --no-access`, or set
  `"access": false` in `simplehuman.config.json` (and in the
  `SIMPLEHUMAN_CONFIG` build variable), then deploy again.

This turns off only the app's own check. If an Access application is still in
front of the Worker, Cloudflare keeps asking for the Access sign-in. To remove
it, open the Worker's **Access** tab and turn protection off, or delete the
application under **Zero Trust → Access → Applications**.

## Updates

New versions of Simplehuman are published as
[releases](https://github.com/Ceisium/simplehuman-oss/releases). Your app
shows its version in **Settings**, and tells you when a newer one exists.

Copies on GitHub (ways A and B) get the workflow
`.github/workflows/update.yml`. Once a week (Monday morning, UTC), it checks
for a new release. When there is one, it puts the new code on a branch and
opens a pull request in your copy. Merge it, and Cloudflare deploys the new
version. Your Worker, database and bucket names in `wrangler.json` stay as
they are.

Turn it on once:

1. In your copy on GitHub, open **Actions** and enable workflows if GitHub
   asks.
2. Open **Settings → Actions → General**. Under **Workflow permissions**,
   select **Allow GitHub Actions to create and approve pull requests**.
   Without this, the workflow opens an issue with a link to the pull request
   instead.
3. To check now, open **Actions → Update Simplehuman → Run workflow**.

**Full auto updates.** To skip the pull request, add the repository variable
`SIMPLEHUMAN_AUTO_UPDATE` = `on` (**Settings → Secrets and variables →
Actions → Variables**). The workflow then pushes each new release straight
to `main`, and Cloudflare deploys it. The pull request is the default
because the app can read your mail: it gives you a chance to look first.

Limits:

- GitHub does not let a workflow change files in `.github/workflows`. When a
  release changes one, the pull request lists it. Copy it from this
  repository by hand.
- Changes you make to Simplehuman's own files are replaced by the next
  update. Review the pull request if you changed code.
- In a public repository, GitHub stops scheduled workflows after 60 days
  without activity. Use **Run workflow**, or watch for the notice in
  **Settings** of the app.

The update check in the app asks GitHub for the newest release at most once
every 12 hours. It sends nothing about you or your mail.

## Optional: AI help

AI is off until you add a key and turn it on in **Settings → Smart
features**. It uses OpenAI `gpt-6-luna` with your own key:

- The Decisions API sorts mail into categories, Needs action and your labels.
- The Responses API reads amounts and dates for views, summarizes long
  threads, suggests replies and helps you write (⌘J and Polish).

When AI is on, the sender, subject and short text of the emails it reads go
to OpenAI. Results are cached in your D1 database, so each email is read
once. Turn AI off at any time.

To add the key:

- **Setup command:** run `OPENAI_API_KEY=sk-... npm run setup -- --ai`, or
  answer yes when setup asks. With way B, also update the
  `SIMPLEHUMAN_CONFIG` build variable (it now has `"ai": true`).
- **Button copy:** in the Worker's **Settings → Build**, add the build
  variable `SIMPLEHUMAN_AI` = `1`. In **Variables and Secrets**, add the
  secret `OPENAI_API_KEY`. Then deploy again.

## Run setup without questions

Agents and scripts can pass every answer as a flag:

```sh
GOOGLE_CLIENT_SECRET=... npm run setup -- \
  --zone example.com --host mail.example.com \
  --emails you@example.com \
  --google-client-id 1234-abc.apps.googleusercontent.com
```

Run `npm run setup -- --help` for all flags.

## Remove Simplehuman

1. In Cloudflare, delete the Worker, the D1 database, the R2 bucket and the
   Access application. Delete the DNS record if setup made one.
2. In your Google Account, under **Security → Third-party connections**,
   remove Simplehuman.
3. Delete the Google Cloud project and your GitHub copy if you do not need
   them.

## Problems

| Problem | What to do |
| --- | --- |
| The app shows "Protect this app with Cloudflare Access" | Access is not set up yet. See [Turn on Cloudflare Access](#turn-on-cloudflare-access). |
| The app shows "Sign in through Cloudflare Access" | The request did not come through your Access application, or the sign-in expired. Reload. If it stays, check that the Access application covers this address and that the team domain and AUD tag match it. |
| A Workers Build fails at the database step (authentication or permission error) | Give the build token database rights. See [Build token](#build-token). |
| Cloudflare says you are not allowed in | Your email is not in the Access policy. Add it under **Zero Trust → Access → Applications**. |
| Google says `redirect_uri_mismatch` | The address in Google Cloud must match the app address exactly, with `https://` and no slash at the end. |
| Google says "Access blocked" | The app is still in **Testing** and your account is not a test user. Publish the app (step 4 of the Google steps). |
| "This account is not allowed to sign in" | The email is not in `allowedEmails`. Add it to `simplehuman.config.json` (and `SIMPLEHUMAN_CONFIG`), then deploy again. With the button, change the `ALLOWED_EMAILS` secret in the dashboard. |
| The app shows "Finish setting up Simplehuman" | Some secrets are missing or still have the example values. The page lists them. Set them in **Settings → Variables and Secrets**. |
| The update workflow opened an issue, not a pull request | Allow Actions to create pull requests (see [Updates](#updates)), or open the pull request from the link in the issue. |
| A Workers Build fails with "already uses another database" | The copy was made with `npm run setup`, but the build has no `SIMPLEHUMAN_CONFIG` variable. Add it (way B). Nothing was deployed. |
| A Workers Build fails with "needs `npm run setup` once first" | The Worker has no secrets yet. Run setup from your computer once (way B, step 4). |
| Setup cannot create the R2 bucket | Open **R2** once in the Cloudflare dashboard and turn it on. Then run setup again. |
| The custom domain does not answer | DNS and certificates can take a few minutes. The DNS record must be proxied (orange cloud). |
