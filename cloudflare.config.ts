import { bindings, defineConfig, exports, triggers } from 'cf/config';
import { existsSync, readFileSync } from 'node:fs';

const version: string = JSON.parse(readFileSync('package.json', 'utf8')).version;

// There are two ways to install a copy:
// 1. `npm run setup` writes simplehuman.config.json (ignored by Git). CI can
//    pass the same JSON in the SIMPLEHUMAN_CONFIG environment variable.
// 2. The Deploy to Cloudflare button writes resource names into wrangler.json
//    in the new copy's repository. `npm run deploy` then sets
//    SIMPLEHUMAN_DEPLOY=button, and this file reads the names from there.
type Settings = {
  accountId?: string;
  workerName?: string;
  siteUrl: string;
  zone?: string;
  database?: { name: string; id?: string };
  bucket?: string;
  allowedEmails: string[];
  // Optional AI features. The key goes in the secrets file as OPENAI_API_KEY.
  ai?: boolean;
  // Cloudflare Access is required unless this is false (see src/access.mjs).
  // Setup fills in the Access team domain and application AUD tag.
  access?: false | { team?: string; aud?: string };
};

function settings(): Settings | null {
  const raw = process.env.SIMPLEHUMAN_CONFIG ||
    (existsSync('simplehuman.config.json') ? readFileSync('simplehuman.config.json', 'utf8') : '');
  if (!raw) return null;
  const value = JSON.parse(raw) as Settings;
  if (!value.siteUrl || !/^https:\/\//.test(value.siteUrl)) throw new Error('simplehuman.config.json: siteUrl must be an https URL.');
  if (!Array.isArray(value.allowedEmails) || value.allowedEmails.length === 0)
    throw new Error('simplehuman.config.json: allowedEmails must list at least one email.');
  return value;
}

type ButtonSettings = { workerName: string; database: { name: string; id?: string }; bucket: string };

function buttonSettings(): ButtonSettings | null {
  if (process.env.SIMPLEHUMAN_DEPLOY !== 'button') return null;
  const w = JSON.parse(readFileSync('wrangler.json', 'utf8'));
  const db = w.d1_databases?.find((d: { binding: string }) => d.binding === 'DB');
  const bucket = w.r2_buckets?.find((b: { binding: string }) => b.binding === 'ATTACHMENTS');
  if (!w.name || !db?.database_name || !bucket?.bucket_name) throw new Error('wrangler.json: name, DB and ATTACHMENTS are required.');
  return { workerName: w.name, database: { name: db.database_name, ...(db.database_id ? { id: db.database_id } : {}) }, bucket: bucket.bucket_name };
}

export default defineConfig(({ mode }) => {
  const s = settings();
  const b = s ? null : buttonSettings();
  // Without install settings (CI, type checks, local work), use local values.
  // Such a build has no route and no workers.dev address, so a stray
  // `cf deploy` cannot expose anything. Use `npm run setup -- deploy` or
  // `npm run deploy`.
  const production = mode === 'production' && Boolean(s || b);
  const name = s?.workerName || b?.workerName || 'simplehuman';
  const host = s ? new URL(s.siteUrl).hostname : '';
  const customHost = Boolean(s?.zone);
  // A button copy learns its address from requests (src/site.mjs) and keeps
  // its email list as a secret, so a change in the dashboard stays.
  const allowedEmails = b ? bindings.secret()
    : bindings.text(s && production ? s.allowedEmails.join(',') : (process.env.SIMPLEHUMAN_DEV_EMAILS || 'owner@example.com'));
  return {
    ...(s?.accountId ? { accountId: s.accountId } : {}),
    worker: {
      name, entrypoint: './src/worker.ts', compatibilityDate: '2026-10-30', compatibilityFlags: ['nodejs_compat'],
      // With a zone, the app runs only on its own hostname. Without one, it
      // uses the account's workers.dev address.
      workersDev: production && !customHost, previewUrls: false,
      triggers: production && customHost ? [triggers.fetch({ pattern: `${host}/*`, zone: s!.zone! })] : [],
      env: {
        DB: bindings.d1(s?.database ?? b?.database ?? { name: `${name}-db` }),
        ATTACHMENTS: bindings.r2({ name: s?.bucket || b?.bucket || `${name}-attachments` }),
        MAILBOX: bindings.durableObject({ worker: name, exportName: 'Mailbox' }),
        PROVIDER: bindings.durableObject({ worker: name, exportName: 'ProviderGate' }),
        COLLABORATION: bindings.durableObject({ worker: name, exportName: 'Collaboration' }),
        SITE_URL: b ? undefined : bindings.text(s && production ? s.siteUrl : 'http://127.0.0.1:3000'),
        ALLOWED_EMAILS: allowedEmails,
        SIMPLEHUMAN_RECOVERY_MODE: bindings.text('0'),
        // On by default. A local build has no Access in front, so it is off there.
        ACCESS_REQUIRED: bindings.text(!production ? 'off'
          : (s ? s.access === false : process.env.SIMPLEHUMAN_ACCESS === 'off') ? 'off' : 'on'),
        ACCESS_TEAM: bindings.text((s ? (s.access || undefined)?.team : process.env.SIMPLEHUMAN_ACCESS_TEAM) || ''),
        ACCESS_AUD: bindings.text((s ? (s.access || undefined)?.aud : process.env.SIMPLEHUMAN_ACCESS_AUD) || ''),
        APP_VERSION: bindings.text(version),
        APP_RELEASE: bindings.text(process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_BUILD_COMMIT_SHA || process.env.GITHUB_SHA || 'local'),
        BETTER_AUTH_SECRET: bindings.secret(), MAIL_TOKEN_KEY: bindings.secret(),
        GOOGLE_CLIENT_ID: bindings.secret(), GOOGLE_CLIENT_SECRET: bindings.secret(),
        // Optional: local work, or an install that turned AI on.
        // A button copy turns AI on with the build variable SIMPLEHUMAN_AI=1.
        OPENAI_API_KEY: !production || s?.ai || (b && process.env.SIMPLEHUMAN_AI === '1') ? bindings.secret() : undefined,
      },
      exports: {
        Mailbox: exports.durableObject({ storage: 'sqlite' }),
        ProviderGate: exports.durableObject({ storage: 'sqlite' }),
        Collaboration: exports.durableObject({ storage: 'sqlite' }),
      },
    },
  };
});
