import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { MailStore, insertStatement } from '../src/data/store.mjs';
import { createAuth, verifiedSession } from '../src/auth.mjs';

// This suite needs `npm ci` and runs workerd locally.
// It does not create a Cloudflare account resource or make a Google request.
const require = createRequire(new URL('../package.json', import.meta.url));
const { Miniflare, convertV4MiniflareOptions } = require('miniflare');

test('draft persistence and owner checks work through the local D1 binding', { timeout: 30000 }, async (t) => {
  const mf = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1', modules: true,
    script: 'export default { fetch() { return new Response("Synthetic local D1 check"); } }',
    d1Databases: ['DB'], compatibilityDate: '2026-10-23',
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const sql = readFileSync(new URL('../migrations/0001_application.sql', import.meta.url), 'utf8');
  for (const statement of sql.replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean))
    await db.prepare(statement).run();
  await insertStatement(db, 'connections', {
    _id: 'synthetic-mailbox', _creationTime: 1, owner: 'synthetic-owner', googleId: 'synthetic-google',
    email: 'owner@example.test', name: 'Local fixture', tokenCipher: 'not-a-real-token', scopes: 'openid', status: 'active',
  }).run();
  const store = new MailStore(db, 'synthetic-owner');
  const draft = { id: 'synthetic-draft', accountId: 'synthetic-mailbox', to: '', cc: '', bcc: '',
    subject: 'No recipient', body: 'Synthetic local fixture.', attachments: [] };
  const saved = await store.saveDraft(draft);
  assert.equal(saved.version, 1);
  assert.deepEqual(await new MailStore(db, 'synthetic-owner').drafts(draft.accountId), [saved]);
  const results = await Promise.allSettled([
    store.saveDraft({ ...saved, body: 'First edit' }),
    store.saveDraft({ ...saved, body: 'Second edit' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
  await assert.rejects(new MailStore(db, 'other-owner').drafts(draft.accountId), /not available/);
});

test('D1 sessions reject forged, expired, and unverified identities and enforce sign-out origin', { timeout: 30000 }, async (t) => {
  const mf = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1', modules: true, script: 'export default {fetch(){return new Response("local")}}',
    d1Databases: ['DB'], compatibilityDate: '2026-10-23',
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  const sql = readFileSync(new URL('../migrations/0002_auth.sql', import.meta.url), 'utf8');
  for (const statement of sql.replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean))
    await db.prepare(statement).run();
  const secret = 'synthetic-local-session-secret-32-characters', origin = 'http://127.0.0.1:3000';
  const auth = createAuth({ DB: db, SITE_URL: origin, BETTER_AUTH_SECRET: secret, ALLOWED_EMAILS: 'verified-owner@example.test,unverified-owner@example.test' });
  const now = Date.now();
  for (const [id, verified] of [['verified-owner', 1], ['unverified-owner', 0]])
    await db.prepare('INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,?,?,?)')
      .bind(id, 'Synthetic user', `${id}@example.test`, verified, now, now).run();
  for (const [token, owner, expiry] of [['valid-token', 'verified-owner', now + 3600000],
    ['expired-token', 'verified-owner', now - 10000], ['unverified-token', 'unverified-owner', now + 3600000]])
    await db.prepare('INSERT INTO session (id,token,userId,expiresAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?)')
      .bind(crypto.randomUUID(), token, owner, expiry, now, now).run();
  const cookie = (token, key = secret) => 'better-auth.session_token=' + encodeURIComponent(
    `${token}.${createHmac('sha256', key).update(token).digest('base64')}`);
  const request = (token, key) => new Request(`${origin}/mail`, { headers: { cookie: cookie(token, key) } });
  assert.equal(await verifiedSession(auth, new Request(`${origin}/mail`)), null);
  assert.equal((await verifiedSession(auth, request('valid-token'))).user.id, 'verified-owner');
  assert.equal(await verifiedSession(auth, request('valid-token', 'wrong-secret')), null);
  assert.equal(await verifiedSession(auth, request('expired-token')), null);
  assert.equal(await verifiedSession(auth, request('unverified-token')), null);
  const signOut = (requestOrigin) => auth.handler(new Request(`${origin}/api/auth/sign-out`, {
    method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json', cookie: cookie('valid-token') }, body: '{}',
  }));
  assert.equal((await signOut('https://other.example.test')).status, 403);
  assert.equal((await verifiedSession(auth, request('valid-token'))).user.id, 'verified-owner');
  assert.equal((await signOut(origin)).status, 200);
  assert.equal(await verifiedSession(auth, request('valid-token')), null);
});
