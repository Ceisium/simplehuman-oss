// @vitest-environment jsdom
// The combined inbox: one list from every account, actions sent to the
// account that owns each conversation, and the insight views.
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { MailController } from "../src/ui/mail/controller";
import { createDatabase } from "../src/core/demo.js";
import { MailService } from "../src/core/service.js";
import { keep, sortForView, attentionGroup, viewQuery, withOverrides } from "../src/ui/mail/views";
vi.mock("../src/ui/mail/draft-journal", () => ({
  journal: { reconcile: vi.fn(), list: vi.fn(async () => []), save: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
}));
beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, String(v)),
    removeItem: (k: string) => data.delete(k),
    clear: () => data.clear(),
  });
});
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const db = createDatabase();
  const service = new MailService({
    storage: {
      get: async () => structuredClone(db),
      set: async (next: any) => Object.assign(db, structuredClone(next)),
    },
    auth: { token: async () => { throw Error("No Google calls in this test"); } },
  });
  const state = await service.call("BOOT");
  const rpc = vi.fn((method: string, args: any = {}) => service.call(method, args));
  const model = new MailController(rpc);
  model.patch({ state, loading: false });
  return { model, rpc, db };
}

it("lists every account in one call and tags each conversation", async () => {
  const { model, rpc } = await setup();
  await model.view("Inbox");
  const accounts = new Set(model.snapshot.threads.map((t) => t.accountId));
  expect(accounts).toEqual(new Set(["demo-work", "demo-personal", "demo-side"]));
  expect(rpc.mock.calls.filter((c) => c[0] === "LIST_ALL")).toHaveLength(1);
  const dates = model.snapshot.threads.map((t) => t.date);
  expect(dates).toEqual([...dates].sort((a, b) => b - a));
});

it("never shows mail older than an account that still has more pages", async () => {
  const { model } = await setup();
  await model.view("Inbox");
  const s = model.snapshot;
  // Each account sends 20 rows per page; at least one has more.
  expect(s.nextPage).toBe("more");
  const cursors = (model as any).cursors as Record<string, string>;
  const pool = (model as any).pool as any[];
  let frontier = 0;
  for (const [id, c] of Object.entries(cursors))
    if (c) frontier = Math.max(frontier, pool.filter((t) => t.accountId === id).at(-1).date);
  expect(s.threads.every((t) => t.date >= frontier)).toBe(true);
  const before = s.threads.length;
  await model.load(true);
  expect(model.snapshot.threads.length).toBeGreaterThan(before);
});

it("marks a conversation done in the account that owns it", async () => {
  const { model, rpc, db } = await setup();
  await model.view("Inbox");
  const target = model.snapshot.threads.find((t) => t.accountId === "demo-personal")!;
  await model.mutate("done", target.id);
  const call = rpc.mock.calls.find((c) => c[0] === "QUEUE_MODIFY");
  expect(call?.[1].accountId).toBe("demo-personal");
  expect(call?.[1].plans[0]).toMatchObject({ id: target.id, remove: ["INBOX"] });
  expect(db.mail["demo-personal"].threads.find((t: any) => t.id === target.id).labels).not.toContain("INBOX");
  expect(model.snapshot.threads.some((t) => t.id === target.id)).toBe(false);
});

it("opens and replies from the account that received the mail", async () => {
  const { model, rpc } = await setup();
  await model.view("Inbox");
  const target = model.snapshot.threads.find((t) => t.accountId === "demo-side")!;
  await model.open(target.id);
  expect(rpc.mock.calls.find((c) => c[0] === "THREAD")?.[1].accountId).toBe("demo-side");
  expect(model.account?.id).toBe("demo-side");
  model.compose();
  expect(model.snapshot.draft?.accountId).toBe("demo-work");
});

it("Needs action holds only actions, ordered by urgency", async () => {
  const { model } = await setup();
  await model.view("Needs action");
  const s = model.snapshot;
  expect(s.threads.length).toBeGreaterThan(5);
  const insights = s.threads.map((t) => s.insights[`${t.accountId}:${t.id}`]);
  expect(insights.every((i) => i?.needsAction)).toBe(true);
  const order = { Overdue: 0, Today: 1, "This week": 2, Later: 3, "No date": 4 } as Record<string, number>;
  const groups = insights.map((i) => order[attentionGroup(i)!]);
  expect(groups).toEqual([...groups].sort((a, b) => a - b));
});

