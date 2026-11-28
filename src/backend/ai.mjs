// Optional AI for Simplehuman. Off unless the owner sets OPENAI_API_KEY and
// turns AI on in Settings. Mail text leaves Cloudflare only for these calls.
//
// - Decisions API (gpt-6-luna): fast typed answers for category, "needs
//   action", urgency and the owner's own label classifiers.
// - Responses API (gpt-6-luna): drafting, polishing, reply suggestions and
//   thread summaries. Short outputs, low reasoning effort.
import { CATEGORIES, ACTION_KINDS, urgencyOf, findDue, reasonFor } from '../core/insights.js';

export const AI_MODEL = 'gpt-6-luna';
const API = 'https://api.openai.com/v1';

// Mail sent from the browser for classification: metadata and short text only.
export function cleanThread(t) {
  if (!t || typeof t !== 'object' || typeof t.id !== 'string') throw new Error('Invalid conversation.');
  const str = (v, n) => String(v ?? '').slice(0, n);
  return {
    id: str(t.id, 200), subject: str(t.subject, 500), snippet: str(t.snippet, 500), date: Number(t.date) || Date.now(),
    labels: (Array.isArray(t.labels) ? t.labels : []).slice(0, 40).map((l) => str(l, 100)),
    messages: (Array.isArray(t.messages) ? t.messages : []).slice(-6).map((m) => ({
      id: str(m.id, 200), from: { name: str(m.from?.name, 200), email: str(m.from?.email, 320) }, to: str(m.to, 2000), cc: str(m.cc, 2000),
      date: Number(m.date) || 0, snippet: str(m.snippet, 500), text: str(m.visibleText || m.text, 6000), unsubscribe: m.unsubscribe ? 'yes' : '',
      bulk: !!m.bulk,
      attachments: (Array.isArray(m.attachments) ? m.attachments : []).slice(0, 20).map((a) => ({ filename: str(a.filename, 200), mimeType: str(a.mimeType, 100) })),
    })),
  };
}
export const aiConfigured = (env) => typeof env?.OPENAI_API_KEY === 'string' && env.OPENAI_API_KEY.trim().length > 20;

async function openai(env, path, body, transport = fetch, timeout = 30000) {
  const response = await transport(`${API}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY.trim()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status === 429 ? 'The AI service is busy. Try again soon.' : 'The AI request failed.');
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }
  return value;
}

// The text the model reads: headers plus the newest messages, without quotes.
export function threadText(thread, me, limit = 3500) {
  const parts = [];
  for (const m of thread.messages.slice(-4)) {
    const body = String(m.visibleText || m.text || m.snippet || '')
      .split('\n').filter((l) => !/^\s*>/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    parts.push(`From: ${m.from?.name || ''} <${m.from?.email || ''}>${String(m.from?.email || '').toLowerCase() === me ? ' (the user)' : ''}\nTo: ${m.to || ''}${m.cc ? `\nCc: ${m.cc}` : ''}\nDate: ${new Date(m.date).toISOString()}\n${m.unsubscribe || m.bulk ? 'Mailing list: yes\n' : ''}${(m.attachments || []).length ? `Attachments: ${m.attachments.map((a) => a.filename).join(', ')}\n` : ''}\n${body}`);
  }
  const text = `Subject: ${thread.subject}\n\n${parts.join('\n\n---\n\n')}`;
  return text.length > limit ? text.slice(0, limit) + '\n[truncated]' : text;
}

const CATEGORY_HELP = {
  person: 'a personal message written by a human to the user',
  work: 'a message from a colleague, client or teammate about work',
  finance: 'bills, statements, receipts, invoices, payouts, refunds, bank and payment notices',
  subscription: 'subscription renewals, plan or price changes, trials, memberships, cancellations',
  travel: 'flights, hotels, trains, rental cars, itineraries, check-in',
  package: 'orders shipping, deliveries, tracking, returns, customs',
  security: 'sign-in alerts, password changes, verification codes, suspicious activity, phishing',
  calendar: 'meeting invitations, event RSVPs, schedule changes, appointments',
  newsletter: 'newsletters and digests the user subscribed to',
  promotion: 'marketing, sales, discounts, offers, even when they shout "urgent"',
  social: 'social network and community notifications (mentions, comments, followers)',
  notification: 'automated updates from apps and services that need no reply',
};

function questions(classifiers) {
  return [
    { type: 'choice', name: 'category', instructions: 'Which kind of email is this, for the user?',
      choices: CATEGORIES.map(([value]) => ({ value, description: CATEGORY_HELP[value] })) },
    { type: 'predicate', name: 'needs_action', instructions: 'Is the user personally expected to do something about this email now: reply to a direct question or request, pay, approve, sign, schedule, RSVP, review, or confirm? Answer no for newsletters, promotions, receipts that need nothing, FYI messages, automated notices that need nothing, and threads where the user sent the last message.' },
    { type: 'choice', name: 'action_kind', instructions: 'If the user must act, what is the main action?',
      choices: [...Object.keys(ACTION_KINDS).map((value) => ({ value, description: ACTION_KINDS[value] })), { value: 'none', description: 'nothing to do' }] },
    { type: 'score', name: 'urgency', instructions: 'How time-sensitive is the action for the user?',
      levels: [
        { label: 'None', description: 'no deadline or no action' },
        { label: 'Later', description: 'can wait more than a few days' },
        { label: 'Soon', description: 'within a few days' },
        { label: 'Now', description: 'today or overdue' },
      ] },
    { type: 'predicate', name: 'important', instructions: 'Would this user want this email in a short list of the most important mail today?' },
    ...classifiers.map((c, i) => ({ type: 'predicate', name: `label_${i}`, instructions: `Does this email belong to the user's label "${c.name}"? The label means: ${c.description}` })),
  ];
}

