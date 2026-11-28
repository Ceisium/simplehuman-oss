// Cloudflare Access is on by default. The app answers only requests that
// Access has let in. Until the owner protects this Worker with Access, every
// page shows how to do it, and the API refuses. No mail is shown.
//
// Cloudflare Access adds a signed token (a JWT) to each request it lets in,
// in the Cf-Access-Jwt-Assertion header. The app checks the signature with
// the public keys of the owner's Access team, and checks that the token is
// for the owner's Access application (its AUD tag) and not expired. So the
// app needs two values: the team domain and the AUD tag. Setup fills them
// in. A Deploy to Cloudflare copy sets them as build variables; the setup
// page shows them.
//
// (Cloudflare's `ctx.access` cannot be used: a Worker with static assets
// never receives it.)
//
// To run without Access, the owner must turn it off on purpose:
// `"access": false` in simplehuman.config.json, or the build variable
// SIMPLEHUMAN_ACCESS=off for a Deploy to Cloudflare copy.

export function accessRequired(env) {
  return String(env.ACCESS_REQUIRED ?? 'on').toLowerCase() !== 'off';
}

const TEAM = /^[a-z0-9][a-z0-9-]*\.cloudflareaccess\.com$/i;
const AUD = /^[a-f0-9]{64}$/i;

