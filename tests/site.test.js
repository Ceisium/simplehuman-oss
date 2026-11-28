import test from 'node:test';
import assert from 'node:assert/strict';
import { setupStatus, siteOrigin, withSite } from '../src/site.mjs';
import { allowedEmail } from '../src/auth.mjs';

const ready = {
  ALLOWED_EMAILS: 'owner@example.test',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  MAIL_TOKEN_KEY: 'ab'.repeat(32),
  GOOGLE_CLIENT_ID: '123-abc.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'synthetic-secret',
};

test('a configured SITE_URL always wins', () => {
  const env = { SITE_URL: 'https://mail.example.test' };
  assert.equal(siteOrigin(env, new Request('https://other.example.test/x')), 'https://mail.example.test');
  assert.equal(withSite(env, new Request('https://other.example.test/x')), env);
});

test('without SITE_URL, the request host is used over https', () => {
  const request = new Request('http://simplehuman.example.workers.dev/api/health');
  assert.equal(siteOrigin({}, request), 'https://simplehuman.example.workers.dev');
  const env = withSite({ DB: 'db-binding' }, request);
  assert.equal(env.SITE_URL, 'https://simplehuman.example.workers.dev');
  assert.equal(env.DB, 'db-binding');
  assert.equal(siteOrigin({}, new Request('http://127.0.0.1:3000/')), 'http://127.0.0.1:3000');
});

test('setup is ready only when every value is real', () => {
  assert.equal(setupStatus(ready).ready, true);
  const examples = { ALLOWED_EMAILS: 'your-google-account@gmail.com', BETTER_AUTH_SECRET: 'change-me',
    MAIL_TOKEN_KEY: 'change-me', GOOGLE_CLIENT_ID: 'set-after-deploy', GOOGLE_CLIENT_SECRET: 'set-after-deploy' };
  const status = setupStatus(examples);
  assert.equal(status.ready, false);
  assert.deepEqual(Object.values(status.items), [false, false, false, false, false]);
  assert.equal(setupStatus({ ...ready, MAIL_TOKEN_KEY: 'AB'.repeat(32) }).items.tokenKey, false);
  assert.equal(setupStatus({ ...ready, BETTER_AUTH_SECRET: 'short' }).items.authSecret, false);
  assert.equal(setupStatus({ ...ready, ALLOWED_EMAILS: ' , ' }).items.allowedEmails, false);
});

test('the status never holds secret values', () => {
  const text = JSON.stringify(setupStatus(ready));
  for (const value of Object.values(ready)) assert.equal(text.includes(value), false);
});

test('the example email never grants access', () => {
  assert.equal(allowedEmail({ ALLOWED_EMAILS: 'your-google-account@gmail.com' }, 'your-google-account@gmail.com'), false);
  assert.equal(allowedEmail({ ALLOWED_EMAILS: 'owner@example.test' }, 'owner@example.test'), true);
});