// Refine a rules insight with the Decisions API. Returns a new insight.
export async function decideInsight(env, thread, me, base, classifiers = [], transport = fetch) {
  const active = classifiers.filter((c) => c.enabled !== false && c.description);
  const result = await openai(env, 'decisions', {
    model: AI_MODEL,
    input: [{ role: 'user', content: [{ type: 'input_text', text: `The user's address is ${me}.\n\n${threadText(thread, me)}` }] }],
    questions: questions(active),
  }, transport);
  const answers = Object.fromEntries((result.answers || []).map((a) => [a.name, a]));
  const category = answers.category?.type === 'choice' ? answers.category.choice : base.category;
  const needs = (answers.needs_action?.probability ?? 0) >= 0.6;
  const kindAnswer = answers.action_kind?.choice;
  const kind = needs ? (kindAnswer && kindAnswer !== 'none' ? kindAnswer : base.actionKind || 'reply') : null;
  const score = answers.urgency?.score ?? 0;
  let due = needs ? base.due : null;
  if (needs && !due && kind) due = findDue(threadText(thread, me), thread.date);
  const urgency = needs ? (due ? urgencyOf(due) : score >= 2.4 ? 'today' : score >= 1.6 ? 'soon' : 'later') : null;
  const labels = active.filter((_, i) => (answers[`label_${i}`]?.probability ?? 0) >= 0.6).map((c) => c.id);
  return {
    ...base,
    source: 'ai',
    category: CATEGORIES.some(([v]) => v === category) ? category : base.category,
    needsAction: needs,
    actionKind: kind,
    reason: needs ? (base.actionKind === kind && base.reason ? base.reason : reasonFor(kind, category, thread, base.facts || {}, due, me) || ACTION_KINDS[kind] || '') : '',
    due,
    urgency,
    important: needs || (answers.important?.probability ?? 0) >= 0.6,
    labels,
  };
}

// Responses API helper: returns the text of the first message.
async function respond(env, body, transport) {
  const value = await openai(env, 'responses', { model: AI_MODEL, reasoning: { effort: 'low' }, ...body }, transport, 45000);
  const text = value.output_text ?? (value.output || []).filter((o) => o.type === 'message')
    .flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
  if (!text) throw new Error('The AI did not return text.');
  return text;
}
const schema = (name, properties) => ({ format: { type: 'json_schema', name, strict: true,
  schema: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } } });

const VOICE = 'Write like a busy, kind professional. Plain words, short sentences, no filler, no emojis, no subject line, no placeholders like [Name]. Match the language of the thread.';

export async function suggestReplies(env, thread, me, name, transport = fetch) {
  const text = await respond(env, {
    instructions: `You suggest replies for ${name} <${me}>. Give 3 different short replies (1-3 sentences each) that answer what was asked. ${VOICE} Sign off with "${name.split(' ')[0]}".`,
    input: threadText(thread, me),
    text: schema('replies', { options: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'body'],
      properties: { label: { type: 'string', description: '2-3 word label, e.g. "Yes, Friday"' }, body: { type: 'string' } } } } }),
  }, transport);
  return JSON.parse(text).options.slice(0, 3);
}

export async function draftEmail(env, { thread, me, name, prompt, current }, transport = fetch) {
  return respond(env, {
    instructions: `You write an email body for ${name} <${me}>. Follow the user's instruction. ${VOICE} Sign off with "${name.split(' ')[0]}". Return only the body.`,
    input: `${thread ? `Thread so far:\n${threadText(thread, me)}\n\n` : ''}${current ? `Current draft:\n${current}\n\n` : ''}Instruction: ${prompt}`,
  }, transport);
}

const POLISH = {
  fix: 'Fix spelling, grammar and punctuation only. Keep every word choice and the tone otherwise.',
  shorter: 'Make it about half as long. Keep every fact, request and date.',
  clearer: 'Make it clearer and easier to scan. Keep the meaning, facts and tone.',
  friendlier: 'Make it warmer and friendlier, without being gushy. Keep every fact.',
  formal: 'Make it more formal and polished. Keep every fact.',
};
export const POLISH_STYLES = Object.keys(POLISH);
export async function polishEmail(env, { text, style }, transport = fetch) {
  if (!POLISH[style]) throw new Error('Unknown style.');
  return respond(env, {
    instructions: `Rewrite the email body. ${POLISH[style]} Keep the greeting, sign-off, names, links and numbers. Return only the new body.`,
    input: text,
  }, transport);
}

