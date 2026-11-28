import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv } from 'node:crypto';
import { migrationSQL, tables, encodeRow, decodeRow } from '../src/data/schema.mjs';
import { MailStore, insertStatement } from '../src/data/store.mjs';
import { assertProviderRequest, assertJobsEnabled } from '../src/provider-guard.mjs';
import { encryptTokens, decryptTokens } from '../src/token-crypto.mjs';

// Execute real SQL against SQLite. The adapter exposes D1's async statement API.
// These checks do not replace the later workerd/D1 binding checks.
function database(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('../migrations/0001_application.sql', import.meta.url), 'utf8'));
  const db = { prepare(query) {
    const statement = sql.prepare(query);
    let args = [];
    const wrapped = {
      bind(...values) { args = values; return wrapped; },
      async first() { return statement.get(...args) ?? null; },
      async all() { return { results: statement.all(...args) }; },
      async run() { return { meta: statement.run(...args) }; },
    };
    return wrapped;
  } };
  return { db, sql };
}
const connection = (id, owner, status = 'active') => ({ _id: id, _creationTime: 1,
  owner, googleId: `google-${id}`, email: `${id}@example.test`, name: id,
  tokenCipher: 'synthetic-encrypted-value', scopes: 'openid', status });
const draft = (overrides = {}) => ({ id: 'draft-1', accountId: 'mailbox-a', to: '', cc: '', bcc: '',
  subject: 'Synthetic draft', body: 'Local fixture only.', attachments: [], ...overrides });
async function setup(t) {
  const { db, sql } = database(t);
  for (const row of [connection('mailbox-a', 'owner-a'), connection('mailbox-b', 'owner-b'),
    connection('disconnected', 'owner-a', 'disconnected')]) await insertStatement(db, 'connections', row).run();
  return { db, sql, store: new MailStore(db, 'owner-a', () => 1000) };
}

