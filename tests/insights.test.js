import test from "node:test";
import assert from "node:assert/strict";
import { analyzeThread, findAmount, findDue, ruleMatches, looksHuman, relativeDay } from "../src/core/insights.js";
import { DEMO_ACCOUNTS, fixtureThreads, fixtureExpectations, fillDates } from "../src/core/demo-fixtures.js";

const HOUR = 3600000;
const now = Date.parse("2026-11-16T15:00:00Z");
const me = "alex@studio.example";
const thread = (messages, extra = {}) => ({
  id: "t1",
  subject: messages[0].subject || "Hello",
  snippet: "",
  date: messages.at(-1).date,
  labels: ["INBOX", "UNREAD"],
  messages: messages.map((m, i) => ({ id: `m${i}`, to: me, cc: "", attachments: [], labels: [], html: "", ...m })),
  ...extra,
});
const person = { name: "Maya Patel", email: "maya.patel@client.example" };

test("the rules agree with the fixture ground truth", () => {
  const exp = fixtureExpectations(now);
  let total = 0, category = 0, action = 0;
  for (const a of DEMO_ACCOUNTS)
    for (const t of fixtureThreads(a.key, a.email, a.id, now)) {
      const e = exp[t.fixture], r = analyzeThread(t, { me: a.email, now });
      total++;
      if (r.category === e.category || (["person", "work"].includes(r.category) && ["person", "work"].includes(e.category))) category++;
      if (r.needsAction === !!e.needsAction) action++;
    }
  assert.ok(total > 180);
  assert.ok(category / total >= 0.8, `category ${category}/${total}`);
  assert.ok(action / total >= 0.88, `needs action ${action}/${total}`);
});

test("a direct question from a person needs a reply; the last word from you does not", () => {
  const asked = thread([{ from: person, subject: "Q4 plan", text: "Could you look at the plan by Friday?", date: now - HOUR }]);
  const r = analyzeThread(asked, { me, now });
  assert.equal(r.category, "person");
  assert.equal(r.needsAction, true);
  assert.equal(r.actionKind, "reply");
  assert.match(r.reason, /Maya Patel is waiting/);
  const answered = thread([
    { from: person, text: "Could you look at it?", date: now - 2 * HOUR },
    { from: { name: "Alex", email: me }, text: "Done, see notes.", date: now - HOUR },
  ]);
  assert.equal(analyzeThread(answered, { me, now }).needsAction, false);
});

test("loud promotions and quoted old questions are not actions", () => {
  const promo = thread([{ from: { name: "Shop", email: "deals@shop.example" }, subject: "URGENT!!! 40% off ends tonight", text: "Shop now. Use code SAVE40.", unsubscribe: "https://shop.example/u", date: now - HOUR }]);
  const p = analyzeThread(promo, { me, now });
  assert.equal(p.category, "promotion");
  assert.equal(p.needsAction, false);
  const quoted = thread([{ from: person, text: "Thanks, all set.\n\nOn Mon, Nov 9, Alex wrote:\n> Can you send the file?", date: now - HOUR }]);
  assert.equal(analyzeThread(quoted, { me, now }).needsAction, false);
});

test("bills: the minimum due is the amount, and the due date is found", () => {
  const due = now + 5 * 24 * HOUR;
  const text = `Statement balance $1,284.20. Minimum payment $35.00 due ${new Date(due).toLocaleDateString("en-US", { month: "long", day: "numeric" })}.`;
  const t = thread([{ from: { name: "Northwind Bank", email: "statements@northwindbank.example" }, subject: "Your card statement is ready", text, date: now - HOUR }]);
  const r = analyzeThread(t, { me, now });
  assert.equal(r.category, "finance");
  assert.equal(r.actionKind, "pay");
  assert.equal(r.facts.amount, "35.00");
  assert.ok(r.due && Math.abs(r.due - due) < 36 * HOUR);
  assert.equal(findAmount("Order total: €12.50. Thanks for shopping.").currency, "EUR");
});

test("a date without a year that passed this week is not next year", () => {
  const ref = Date.parse("2026-11-16T15:00:00Z");
  const at = findDue("Payment due November 14.", ref);
  assert.ok(at && at < ref && ref - at < 4 * 24 * HOUR);
});

test("people are told apart from role addresses", () => {
  assert.equal(looksHuman({ from: { name: "Owen Hart", email: "owen.hart@mailbox.example" } }), true);
  assert.equal(looksHuman({ from: { name: "ParcelGo Tracking", email: "tracking@parcelgo.example" } }), false);
  assert.equal(looksHuman({ from: { name: "ليلى الحسن", email: "layla@studio.example" } }), true);
});

test("label rules match senders and words", () => {
  const t = thread([{ from: person, subject: "Invoice for October", text: "Attached.", date: now }]);
  assert.equal(ruleMatches({ rule: { from: "client.example", words: "" } }, t), true);
  assert.equal(ruleMatches({ rule: { from: "", words: "receipt, invoice" } }, t), true);
  assert.equal(ruleMatches({ rule: { from: "other.example", words: "invoice" } }, t), false);
  assert.equal(ruleMatches({ rule: { from: "", words: "" } }, t), false);
});

test("fixture dates fill in relative to now", () => {
  assert.match(fillDates("Due {{+1d}}", now), /^Due [A-Z][a-z]+day, November 17$/);
  assert.equal(relativeDay(now + 24 * HOUR, now), "tomorrow");
});
