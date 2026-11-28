import test from 'node:test';
import assert from 'node:assert/strict';
import { accessGate, accessMode, setupPage, tokenHints, verifyAccessToken } from '../src/access.mjs';
import { compareVersions, latestRelease } from '../src/release.mjs';
import { assertSafePath, isKept, mergeWrangler, planUpdate } from '../scripts/update.mjs';

const TEAM = 'synthetic-team.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
const env = { ACCESS_REQUIRED: 'on', ACCESS_TEAM: TEAM, ACCESS_AUD: AUD };
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

async function keyPair(kid) {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  return { kid, pair, jwk: { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid } };
}
async function sign(key, claims, header = {}) {
  const head = b64({ alg: 'RS256', kid: key.kid, ...header }), body = b64(claims);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${Buffer.from(sig).toString('base64url')}`;
}
const good = (over = {}) => ({ iss: `https://${TEAM}`, aud: [AUD], exp: Math.floor(Date.now() / 1000) + 600, email: 'owner@example.test', ...over });

const owner = await keyPair('owner-key');
const attacker = await keyPair('owner-key');
const certs = async (url) => {
  assert.equal(url, `https://${TEAM}/cdn-cgi/access/certs`);
  return Response.json({ keys: [owner.jwk] });
};
const req = (path, token) => new Request(`https://mail.example.test${path}`, token ? { headers: { 'Cf-Access-Jwt-Assertion': token } } : {});

test('a valid Access token for this team and application gets in', async () => {
  assert.equal(await verifyAccessToken(await sign(owner, good()), { team: TEAM, aud: AUD }, certs), true);
  assert.equal(await accessGate(req('/mail', await sign(owner, good())), env, certs), null);
  assert.equal(await accessGate(req('/api/rpc', await sign(owner, good({ aud: AUD }))), env, certs), null);
});

test('forged, foreign, expired and wrong-app tokens are refused', async () => {
  const settings = { team: TEAM, aud: AUD };
  const cases = [
    await sign(attacker, good()),
    await sign(owner, good({ aud: ['b'.repeat(64)] })),
    await sign(owner, good({ iss: 'https://other-team.cloudflareaccess.com' })),
    await sign(owner, good({ exp: Math.floor(Date.now() / 1000) - 120 })),
    await sign(owner, good({ nbf: Math.floor(Date.now() / 1000) + 600 })),
    await sign(owner, good(), { kid: 'unknown-key' }),
    `${b64({ alg: 'none', kid: 'owner-key' })}.${b64(good())}.`,
    'not-a-token',
  ];
  for (const token of cases) assert.equal(await verifyAccessToken(token, settings, certs), false, token.slice(0, 40));
  const page = await accessGate(req('/mail', cases[0]), env, certs);
  assert.equal(page.status, 403);
  assert.match(await page.text(), /Sign in through Cloudflare Access/);
  assert.equal((await (await accessGate(req('/api/rpc'), env, certs)).json()).access, 'required');
});

test('Access is required by default; without settings the app shows only the setup page', async () => {
  for (const e of [{}, { ACCESS_REQUIRED: 'on' }, { ACCESS_TEAM: TEAM, ACCESS_AUD: 'short' }]) {
    assert.equal(accessMode(e), 'not-configured');
    const page = await accessGate(req('/mail', await sign(owner, good())), e, certs);
    assert.equal(page.status, 403);
    assert.match(await page.text(), /Protect this app with Cloudflare Access/);
    assert.equal((await accessGate(req('/api/auth/sign-in/social'), e, certs)).status, 403);
  }
});

test('the setup page shows the team and AUD from the visitor\'s own Access token', async () => {
  const token = await sign(owner, good());
  assert.deepEqual(tokenHints(token), { team: TEAM, aud: AUD });
  const html = await (await accessGate(req('/', token), {}, certs)).text();
  assert.match(html, new RegExp(AUD));
  assert.match(html, /SIMPLEHUMAN_ACCESS_TEAM/);
  assert.equal(tokenHints('x.y.z'), null);
  assert.doesNotMatch(setupPage('<script>x</script>'), /<script>x/);
});

test('Access can only be turned off on purpose, and health stays readable', async () => {
  assert.equal(await accessGate(req('/mail'), { ACCESS_REQUIRED: 'off' }, certs), null);
  assert.equal(accessMode({ ACCESS_REQUIRED: 'OFF' }), 'off');
  assert.equal(await accessGate(req('/api/health'), {}, certs), null);
  assert.equal(await accessGate(req('/api/health'), env, certs), null);
});

test('versions compare by number', () => {
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('v1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('1.2.3', '1.3.0'), -1);
});

test('the update check reports a newer release and caches it', async () => {
  const store = new Map();
  const cache = { match: async (k) => store.get(k.url)?.clone(), put: async (k, v) => void store.set(k.url, v) };
  let calls = 0;
  const github = async (url) => {
    calls++;
    assert.equal(url, 'https://api.github.com/repos/Ceisium/simplehuman-oss/releases/latest');
    return Response.json({ tag_name: 'v0.2.0', html_url: 'https://github.com/Ceisium/simplehuman-oss/releases/tag/v0.2.0' });
  };
  assert.deepEqual(await latestRelease({ APP_VERSION: '0.1.0' }, github, cache),
    { version: '0.2.0', url: 'https://github.com/Ceisium/simplehuman-oss/releases/tag/v0.2.0', newer: true });
  assert.equal((await latestRelease({ APP_VERSION: '0.2.0' }, github, cache)).newer, false);
  assert.equal(calls, 1);
});

test('the update check stays quiet on errors and local builds', async () => {
  let calls = 0;
  const fail = async () => { calls++; return new Response('no', { status: 404 }); };
  assert.equal(await latestRelease({ APP_VERSION: 'local' }, fail, null), null);
  assert.equal(calls, 0);
  assert.equal(await latestRelease({ APP_VERSION: '0.1.0' }, fail, null), null);
  const odd = async () => Response.json({ tag_name: 'latest', html_url: 'https://evil.example/' });
  assert.equal(await latestRelease({ APP_VERSION: '0.1.0' }, odd, null), null);
});

test('an update writes new files, removes deleted ones and keeps owner files', () => {
  const plan = planUpdate(
    ['src/a.js', 'src/old.js', 'wrangler.json', '.github/workflows/update.yml'],
    ['src/a.js', 'src/new.js', 'wrangler.json', '.github/workflows/update.yml', '.github/workflows/checks.yml'],
  );
  assert.deepEqual(plan.write, ['src/a.js', 'src/new.js']);
  assert.deepEqual(plan.remove, ['src/old.js']);
  assert.deepEqual(plan.workflows, ['.github/workflows/update.yml', '.github/workflows/checks.yml']);
  assert.equal(isKept('simplehuman.config.json'), true);
  assert.equal(isKept('.simplehuman/secrets.json'), true);
  assert.equal(isKept('src/worker.ts'), false);
});

test('an update refuses paths outside the copy or through links', () => {
  const missing = () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); };
  for (const bad of ['../x', '/etc/passwd', 'a//b', '.git/config', 'src/../../x'])
    assert.throws(() => assertSafePath(bad, missing));
  // A link that points nowhere is still a link.
  assert.throws(() => assertSafePath('src/a.js', (p) => (p === 'src' ? { isSymbolicLink: () => true } : missing())), /link/);
  assert.doesNotThrow(() => assertSafePath('src/a.js', () => ({ isSymbolicLink: () => false })));
  assert.doesNotThrow(() => assertSafePath('new/dir/a.js', missing));
});

test('an update keeps the Worker, database and bucket names of the copy', () => {
  const local = { name: 'my-mail', d1_databases: [{ binding: 'DB', database_name: 'my-db', database_id: 'id-1' }],
    r2_buckets: [{ binding: 'ATTACHMENTS', bucket_name: 'my-files' }] };
  const upstream = { name: 'simplehuman', compatibility_date: '2027-01-01',
    d1_databases: [{ binding: 'DB', database_name: 'simplehuman-db', migrations_dir: 'migrations' }],
    r2_buckets: [{ binding: 'ATTACHMENTS', bucket_name: 'simplehuman-attachments' }], kv_namespaces: [{ binding: 'NEW' }] };
  assert.deepEqual(mergeWrangler(local, upstream), {
    name: 'my-mail', compatibility_date: '2027-01-01',
    d1_databases: [{ binding: 'DB', database_name: 'my-db', database_id: 'id-1', migrations_dir: 'migrations' }],
    r2_buckets: [{ binding: 'ATTACHMENTS', bucket_name: 'my-files' }], kv_namespaces: [{ binding: 'NEW' }],
  });
  assert.deepEqual(mergeWrangler(null, upstream), upstream);
});
