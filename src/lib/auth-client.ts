import { createAuthClient } from 'better-auth/react';
// The Cloudflare backend uses Better Auth directly, without the Convex plugin.
export const authClient = createAuthClient();
