import astro from '@astrojs/cloudflare/entrypoints/server';
import { accessGate } from './access.mjs';
export { Mailbox, ProviderGate, Collaboration } from './backend/objects';

// Every request passes the Cloudflare Access check first (see access.mjs).
export default {
  async fetch(request: Request, env: Record<string, unknown>, ctx: ExecutionContext) {
    return (await accessGate(request, env)) ?? astro.fetch(request, env as never, ctx);
  },
} satisfies ExportedHandler<Record<string, unknown>>;