it("Not an action removes a conversation and can be undone", async () => {
  const { model } = await setup();
  await model.view("Needs action");
  const first = model.snapshot.threads[0];
  await model.notAction(first);
  expect(model.snapshot.threads.some((t) => t.id === first.id && t.accountId === first.accountId)).toBe(false);
  await model.snapshot.notice.at(-1)!.undo!();
  await model.load();
  expect(model.snapshot.threads.some((t) => t.id === first.id && t.accountId === first.accountId)).toBe(true);
});

it("a rule label sorts mail into its own view", async () => {
  const { model } = await setup();
  const saved = await model.saveClassifier({ name: "Shipping", color: "teal", description: "", rule: { from: "parcelgo", words: "" }, accounts: [], enabled: true });
  await model.view(`lbl:${saved!.id}`);
  expect(model.snapshot.threads.length).toBeGreaterThan(0);
  expect(model.snapshot.threads.every((t) => t.messages.some((m) => m.from.email.includes("parcelgo")))).toBe(true);
});

it("one account at a time still works", async () => {
  const { model, rpc } = await setup();
  await model.setScope("demo-personal");
  expect(model.snapshot.threads.every((t) => t.accountId === "demo-personal")).toBe(true);
  expect(rpc.mock.calls.at(-2)?.[0] === "LIST" || rpc.mock.calls.some((c) => c[0] === "LIST" && c[1].accountId === "demo-personal")).toBe(true);
});

it("view helpers: filters, Other, overrides", () => {
  const insight: any = { needsAction: true, important: false, category: "finance", labels: [], urgency: "today", due: 1 };
  const t: any = { id: "x", accountId: "a", messages: [{ id: "m", from: { email: "bank@example.com" } }] };
  expect(keep("Other", t, insight, [])).toBe(true);
  expect(keep("Important", t, insight, [])).toBe(false);
  expect(keep("Inbox", t, insight, ["people"])).toBe(false);
  expect(viewQuery("Inbox", [], "", ["unread", "attachments"])).toBe("in:inbox is:unread has:attachment");
  const state: any = { actionOverrides: { threads: {}, senders: { "bank@example.com": true } } };
  expect(withOverrides(insight, t, state).needsAction).toBe(false);
  expect(sortForView("Inbox", [t], {})).toEqual([t]);
});

it("built-in folders keep their Gmail query in the combined inbox, with quick filters", async () => {
  expect(viewQuery("Sent", [], "", [])).toBe("in:sent");
  expect(viewQuery("Sent", [], "", ["unread"])).toBe("in:sent is:unread");
  const { model, rpc } = await setup();
  await model.view("Sent");
  expect(rpc.mock.calls.find((c) => c[0] === "LIST_ALL")?.[1].query).toBe("in:sent");
  expect(model.snapshot.threads.every((t) => t.labels.includes("SENT"))).toBe(true);
});

it("a selection across accounts stars and snoozes each conversation in its own account", async () => {
  const { model, rpc } = await setup();
  await model.view("Inbox");
  const a = model.snapshot.threads.find((t) => t.accountId === "demo-work")!;
  const b = model.snapshot.threads.find((t) => t.accountId === "demo-personal")!;
  model.patch({ selection: new Set([a.id, b.id]) });
  await model.label("STARRED");
  const queued = rpc.mock.calls.filter((c) => c[0] === "QUEUE_MODIFY").map((c) => [c[1].accountId, c[1].plans.map((p: any) => p.id)]);
  expect(queued).toEqual(expect.arrayContaining([["demo-work", [a.id]], ["demo-personal", [b.id]]]));
  model.patch({ modal: { type: "time", mode: "snooze", ids: [a.id, b.id] } as any });
  await model.time(Date.now() + 86400000);
  const snoozed = rpc.mock.calls.filter((c) => c[0] === "SNOOZE").map((c) => [c[1].accountId, c[1].threadId]);
  expect(snoozed).toEqual([["demo-work", a.id], ["demo-personal", b.id]]);
});

it("a skipped account never decides whether a label is added or removed", async () => {
  const { model, rpc } = await setup();
  await model.view("Inbox");
  const owner = model.snapshot.state!.activeAccountId;
  const mine = model.snapshot.threads.find((t) => t.accountId === owner)!;
  const other = model.snapshot.threads.findIndex((t) => t.accountId !== owner);
  const label = { id: "Label_1", name: "Clients", type: "user" };
  const threads = model.snapshot.threads.map((t, i) => (i === other ? { ...t, labels: [...t.labels, label.id] } : t));
  model.patch({ threads, labels: [label], selected: other, selection: new Set([mine.id, threads[other].id]) });
  await model.label(label.id);
  const plans = rpc.mock.calls.filter((c) => c[0] === "QUEUE_MODIFY").flatMap((c) => c[1].plans);
  expect(plans).toEqual([{ id: mine.id, add: [label.id], remove: [] }]);
});
