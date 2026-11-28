#!/usr/bin/env node
// Sets up and deploys Simplehuman on your own Cloudflare account.
//
//   npm run setup            ask questions, create resources, deploy
//   npm run setup -- deploy  deploy again with the saved settings
//
// Every question also has a flag, so an agent can run this without prompts.
// Run `npm run setup -- --help` for the list.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

const CONFIG = 'simplehuman.config.json';
const SECRETS_DIR = '.simplehuman';
const SECRETS = `${SECRETS_DIR}/secrets.json`;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    account: { type: 'string' },
    name: { type: 'string' },
    zone: { type: 'string' },
    host: { type: 'string' },
    'workers-subdomain': { type: 'string' },
    emails: { type: 'string' },
    'google-client-id': { type: 'string' },
    ai: { type: 'boolean' },
    access: { type: 'boolean' },
    'no-access': { type: 'boolean' },
    'no-deploy': { type: 'boolean' },
    yes: { type: 'boolean', short: 'y' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (flags.help) {
  console.log(`Usage: npm run setup -- [deploy] [options]

Options (each one replaces a question):
  --account <id>             Cloudflare account ID
  --name <name>              Worker name (default: simplehuman)
  --zone <domain>            Your domain on Cloudflare, such as example.com
  --host <hostname>          App hostname in that zone, such as mail.example.com
  --workers-subdomain <sub>  Use <name>.<sub>.workers.dev instead of a domain
  --emails <a,b>             Google accounts allowed to sign in
  --google-client-id <id>    Google OAuth Web client ID
                             (set GOOGLE_CLIENT_SECRET in the environment)
  --no-access                Do not put Cloudflare Access in front of the app
                             (not recommended; Access is on by default)
  --ai                       Turn on optional AI help (set OPENAI_API_KEY
                             in the environment)
  --no-deploy                Write settings and create resources only
  -y, --yes                  Accept the default answers`);
  process.exit(0);
}

const rl = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : null;
async function ask(question, fallback) {
  if (flags.yes && fallback !== undefined) return fallback;
  if (!rl) {
    if (fallback !== undefined) return fallback;
    fail(`Missing answer: ${question} Pass it as a flag (see --help).`);
  }
  const answer = (await rl.question(`${question}${fallback ? ` [${fallback}]` : ''} `)).trim();
  return answer || fallback || ask(question, fallback);
}
function fail(message) {
  console.error(`\n✗ ${message}`);
  rl?.close();
  process.exit(1);
}
function step(message) {
  console.log(`\n→ ${message}`);
}

function cf(args, { json = true, allowFail = false, env } = {}) {
  const result = spawnSync('npx', ['--no-install', 'cf', ...args], {
    encoding: 'utf8', env: { ...process.env, ...env }, stdio: json ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.status !== 0) {
    if (allowFail) return null;
    fail(`cf ${args.slice(0, 3).join(' ')} failed.\n${(result.stderr || '').trim()}`);
  }
  if (!json) return null;
  try { return JSON.parse(result.stdout); } catch { return result.stdout; }
}

function checkNode() {
  const [major, minor, patch] = process.versions.node.split('.').map(Number);
  const ok = major > 22 || (major === 22 && (minor > 23 || (minor === 23 && patch >= 4)));
  if (!ok) fail(`Node ${process.versions.node} is too old. Use Node 24 (see .node-version).`);
}

async function configure() {
  step('Checking your Cloudflare login');
  const accounts = cf(['accounts', 'list'], { allowFail: true });
  if (!Array.isArray(accounts) || accounts.length === 0)
    fail('You are not signed in to Cloudflare. Run `npx cf login`, then run setup again.');
  let accountId = flags.account;
  if (!accountId) {
    if (accounts.length === 1) accountId = accounts[0].id;
    else {
      accounts.forEach((a, i) => console.log(`  ${i + 1}. ${a.name}`));
      const pick = Number(await ask('Which Cloudflare account?', '1'));
      accountId = accounts[pick - 1]?.id || fail('Unknown account number.');
    }
  }
  const env = { CLOUDFLARE_ACCOUNT_ID: accountId };
  const workerName = flags.name || 'simplehuman';

  step('Choosing the app address');
  let zone = flags.zone, host = flags.host, siteUrl;
  if (!zone && !flags['workers-subdomain']) {
    const zones = cf(['zones', 'list'], { env, allowFail: true });
    const names = Array.isArray(zones) ? zones.filter((z) => z.account?.id === accountId || !z.account).map((z) => z.name) : [];
    if (names.length) {
      console.log('  Domains on this account:');
      names.forEach((n, i) => console.log(`  ${i + 1}. ${n}`));
      console.log('  0. None. Use a workers.dev address.');
      const pick = Number(await ask('Which domain should the app use?', '1'));
      zone = pick ? names[pick - 1] || fail('Unknown domain number.') : undefined;
    }
  }
  if (zone) {
    host = host || await ask(`App hostname in ${zone}?`, `mail.${zone}`);
    if (host !== zone && !host.endsWith(`.${zone}`)) fail(`${host} is not in ${zone}.`);
    siteUrl = `https://${host}`;
  } else {
    console.log('  Find your workers.dev subdomain in the Cloudflare dashboard: Workers & Pages → Account details.');
    const sub = flags['workers-subdomain'] || await ask('Your workers.dev subdomain (the part before .workers.dev)?');
    siteUrl = `https://${workerName}.${sub.replace(/\.workers\.dev$/, '')}.workers.dev`;
  }

  const emails = (flags.emails || await ask('Google accounts allowed to sign in (comma-separated)?'))
    .split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!emails.length || emails.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) fail('Enter valid email addresses.');

  step('Google OAuth client');
  console.log(`  In Google Cloud (https://console.cloud.google.com/), in your own project:
  1. Enable the Gmail API (and the Google Calendar API if you want Calendar).
  2. Google Auth Platform → Branding: fill in the app name and your email.
  3. Audience: choose External. Then select "Publish app" (In production).
     Google shows an "unverified app" warning. That is expected for a
     personal install with fewer than 100 users.
  4. Data Access: add the scope https://www.googleapis.com/auth/gmail.modify
  5. Clients → Create client → Web application, with:
       Authorized JavaScript origin: ${siteUrl}
       Authorized redirect URI:      ${siteUrl}/api/auth/callback/google
       Authorized redirect URI:      ${siteUrl}/api/gmail/callback
  Full guide: docs/self-hosting.md`);
  const clientId = flags['google-client-id'] || await ask('Google OAuth client ID?');
  if (!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(clientId)) fail('That does not look like a Google OAuth Web client ID.');
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || await ask('Google OAuth client secret?');
  if (!/^GOCSPX-[\w-]{10,}$/.test(clientSecret)) fail('That does not look like a Google OAuth client secret.');

  const old = existsSync(SECRETS) ? JSON.parse(readFileSync(SECRETS, 'utf8')) : {};
  const secrets = {
    // Keep existing keys. A new MAIL_TOKEN_KEY would make saved Gmail grants unreadable.
    BETTER_AUTH_SECRET: old.BETTER_AUTH_SECRET || randomBytes(32).toString('base64url'),
    MAIL_TOKEN_KEY: old.MAIL_TOKEN_KEY || randomBytes(32).toString('hex'),
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
  };
  // Optional AI help. Mail text goes to OpenAI only after the owner turns AI
  // on in Settings. Without a key, built-in rules sort mail.
  let openaiKey = process.env.OPENAI_API_KEY || old.OPENAI_API_KEY || '';
  if (!openaiKey && !flags.yes && rl && (flags.ai || /^y/i.test(await ask('Add an OpenAI key for optional AI help? (y/N)', 'n'))))
    openaiKey = await ask('OpenAI API key (starts with sk-)?');
  if (openaiKey && !/^sk-[\w-]{20,}$/.test(openaiKey.trim())) fail('That does not look like an OpenAI API key.');
  if (openaiKey) secrets.OPENAI_API_KEY = openaiKey.trim();
  mkdirSync(SECRETS_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(SECRETS, JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 });
  chmodSync(SECRETS, 0o600);

  step('Creating the database and file storage');
  const dbName = `${workerName}-db`, bucket = `${workerName}-attachments`;
  const found = cf(['d1', 'list', '--name', dbName], { env });
  let db = Array.isArray(found) ? found.find((d) => d.name === dbName) : null;
  if (!db) db = cf(['d1', 'create', '--name', dbName], { env });
  const databaseId = db.uuid || db.id;
  if (!databaseId) fail('Could not read the new D1 database ID.');
  const buckets = cf(['r2', 'buckets', 'list', '--name-contains', bucket], { env, allowFail: true });
  const list = Array.isArray(buckets) ? buckets : buckets?.buckets || [];
  if (!list.some((b) => b.name === bucket)) {
    if (!cf(['r2', 'buckets', 'create', '--name', bucket], { env, allowFail: true }))
      fail('Could not create the R2 bucket. Open R2 once in the Cloudflare dashboard to turn it on, then run setup again.');
  }

  // Cloudflare Access is on unless the owner turns it off on purpose.
  const access = !flags['no-access'] && (flags.access || flags.yes || !rl
    || !/^n/i.test(await ask('Protect the app with Cloudflare Access? Strongly recommended. (Y/n)', 'y')));
  const config = { accountId, workerName, siteUrl, ...(zone ? { zone } : {}),
    database: { name: dbName, id: databaseId }, bucket, allowedEmails: emails, ...(secrets.OPENAI_API_KEY ? { ai: true } : {}),
    ...(access ? {} : { access: false }) };
  writeFileSync(CONFIG, JSON.stringify(config, null, 2) + '\n');
  console.log(`  Saved ${CONFIG} and ${SECRETS}. Keep ${SECRETS} private and backed up.`);

  if (zone) ensureDns(env, zone, host);
  return config;
}

function ensureDns(env, zone, host) {
  step(`Pointing ${host} at the Worker`);
  const records = cf(['dns', 'records', 'list', '-z', zone], { env });
  if (records.some((r) => r.name === host)) {
    console.log(`  ${host} already has a DNS record. Make sure it is proxied (orange cloud).`);
    return;
  }
  cf(['dns', 'records', 'create', '-z', zone, '--body', JSON.stringify({
    type: 'AAAA', name: host, content: '100::', proxied: true, ttl: 1, comment: 'Simplehuman Worker route',
  })], { env });
}

// Puts a Cloudflare Access application in front of the app's hostname, or
// finds the one that is there. Returns the team domain and the AUD tag that
// the app checks (src/access.mjs), or null if Zero Trust is not reachable.
function ensureAccess(env, host, emails) {
  step(`Protecting ${host} with Cloudflare Access`);
  const org = cf(['zero-trust', 'organization', 'get'], { env, allowFail: true });
  const apps = cf(['zero-trust', 'access', 'applications', 'list'], { env, allowFail: true });
  const team = org?.auth_domain;
  if (!team || !Array.isArray(apps)) {
    console.log('  Could not reach Cloudflare Zero Trust. Turn it on in the dashboard (free for up to 50 people),');
    console.log('  then run `npm run setup -- deploy`. Until then, the app shows only how to turn Access on.');
    return null;
  }
  let app = apps.find((a) => (a.self_hosted_domains || [a.domain]).includes(host));
  if (app) console.log('  An Access application already covers this hostname. Check that its policy lets in only your emails.');
  else app = cf(['zero-trust', 'access', 'applications', 'create', '--body', JSON.stringify({
    name: `Simplehuman (${host})`, type: 'self_hosted', domain: host,
    destinations: [{ type: 'public', uri: host }], session_duration: '24h', app_launcher_visible: false,
    policies: [{ name: 'Allowed people', decision: 'allow', include: emails.map((email) => ({ email: { email } })) }],
  })], { env });
  if (!app?.aud) fail('Cloudflare did not return the Access application AUD tag.');
  return { team, aud: app.aud };
}

function deploy(config) {
  const env = { CLOUDFLARE_ACCOUNT_ID: config.accountId };
  if (!existsSync(SECRETS)) fail(`${SECRETS} is missing. Run \`npm run setup\` first.`);
  // The app trusts only this Access application, so find it before each
  // build. A new application gets a new AUD tag; save the current one.
  if (config.access !== false) {
    const access = ensureAccess(env, new URL(config.siteUrl).hostname, config.allowedEmails);
    if (access && (access.team !== config.access?.team || access.aud !== config.access?.aud)) {
      config.access = access;
      writeFileSync(CONFIG, JSON.stringify(config, null, 2) + '\n');
    }
  }
  step('Applying database migrations');
  cf(['d1', 'migrations', 'apply', config.database.id, '--dir', 'migrations'], { env, json: false });
  step('Deploying the Worker');
  cf(['deploy', '--secrets-file', SECRETS, '--message', 'npm run setup'], { env, json: false });
}

async function checkHealth(siteUrl) {
  step(`Checking ${siteUrl}/api/health`);
  for (let i = 0; i < 10; i++) {
    try {
      const response = await fetch(`${siteUrl}/api/health`, { redirect: 'manual' });
      if (response.status === 200) {
        const health = await response.json();
        if (health.service === 'simplehuman' && health.access === 'not-configured') return console.log('  The app is up, but Cloudflare Access is not set up yet. It shows only how to set it up.');
        if (health.service === 'simplehuman') return console.log(health.access === 'off' ? '  The app is up. Cloudflare Access is off.' : '  The app is up.');
      }
      if (response.status === 302 || response.status === 403) return console.log('  Cloudflare Access protects the app. Open it in your browser to sign in.');
    } catch {}
    await new Promise((r) => setTimeout(r, 3000));
  }
  console.log('  No answer yet. DNS and certificates can take a few minutes. Try the address again soon.');
}

checkNode();
let config;
if (positionals[0] === 'deploy') {
  if (!existsSync(CONFIG)) fail(`${CONFIG} is missing. Run \`npm run setup\` first.`);
  config = JSON.parse(readFileSync(CONFIG, 'utf8'));
} else {
  config = await configure();
}
rl?.close();
if (flags['no-deploy']) {
  console.log('\nSettings saved. Run `npm run setup -- deploy` to deploy.');
} else {
  deploy(config);
  await checkHealth(config.siteUrl);
  console.log(`\n✓ Simplehuman is at ${config.siteUrl}\n  Sign in with one of: ${config.allowedEmails.join(', ')}`);
}
