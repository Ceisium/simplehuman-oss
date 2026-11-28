// Versions and the "Update available" notice.
//
// The app asks GitHub for the newest Simplehuman release at most once every
// 12 hours. The request sends nothing about you or your mail.

export const UPSTREAM = 'Ceisium/simplehuman-oss';

// Compares "1.2.3" style versions (a leading "v" is fine). Returns -1, 0 or 1.
export function compareVersions(a, b) {
  const parts = (v) => String(v).replace(/^v/, '').split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1;
  return 0;
}

export const isVersion = (v) => /^v?\d+\.\d+\.\d+$/.test(String(v || ''));

const TTL = 12 * 60 * 60;

export async function latestRelease(env, request = fetch, cache = globalThis.caches?.default) {
  const current = env.APP_VERSION;
  if (!isVersion(current)) return null;
  const key = new Request(`https://simplehuman.invalid/latest-release/${UPSTREAM}`);
  let release = null;
  try {
    const hit = await cache?.match(key);
    if (hit) release = await hit.json();
  } catch {}
  if (!release) {
    try {
      const response = await request(`https://api.github.com/repos/${UPSTREAM}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'simplehuman-update-check' },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return null;
      const body = await response.json();
      if (!isVersion(body.tag_name) || !/^https:\/\/github\.com\//.test(body.html_url || '')) return null;
      release = { version: body.tag_name.replace(/^v/, ''), url: body.html_url };
      await cache?.put(key, Response.json(release, { headers: { 'Cache-Control': `max-age=${TTL}` } })).catch(() => {});
    } catch {
      return null;
    }
  }
  return { ...release, newer: compareVersions(release.version, current) > 0 };
}
