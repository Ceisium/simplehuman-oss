// New deployments stay in recovery mode unless it is explicitly disabled.
// This check must run before quota admission and before network access.
export function assertProviderRequest(env, provider, input, init) {
  if (env.SIMPLEHUMAN_RECOVERY_MODE === '0') return;
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const refresh = provider === 'oauth' && method === 'POST' &&
    url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token';
  if (!['GET', 'HEAD'].includes(method) && !refresh) {
    const error = new Error('Google changes are paused during private recovery.');
    Object.assign(error, { status: 503, beforeRequest: true });
    throw error;
  }
}

export function assertJobsEnabled(env) {
  if (env.SIMPLEHUMAN_RECOVERY_MODE !== '0') throw Object.assign(
    new Error('Background jobs are paused during private recovery.'), { status: 503 });
}
