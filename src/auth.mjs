import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './data/auth-schema.mjs';
import { APIError } from 'better-auth/api';
import { PLACEHOLDER } from './site.mjs';

// The example address in .dev.vars.example never grants access.
export const allowedEmail = (env, email) => typeof email === 'string' && !PLACEHOLDER.test(email.trim()) &&
  String(env.ALLOWED_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean).includes(email.toLowerCase());

export function createAuth(env) {
  if (!env.DB || !env.SITE_URL || !env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32)
    throw new Error('Sign-in is not configured.');
  const auth = betterAuth({
    appName: 'Simplehuman by Ceisium', baseURL: env.SITE_URL, secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(env.DB, { schema }), { provider: 'sqlite', schema, transaction: false }),
    trustedOrigins: [env.SITE_URL],
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    account: { encryptOAuthTokens: true, accountLinking: { enabled: false } },
    databaseHooks: {
      user: { create: { before: async (user) => {
        if (!user.emailVerified || !allowedEmail(env, user.email)) throw new APIError('FORBIDDEN', {message:'This account is not allowed to sign in.'});
        return {data:user};
      } } },
      session: { create: { before: async (session) => {
        const user = await env.DB.prepare('SELECT email,emailVerified FROM user WHERE id = ?').bind(session.userId).first();
        if (!user?.emailVerified || !allowedEmail(env,user.email)) throw new APIError('FORBIDDEN', {message:'This account is not allowed to sign in.'});
        return {data:session};
      } } },
    },
    rateLimit: { enabled: true, window: 10, max: 100, storage: 'database' },
    socialProviders: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? {
      google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, prompt: 'select_account' },
    } : {},
  });
  auth.allowedEmails = env;
  return auth;
}

export async function verifiedSession(auth, request) {
  const session = await auth.api.getSession({ headers: request.headers });
  return session?.user?.emailVerified === true && allowedEmail(auth.allowedEmails,session.user.email) ? session : null;
}
