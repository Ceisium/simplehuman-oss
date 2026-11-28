// Local development only: lets /preview (demo mail in the browser) try the
// real AI features with OPENAI_API_KEY from .dev.vars. Never in production.
import { env } from 'cloudflare:workers';
import { cleanThread, aiConfigured, previewLabel, extractFacts, decideInsight, suggestReplies, draftEmail, polishEmail, summarizeThread, POLISH_STYLES } from '../../backend/ai.mjs';

const cache = new Map<string, unknown>();
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST({ request }: { request: Request }) {
  if (!import.meta.env.DEV && !import.meta.env.SIMPLEHUMAN_DEMO_BUILD) return new Response('Not found', { status: 404 });
  const url = new URL(request.url);
  const extra = String(import.meta.env.SIMPLEHUMAN_DEV_HOSTS || '').split(',').filter(Boolean);
  const local = ['127.0.0.1', 'localhost'].includes(url.hostname) || extra.some((h) => h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h);
  if (!local || request.headers.get('x-simplehuman-request') !== '1')
    return json({ error: 'Local requests only.' }, 403);
  if (!aiConfigured(env)) return json({ error: 'Add OPENAI_API_KEY to .dev.vars to try AI locally.' }, 400);
  const { method, args = {} } = (await request.json()) as { method: string; args?: any };
  try {
    if (method === 'STATUS') return json({ ready: true });
    if (method === 'INSIGHTS') {
      const out: Record<string, unknown> = {};
      await Promise.all((args.items || []).slice(0, 60).map(async (item: any) => {
        const thread = cleanThread(item.thread), key = JSON.stringify([item.id, thread.messages.at(-1)?.id, item.classifiers]);
        if (!cache.has(key)) cache.set(key, await decideInsight(env, thread, String(item.me).toLowerCase(), item.base, item.classifiers || []).catch(() => null));
        if (cache.get(key)) out[item.id] = cache.get(key);
      }));
      return json(out);
    }
    if (method === 'AI_FACTS') {
      const out: Record<string, unknown> = {};
      await Promise.all((args.items || []).slice(0, 40).map(async (item: any) => {
        const thread = cleanThread(item.thread), key = JSON.stringify(['facts', item.accountId, thread.id, thread.messages.at(-1)?.id]);
        if (!cache.has(key)) cache.set(key, await extractFacts(env, thread, String(item.me || '').toLowerCase()).catch(() => null));
        if (cache.get(key)) out[`${item.accountId}:${thread.id}`] = cache.get(key);
      }));
      return json(out);
    }
    if (method === 'AI_LABEL_PREVIEW') {
      const out: Record<string, boolean> = {};
      await Promise.all((args.items || []).slice(0, 30).map(async (item: any) => {
        out[`${item.accountId}:${item.thread.id}`] = await previewLabel(env, cleanThread(item.thread), String(item.me || '').toLowerCase(), args.classifier).catch(() => false);
      }));
      return json(out);
    }
    const thread = args.thread ? cleanThread(args.thread) : null, me = String(args.me || '').toLowerCase(), name = String(args.name || 'Alex');
    if (method === 'AI_SUGGEST' && thread) return json({ options: await suggestReplies(env, thread, me, name) });
    if (method === 'AI_SUMMARY' && thread) return json(await summarizeThread(env, thread, me));
    if (method === 'AI_DRAFT') return json({ text: await draftEmail(env, { thread, me, name, prompt: String(args.prompt || ''), current: String(args.current || '') }) });
    if (method === 'AI_POLISH' && POLISH_STYLES.includes(args.style)) return json({ text: await polishEmail(env, { text: String(args.text || ''), style: args.style }) });
    return json({ error: 'Unknown operation.' }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'The AI request failed.' }, 502);
  }
}
