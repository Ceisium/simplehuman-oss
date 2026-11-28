#!/usr/bin/env node
// Deploy command for a copy made with the Deploy to Cloudflare button.
// Workers Builds runs `npm run deploy` after each push to the copy's
// repository. This script:
//   1. reads the Worker, database and bucket names from wrangler.json,
//   2. makes the D1 database and R2 bucket if they do not exist,
//   3. applies the database migrations,
//   4. deploys with `cf deploy`. Secrets stay as they are on the Worker.
// On the first deploy the Worker does not exist, and `cf deploy` needs every
// secret. Then this script uses values from the build environment if there
// are any, makes the two random keys, and sets placeholders for the rest. The
// app shows a setup page until the placeholders are replaced.
//
// A copy made with `npm run setup` can use this too (see below), or
// `npm run setup -- deploy` from a computer.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

function cf(args, { json = true, allowFail = false } = {}) {
  const result = spawnSync('npx', ['--no-install', 'cf', ...args], {
    encoding: 'utf8', env: { ...process.env, SIMPLEHUMAN_DEPLOY: 'button' },
    stdio: json ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.status !== 0) {
    if (allowFail) return null;
    fail(`cf ${args.slice(0, 3).join(' ')} failed.\n${(result.stderr || '').trim()}`);
  }
  if (!json) return null;
  try { return JSON.parse(result.stdout); } catch { return result.stdout; }
}

// A copy made with `npm run setup` (own domain) can also deploy from Workers
// Builds: put the contents of simplehuman.config.json in the build variable
// SIMPLEHUMAN_CONFIG. Setup already made the database, bucket and secrets.
if (existsSync('simplehuman.config.json') || process.env.SIMPLEHUMAN_CONFIG) {
  const config = JSON.parse(process.env.SIMPLEHUMAN_CONFIG || readFileSync('simplehuman.config.json', 'utf8'));
  if (!config.database?.id) fail('simplehuman.config.json has no database ID. Run `npm run setup` once first.');
  const env = { ...process.env, ...(config.accountId ? { CLOUDFLARE_ACCOUNT_ID: config.accountId } : {}) };
  delete env.SIMPLEHUMAN_DEPLOY;
  const step = (args) => {
    const r = spawnSync('npx', ['--no-install', 'cf', ...args], { env, stdio: 'inherit' });
    if (r.status !== 0) fail(`cf ${args[0]} failed. Read the error above. A new copy needs \`npm run setup\` once first: it sets the secrets.`);
  };
  console.log(`→ Database migrations (${config.database.name})`);
  step(['d1', 'migrations', 'apply', config.database.id, '--dir', 'migrations']);
  console.log(`→ Deploying ${config.workerName || 'simplehuman'}. Secrets stay as they are.`);
  step(['deploy', '--message', 'npm run deploy']);
  console.log(`\n✓ Deployed ${config.siteUrl}`);
  process.exit(0);
}

const w = JSON.parse(readFileSync('wrangler.json', 'utf8'));
const db = w.d1_databases?.find((d) => d.binding === 'DB');
const bucket = w.r2_buckets?.find((b) => b.binding === 'ATTACHMENTS')?.bucket_name;
if (!w.name || !db?.database_name || !bucket) fail('wrangler.json must name the Worker, the DB database and the ATTACHMENTS bucket.');

console.log(`→ Database ${db.database_name}`);
let databaseId = db.database_id;
if (!databaseId) {
  const found = cf(['d1', 'list', '--name', db.database_name]);
  const match = Array.isArray(found) ? found.find((d) => d.name === db.database_name) : null;
  databaseId = match?.uuid || match?.id;
}
// If the Worker already runs with another database, stop. This happens when a
// copy made with `npm run setup` lost its SIMPLEHUMAN_CONFIG build variable:
// deploying would put the live app on an empty database.
const live = cf(['workers', 'versions', 'get', 'latest', '--worker-id', w.name], { allowFail: true });
const liveDb = live?.bindings?.find((b) => b.type === 'd1' && b.name === 'DB')?.database_id;
if (liveDb && liveDb !== databaseId)
  fail(`The Worker ${w.name} already uses another database (${liveDb}). Nothing was deployed. If this copy was made with \`npm run setup\`, set the SIMPLEHUMAN_CONFIG build variable (docs/self-hosting.md).`);
if (!databaseId) {
  const made = cf(['d1', 'create', '--name', db.database_name]);
  databaseId = made?.uuid || made?.id;
  if (!databaseId) fail('Could not find or make the D1 database.');
}

console.log(`→ Bucket ${bucket}`);
const buckets = cf(['r2', 'buckets', 'list', '--name-contains', bucket], { allowFail: true });
const list = Array.isArray(buckets) ? buckets : buckets?.buckets || [];
if (!list.some((b) => b.name === bucket) && !cf(['r2', 'buckets', 'create', '--name', bucket], { allowFail: true }))
  fail('Could not make the R2 bucket. Open R2 once in the Cloudflare dashboard to turn it on, then deploy again.');

console.log('→ Database migrations');
cf(['d1', 'migrations', 'apply', databaseId, '--dir', 'migrations'], { json: false });

console.log(`→ Deploying ${w.name}`);
let result = deploy();
// A new Worker has no secrets. cf reports this in one of two ways: the Worker
// does not exist yet, or it exists with no version to inherit secrets from.
const isNew = (output) => (/does not exist yet/.test(output) && /required secrets have not been set/.test(output))
  || /cannot inherit bindings: no previous version exists/.test(output);
if (result.status !== 0 && isNew(result.output)) {
  console.log('\n→ First deploy: the Worker has no secrets yet. Making the keys and placeholders.');
  const dir = mkdtempSync(join(tmpdir(), 'simplehuman-'));
  const file = join(dir, 'secrets.json');
  try {
    writeFileSync(file, JSON.stringify(firstSecrets()), { mode: 0o600 });
    result = deploy(['--secrets-file', file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (result.status !== 0) fail('cf deploy failed. Read the error above. To change a secret, open the Worker in the Cloudflare dashboard: Settings → Variables and Secrets.');
console.log('\n✓ Deployed. Open the Worker address. Until setup is complete, it shows what to do next.');

function deploy(extra = []) {
  const run = spawnSync('npx', ['--no-install', 'cf', 'deploy', '--message', 'npm run deploy', ...extra], {
    encoding: 'utf8', env: { ...process.env, SIMPLEHUMAN_DEPLOY: 'button' },
    stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
  });
  process.stdout.write(run.stdout || '');
  process.stderr.write(run.stderr || '');
  return { status: run.status, output: `${run.stdout}\n${run.stderr}`.replace(/[│\s]+/g, ' ') };
}

// Only for a new Worker, so no saved data depends on these keys yet.
// Values set in the build environment win. The keys are never printed.
function firstSecrets() {
  const env = (name, fallback) => process.env[name]?.trim() || fallback;
  const key = process.env.MAIL_TOKEN_KEY?.trim();
  return {
    ALLOWED_EMAILS: env('ALLOWED_EMAILS', 'your-google-account@gmail.com'),
    BETTER_AUTH_SECRET: (process.env.BETTER_AUTH_SECRET?.length ?? 0) >= 32 ? process.env.BETTER_AUTH_SECRET : randomBytes(32).toString('base64url'),
    MAIL_TOKEN_KEY: /^[a-f0-9]{64}$/.test(key || '') ? key : randomBytes(32).toString('hex'),
    GOOGLE_CLIENT_ID: env('GOOGLE_CLIENT_ID', 'set-after-deploy'),
    GOOGLE_CLIENT_SECRET: env('GOOGLE_CLIENT_SECRET', 'set-after-deploy'),
  };
}