test('D1 migration is reproducible and includes every legacy application table', (t) => {
  const { sql } = database(t);
  assert.equal(readFileSync(new URL('../migrations/0001_application.sql', import.meta.url), 'utf8'), migrationSQL());
  const actual = sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name).sort();
  assert.deepEqual(actual, Object.keys(tables).sort());
  assert.equal(actual.length, 19);
});
test('missing owners, foreign mailboxes, and disconnected mailboxes are rejected', async (t) => {
  const { db, store } = await setup(t);
  assert.throws(() => new MailStore(db, ''), /Sign in/);
  assert.deepEqual((await store.connections()).map((c) => c._id), ['mailbox-a']);
  for (const id of ['mailbox-b', 'disconnected', 'missing']) {
    await assert.rejects(store.connection(id), /not available/);
    await assert.rejects(store.drafts(id), /not available/);
    await assert.rejects(store.saveDraft(draft({ accountId: id })), /not available/);
  }
});
test('draft saves survive a new store and stale edits cannot overwrite them', async (t) => {
  const { db, store } = await setup(t);
  const first = await store.saveDraft(draft());
  assert.equal(first.version, 1);
  assert.deepEqual(await new MailStore(db, 'owner-a').drafts('mailbox-a'), [first]);
  assert.deepEqual(await store.saveDraft(draft()), first); // safe repeated delivery
  const second = await store.saveDraft({ ...first, body: 'Saved change.' });
  assert.equal(second.version, 2);
  await assert.rejects(store.saveDraft({ ...first, body: 'Stale change.' }), (e) => e.status === 409);
  await assert.rejects(store.saveDraft(draft({ id: 'missing', version: 7 })), (e) => e.status === 409);
  assert.equal((await store.drafts('mailbox-a'))[0].body, 'Saved change.');
});
test('competing saves with the same draft version have one winner', async (t) => {
  const { store } = await setup(t);
  const first = await store.saveDraft(draft());
  const results = await Promise.allSettled([
    store.saveDraft({ ...first, body: 'First writer' }),
    store.saveDraft({ ...first, body: 'Second writer' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
});
test('a disconnect during a save prevents the final write', async (t) => {
  const { db, sql } = await setup(t);
  const store = new MailStore(db, 'owner-a');
  const check = store.connection.bind(store);
  let checked = false;
  store.connection = async (id) => {
    const row = await check(id);
    if (!checked) { checked = true; sql.exec("UPDATE connections SET status = 'disconnected' WHERE _id = 'mailbox-a'"); }
    return row;
  };
  await assert.rejects(store.saveDraft(draft()), /not available/);
  assert.equal(sql.prepare('SELECT count(*) AS count FROM drafts').get().count, 0);
});
test('attachment ownership and metadata are verified before draft storage', async (t) => {
  const { db, store } = await setup(t);
  const file = { _id: 'file-b', _creationTime: 1, owner: 'owner-b', connectionId: 'mailbox-b',
    key: 'private/synthetic', filename: 'fixture.txt', mimeType: 'text/plain', size: 12,
    hash: 'synthetic', ready: true, createdAt: 1 };
  await insertStatement(db, 'attachments', file).run();
  const ref = { storageId: 'file-b', filename: file.filename, mimeType: file.mimeType, size: file.size };
  await assert.rejects(store.saveDraft(draft({ attachments: [ref] })), /not available/);
  await insertStatement(db, 'attachments', { ...file, _id: 'file-a', owner: 'owner-a', connectionId: 'mailbox-a' }).run();
  await assert.rejects(store.saveDraft(draft({ attachments: [{ ...ref, storageId: 'file-a', size: 1 }] })), /does not match/);
  const saved = await store.saveDraft(draft({ attachments: [{ ...ref, storageId: 'file-a' }] }));
  assert.equal(saved.attachments[0].size, 12);
});
test('draft bounds reject inline bytes, negative sizes, and oversized content', async (t) => {
  const { store } = await setup(t);
  for (const value of [draft({ body: 'x'.repeat(300001) }), draft({ remindAt: Infinity }),
    draft({ attachments: [{ filename: 'x', mimeType: 'text/plain', size: -1, storageId: 'file-a' }] }),
    draft({ attachments: [{ filename: 'x', mimeType: 'text/plain', size: 1, storageId: 'file-a', data: 'private' }] }),
    draft({ attachments: [{ filename: 'x', mimeType: 'text/plain', size: 19 * 1024 * 1024, storageId: 'file-a' }] })])
    await assert.rejects(store.saveDraft(value));
});
test('schema codecs retain optional fields, JSON, booleans, and source IDs', () => {
  const file = { _id: 'original-file-id', _creationTime: 12, owner: 'a', connectionId: 'b', key: 'k',
    filename: 'f', mimeType: 'text/plain', size: 1, hash: 'h', ready: false, createdAt: 10 };
  assert.deepEqual(decodeRow('attachments', encodeRow('attachments', file)), file);
  const row = { _id: 'original-draft-id', _creationTime: 12, owner: 'a', connectionId: 'b',
    externalId: 'draft-1', value: draft(), revision: 1, updatedAt: 12 };
  assert.deepEqual(decodeRow('drafts', encodeRow('drafts', row)), row);
  assert.throws(() => encodeRow('drafts', { unexpected: 'x' }), /Unknown field/);
});
test('recovery defaults block provider writes and jobs before network access', () => {
  for (const env of [{}, { SIMPLEHUMAN_RECOVERY_MODE: '1' }]) {
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE'])
      assert.throws(() => assertProviderRequest(env, 'gmail', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method }), (e) => e.status === 503 && e.beforeRequest);
    assert.throws(() => assertJobsEnabled(env), /paused/);
    assert.doesNotThrow(() => assertProviderRequest(env, 'gmail', 'https://gmail.googleapis.com/gmail/v1/users/me/messages'));
    assert.doesNotThrow(() => assertProviderRequest(env, 'oauth', 'https://oauth2.googleapis.com/token', { method: 'POST' }));
    assert.throws(() => assertProviderRequest(env, 'oauth', 'https://example.test/token', { method: 'POST' }));
  }
});
test('Workers token encryption reads legacy envelopes and retains owner binding', async () => {
  const key = 'ab'.repeat(32), owner = 'synthetic-owner', iv = Buffer.alloc(12, 7);
  const tokens = { accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', expiresAt: 1234 };
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from(owner));
  const data = Buffer.concat([cipher.update(JSON.stringify(tokens)), cipher.final()]);
  const envelope = [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
  assert.deepEqual(await decryptTokens(envelope, owner, key), tokens);
  const next = await encryptTokens(tokens, owner, key);
  const [nextIv, tag, ciphertext] = next.split('.').map((s) => Buffer.from(s, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), nextIv);
  decipher.setAAD(Buffer.from(owner)); decipher.setAuthTag(tag);
  assert.deepEqual(JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString()), tokens);
  await assert.rejects(decryptTokens(next, 'other-owner', key));
  await assert.rejects(decryptTokens(next, owner, 'cd'.repeat(32)));
  await assert.rejects(decryptTokens(next, owner, 'invalid'));
});
