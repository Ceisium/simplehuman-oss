import test from "node:test";
import assert from "node:assert/strict";
import { MailService, cleanClassifier, cleanViews } from "../src/core/service.js";
import { createDatabase } from "../src/core/demo.js";
import { cleanThread, aiConfigured, decideInsight, polishEmail, suggestReplies, threadText, AI_MODEL } from "../src/backend/ai.mjs";
import { analyzeThread } from "../src/core/insights.js";

function service() {
  let db = createDatabase();
  return new MailService({
    storage: { get: async () => structuredClone(db), set: async (v) => { db = structuredClone(v); } },
    auth: {},
  });
}

test("labels must have a name and a description or a rule", async () => {
  assert.throws(() => cleanClassifier({ name: "" }), /name/);
  assert.throws(() => cleanClassifier({ name: "Clients" }), /Describe/);
  const c = cleanClassifier({ name: "  Clients  ", description: "Mail from clients", color: "purple-ish" });
  assert.equal(c.name, "Clients");
  assert.equal(c.color, "gray");
  const s = service();
  const state = await s.call("CLASSIFIER_SAVE", { classifier: { name: "Receipts", rule: { words: "receipt" } } });
  assert.equal(state.classifiers.length, 1);
  const after = await s.call("CLASSIFIER_DELETE", { id: state.classifiers[0].id });
  assert.equal(after.classifiers.length, 0);
});

test("view and AI settings are cleaned", async () => {
  assert.deepEqual(cleanViews({ enabled: ["spending", "nope", "spending", "travel"] }), { enabled: ["spending", "travel"] });
  const s = service();
  const state = await s.call("SETTINGS", { settings: { ai: { enabled: "yes" }, views: { enabled: "travel" } } });
  assert.deepEqual(state.settings.ai, { enabled: false });
  assert.deepEqual(state.settings.views.enabled, []);
});

test("Not an action is stored per conversation or per sender, and can be undone", async () => {
  const s = service();
  let state = await s.call("ACTION_OVERRIDE", { key: "a:t:m" });
  assert.equal(state.actionOverrides.threads["a:t:m"], true);
  state = await s.call("ACTION_OVERRIDE", { sender: "Bills@Bank.example" });
  assert.equal(state.actionOverrides.senders["bills@bank.example"], true);
  state = await s.call("ACTION_OVERRIDE", { key: "a:t:m", value: false });
  assert.equal(state.actionOverrides.threads["a:t:m"], undefined);
});

test("the demo service lists all accounts at once and gives rule insights", async () => {
  const s = service();
  const all = await s.call("LIST_ALL", { query: "in:inbox", pageSize: 10 });
  assert.equal(all.results.length, 3);
  assert.ok(all.results.every((r) => r.threads.length === 10 && r.nextPageToken === "10"));
  const t = all.results[1].threads[0];
  const insights = await s.call("INSIGHTS", { items: [{ accountId: all.results[1].accountId, threadId: t.id }] });
  assert.ok(insights[`${all.results[1].accountId}:${t.id}`].category);
});

const sample = {
  id: "t1", subject: "Q4 plan", snippet: "", date: Date.now(), labels: ["INBOX"],
  messages: [{ id: "m1", from: { name: "Maya Patel", email: "maya@client.example" }, to: "alex@studio.example", cc: "", date: Date.now(),
    text: "Hi Alex,\nCould you review the Q4 plan by Friday?\n\n> old quoted text", html: "<b>x</b>", attachments: [] }],
};

test("AI is off without a key, and only short text leaves for the model", () => {
  assert.equal(aiConfigured({}), false);
  assert.equal(aiConfigured({ OPENAI_API_KEY: "sk-" + "x".repeat(40) }), true);
  const clean = cleanThread({ ...sample, messages: [{ ...sample.messages[0], text: "y".repeat(9000) }] });
  assert.equal(clean.messages[0].text.length, 6000);
  assert.equal("html" in clean.messages[0], false);
  const text = threadText(sample, "alex@studio.example");
  assert.match(text, /Could you review/);
  assert.doesNotMatch(text, /old quoted text/);
  assert.throws(() => cleanThread({}), /Invalid conversation/);
});

const env = { OPENAI_API_KEY: "sk-" + "x".repeat(40) };
function fakeOpenAI(reply) {
  const calls = [];
  const transport = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    return new Response(JSON.stringify(reply(url, JSON.parse(init.body))), { status: 200 });
  };
  return { calls, transport };
}

test("Decisions answers refine the rules insight and the owner's labels", async () => {
  const { calls, transport } = fakeOpenAI(() => ({
    answers: [
      { type: "choice", name: "category", choice: "work" },
      { type: "predicate", name: "needs_action", probability: 0.93 },
      { type: "choice", name: "action_kind", choice: "review" },
      { type: "score", name: "urgency", score: 2.6 },
      { type: "predicate", name: "important", probability: 0.8 },
      { type: "predicate", name: "label_0", probability: 0.91 },
      { type: "predicate", name: "label_1", probability: 0.2 },
    ],
  }));
  const base = analyzeThread(sample, { me: "alex@studio.example" });
  const result = await decideInsight(env, sample, "alex@studio.example", base,
    [{ id: "c1", name: "Clients", description: "client mail" }, { id: "c2", name: "Travel", description: "trips" }], transport);
  assert.equal(calls[0].url, "https://api.openai.com/v1/decisions");
  assert.equal(calls[0].body.model, AI_MODEL);
  assert.equal(AI_MODEL, "gpt-6-luna");
  assert.equal(calls[0].body.questions.filter((q) => q.name.startsWith("label_")).length, 2);
  assert.equal(result.source, "ai");
  assert.equal(result.category, "work");
  assert.equal(result.actionKind, "review");
  assert.deepEqual(result.labels, ["c1"]);
  assert.ok(result.reason.length > 3);
});

test("writing helpers use the Responses API and return text", async () => {
  const { calls, transport } = fakeOpenAI((url, body) => ({
    output: [{ type: "message", content: [{ type: "output_text", text: body.text?.format ? JSON.stringify({ options: [{ label: "Yes", body: "Yes, Friday works." }] }) : "Shorter text." }] }],
  }));
  assert.equal(await polishEmail(env, { text: "A long text.", style: "shorter" }, transport), "Shorter text.");
  await assert.rejects(polishEmail(env, { text: "x", style: "rude" }, transport), /Unknown style/);
  const options = await suggestReplies(env, sample, "alex@studio.example", "Alex Morgan", transport);
  assert.deepEqual(options, [{ label: "Yes", body: "Yes, Friday works." }]);
  assert.equal(calls[0].url, "https://api.openai.com/v1/responses");
  assert.deepEqual(calls[0].body.reasoning, { effort: "low" });
});

test("an AI error never leaks the provider message", async () => {
  const transport = async () => new Response(JSON.stringify({ error: { message: "secret detail" } }), { status: 500 });
  await assert.rejects(polishEmail(env, { text: "x", style: "fix" }, transport), (e) => e.message === "The AI request failed." && e.status === 502);
});