// The owner's Access team domain and application AUD tag, or null.
export function accessSettings(env) {
  const team = String(env.ACCESS_TEAM || '').trim().replace(/^https:\/\//, '').replace(/\/$/, '').toLowerCase();
  const aud = String(env.ACCESS_AUD || '').trim().toLowerCase();
  return TEAM.test(team) && AUD.test(aud) ? { team, aud } : null;
}

// 'off', 'required' (with team and AUD), or 'not-configured'.
export function accessMode(env) {
  if (!accessRequired(env)) return 'off';
  return accessSettings(env) ? 'required' : 'not-configured';
}

const text = new TextEncoder();
const base64url = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (part) => JSON.parse(new TextDecoder().decode(base64url(part)));

// Public keys per team, kept for an hour. A token with an unknown key ID
// fetches them again, at most once a minute (Access rotates its keys).
const keyCache = new Map();
async function teamKeys(team, request, fresh = false) {
  const hit = keyCache.get(team);
  if (hit && (!fresh || Date.now() - hit.at < 60_000) && Date.now() - hit.at < 3_600_000) return hit.keys;
  const response = await request(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Access keys: ${response.status}`);
  const keys = new Map();
  for (const jwk of (await response.json()).keys || []) {
    if (jwk.kty !== 'RSA' || !jwk.kid) continue;
    keys.set(jwk.kid, await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  keyCache.set(team, { keys, at: Date.now() });
  return keys;
}

// True only for a valid Access token for this team and application.
export async function verifyAccessToken(token, { team, aud }, request = fetch, now = Date.now()) {
  try {
    const [head, body, signature, extra] = String(token || '').split('.');
    if (!signature || extra !== undefined) return false;
    const header = json(head);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false;
    let key = (await teamKeys(team, request)).get(header.kid);
    if (!key) key = (await teamKeys(team, request, true)).get(header.kid);
    if (!key) return false;
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, base64url(signature), text.encode(`${head}.${body}`))) return false;
    const claims = json(body), seconds = now / 1000;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    return claims.iss === `https://${team}` && audiences.includes(aud)
      && typeof claims.exp === 'number' && claims.exp > seconds - 30
      && (claims.nbf === undefined || claims.nbf <= seconds + 30);
  } catch {
    return false;
  }
}

// The team and AUD in a token, without checking it. The setup page shows
// them to the person who just came through Access, to copy into settings.
export function tokenHints(token) {
  try {
    const claims = json(String(token).split('.')[1]);
    const team = String(claims.iss || '').replace(/^https:\/\//, '');
    const aud = (Array.isArray(claims.aud) ? claims.aud : [claims.aud]).find((a) => AUD.test(String(a)));
    return TEAM.test(team) && aud ? { team, aud } : null;
  } catch {
    return null;
  }
}

// Returns a Response that stops the request, or null to let it through.
export async function accessGate(request, env, request_ = fetch) {
  const mode = accessMode(env);
  if (mode === 'off') return null;
  const url = new URL(request.url);
  // The health check shows only that the app runs and the Access mode.
  if (url.pathname === '/api/health') return null;
  const token = request.headers.get('cf-access-jwt-assertion');
  if (mode === 'required' && token && await verifyAccessToken(token, accessSettings(env), request_)) return null;
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' };
  if (url.pathname.startsWith('/api/'))
    return Response.json({ ok: false, error: 'Cloudflare Access did not let this request in.', access: mode }, { status: 403, headers });
  const page = mode === 'required' ? deniedPage(url.host) : setupPage(url.host, token ? tokenHints(token) : null);
  return new Response(page, { status: 403, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
}

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function shell(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>
:root{color-scheme:light dark;--bg:#fbfaf9;--fg:#1c1917;--muted:#6b6560;--line:#e7e3df;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#141210;--fg:#f2efec;--muted:#a59f99;--line:#2c2825;--card:#1b1916}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:620px;margin:0 auto;padding:56px 16px}
h1{font-size:22px;line-height:1.3;margin:0 0 8px}h2{font-size:15px;margin:28px 0 8px}
p,li,dd{color:var(--muted)}strong,code,dt{color:var(--fg)}ol{padding-left:20px}li{margin:6px 0}
code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:1px 5px;overflow-wrap:anywhere}
dl{margin:8px 0}dt{font-weight:600;margin-top:10px}dd{margin:4px 0 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:4px 20px 12px;margin-top:20px}
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

export function setupPage(host, hints = null) {
  const values = hints
    ? `<div class="card">
<h2>Access is on. One more step</h2>
<p>Cloudflare Access let you in. Tell the app which Access application to trust. Add these two build variables in <strong>Workers &amp; Pages → this Worker → Settings → Build → Variables</strong>, then deploy again (<strong>Deployments → Retry build</strong>, or push to your copy):</p>
<dl>
<dt><code>SIMPLEHUMAN_ACCESS_TEAM</code></dt><dd><code>${escape(hints.team)}</code></dd>
<dt><code>SIMPLEHUMAN_ACCESS_AUD</code></dt><dd><code>${escape(hints.aud)}</code></dd>
</dl>
<p>With the setup command, run <code>npm run setup -- deploy</code> instead. It fills these in.</p>
</div>`
    : `<div class="card">
<h2>1. Turn on Access</h2>
<ol>
<li>In the Cloudflare dashboard, open <strong>Workers &amp; Pages</strong> and select this Worker.</li>
<li>Open the <strong>Access</strong> tab (or <strong>Settings → Domains &amp; Routes</strong>) and select <strong>Protect this Worker behind Access</strong>. If Cloudflare asks, set up Zero Trust first.</li>
<li>Choose <strong>All traffic</strong>. Add a policy that allows only your own email addresses. Apply it.</li>
<li>Reload this page. Cloudflare asks you to sign in. This page then shows two values for step 2.</li>
</ol>
<h2>2. Tell the app to trust it</h2>
<p>Add the two values as build variables and deploy again. The setup command (<code>npm run setup -- deploy</code>) does this for you.</p>
</div>`;
  return shell('Protect Simplehuman with Cloudflare Access', `<h1>Protect this app with Cloudflare Access</h1>
<p>Simplehuman is running at <code>${escape(host)}</code>. It shows your mail only behind Cloudflare Access, so nobody else can reach it. Access is free for up to 50 people.</p>
${values}
<h2>Why</h2>
<p>Access checks who you are before any request reaches the app. The app also checks your Google account, so you have two locks.</p>
<h2>Run without Access</h2>
<p>Not recommended. To turn the check off on purpose, set the build variable <code>SIMPLEHUMAN_ACCESS</code> to <code>off</code> (Deploy to Cloudflare copy), or <code>"access": false</code> in <code>simplehuman.config.json</code> (setup command). Then deploy again.</p>`);
}

export function deniedPage(host) {
  return shell('Sign in through Cloudflare Access', `<h1>Sign in through Cloudflare Access</h1>
<p>This copy of Simplehuman at <code>${escape(host)}</code> answers only requests that its Cloudflare Access application let in. This request did not come through it, or the sign-in expired.</p>
<p>Reload the page to sign in again. If this page stays, check that the Access application covers this address, and that the team domain and AUD tag in the app settings match it.</p>`);
}