export async function summarizeThread(env, thread, me, transport = fetch) {
  const text = await respond(env, {
    instructions: 'Summarize this email thread for the user in at most 3 short bullet points: what happened, what is decided, and what is asked of the user (if anything). Plain words. No preamble.',
    input: threadText(thread, me, 9000),
    text: schema('summary', { points: { type: 'array', items: { type: 'string' } }, ask: { type: ['string', 'null'], description: 'what the user is asked to do, or null' } }),
  }, transport);
  const value = JSON.parse(text);
  return { points: value.points.slice(0, 3), ask: value.ask || '' };
}

// One question per label, for the label builder's preview. Nothing is cached.
export async function previewLabel(env, thread, me, classifier, transport = fetch) {
  const result = await openai(env, 'decisions', {
    model: AI_MODEL,
    input: [{ role: 'user', content: [{ type: 'input_text', text: `The user's address is ${me}.\n\n${threadText(thread, me, 2000)}` }] }],
    questions: [{ type: 'predicate', name: 'label', instructions: `Does this email belong to the user's label "${classifier.name}"? The label means: ${classifier.description}` }],
  }, transport);
  return (result.answers?.[0]?.probability ?? 0) >= 0.6;
}

// Facts for the views (amounts, dates, plans, trips, parcels), read by
// gpt-6-luna with a strict schema. Used only for mail already sorted into a
// view's category. Dates come back as YYYY-MM-DD and become timestamps.
const nullable = (type) => ({ type: [type, 'null'] });
const FACTS_SCHEMA = schema('facts', {
  kind: { type: 'string', enum: ['charge', 'bill', 'refund', 'statement', 'payout', 'notice', 'other'] },
  amount: nullable('number'),
  currency: nullable('string'),
  merchant: nullable('string'),
  plan: nullable('string'),
  period: { type: 'string', enum: ['monthly', 'yearly', 'weekly', 'one-time', 'unknown'] },
  status: { type: 'string', enum: ['active', 'trial', 'cancelled', 'failed', 'unknown'] },
  due_on: nullable('string'),
  renews_on: nullable('string'),
  trial_ends_on: nullable('string'),
  price_change: nullable('string'),
  trip: { type: ['object', 'null'], additionalProperties: false, required: ['kind', 'from', 'to', 'departs', 'confirmation', 'carrier'],
    properties: { kind: { type: 'string', enum: ['flight', 'train', 'hotel', 'car', 'other'] }, from: nullable('string'), to: nullable('string'), departs: nullable('string'), confirmation: nullable('string'), carrier: nullable('string') } },
  package: { type: ['object', 'null'], additionalProperties: false, required: ['status', 'carrier', 'eta', 'tracking'],
    properties: { status: { type: 'string', enum: ['ordered', 'in_transit', 'out_for_delivery', 'delivered', 'delayed', 'attempted', 'customs', 'return'] }, carrier: nullable('string'), eta: nullable('string'), tracking: nullable('string') } },
  event: { type: ['object', 'null'], additionalProperties: false, required: ['title', 'starts'], properties: { title: nullable('string'), starts: nullable('string') } },
});
const day = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const at = Date.parse(v.length === 10 ? `${v}T12:00:00` : v);
  return Number.isFinite(at) ? at : null;
};
export async function extractFacts(env, thread, me, transport = fetch) {
  const sent = new Date(thread.messages.at(-1)?.date || thread.date).toISOString().slice(0, 10);
  const text = await respond(env, {
    instructions: `Read this email and return the facts asked for. The latest message was sent on ${sent}; resolve relative dates against it and write dates as YYYY-MM-DD. kind "charge" means money already taken (a receipt); "bill" means money still to pay. Use null when the email does not say. Never guess an amount.`,
    input: threadText(thread, me, 4000),
    text: FACTS_SCHEMA,
  }, transport);
  const v = JSON.parse(text);
  return {
    source: 'ai',
    kind: v.kind,
    ...(v.amount != null && v.amount > 0 ? { amount: v.amount.toFixed(2), currency: (v.currency || 'USD').toUpperCase().slice(0, 3) } : {}),
    ...(v.merchant ? { merchant: v.merchant.slice(0, 80) } : {}),
    ...(v.plan ? { plan: v.plan.slice(0, 80) } : {}),
    ...(v.period !== 'unknown' ? { period: v.period } : {}),
    ...(v.status !== 'unknown' ? { status: v.status } : {}),
    ...(day(v.due_on) ? { dueOn: day(v.due_on) } : {}),
    ...(day(v.renews_on) ? { renewsOn: day(v.renews_on) } : {}),
    ...(day(v.trial_ends_on) ? { trialEndsOn: day(v.trial_ends_on) } : {}),
    ...(v.price_change ? { priceChange: v.price_change.slice(0, 40) } : {}),
    ...(v.trip ? { trip: { ...v.trip, departs: day(v.trip.departs) } } : {}),
    ...(v.package ? { package: { ...v.package, eta: day(v.package.eta) } } : {}),
    ...(v.event ? { event: { title: v.event.title || thread.subject, starts: day(v.event.starts) } } : {}),
  };
}
