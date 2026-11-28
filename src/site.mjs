// The app's own address. `npm run setup` sets SITE_URL. A copy made with the
// Deploy to Cloudflare button does not know its address before the first
// deploy, so it uses the address of the request. Cloudflare sends a request to
// this Worker only for its own hostnames, so the request host is one of ours.
export function siteOrigin(env, request) {
  if (env.SITE_URL) return env.SITE_URL;
  const url = new URL(request.url);
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  // Use https on the internet. Plain http requests then fail the origin check.
  return `${local ? url.protocol : 'https:'}//${url.host}`;
}

export function withSite(env, request) {
  if (env.SITE_URL) return env;
  const origin = siteOrigin(env, request);
  return new Proxy(env, { get: (target, key) => key === 'SITE_URL' ? origin : Reflect.get(target, key) });
}

// Values that .dev.vars.example offers. They must never be used as real keys.
export const PLACEHOLDER = /^(|change-me|set-after-deploy|your-google-account@gmail\.com)$/i;

// What a new copy still needs. Each item is true when it is done.
// The list holds only yes/no values, never the secrets themselves.
export function setupStatus(env) {
  const set = (value) => typeof value === 'string' && !PLACEHOLDER.test(value.trim());
  const emails = String(env.ALLOWED_EMAILS || '').split(',').map((e) => e.trim()).filter(Boolean);
  const items = {
    allowedEmails: emails.length > 0 && emails.every((e) => !PLACEHOLDER.test(e) && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)),
    authSecret: set(env.BETTER_AUTH_SECRET) && env.BETTER_AUTH_SECRET.length >= 32,
    tokenKey: typeof env.MAIL_TOKEN_KEY === 'string' && /^[a-f0-9]{64}$/.test(env.MAIL_TOKEN_KEY),
    googleClientId: set(env.GOOGLE_CLIENT_ID),
    googleClientSecret: set(env.GOOGLE_CLIENT_SECRET),
  };
  return { ready: Object.values(items).every(Boolean), items };
}
