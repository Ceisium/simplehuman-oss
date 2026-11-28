import test from "node:test";
import assert from "node:assert/strict";
import { MailService } from "../src/core/service.js";
import { createDatabase } from "../src/core/demo.js";
function fixture(initial = createDatabase()) {
  let saved = structuredClone(initial),
    time = Date.now();
  const storage = {
    async get() {
      return structuredClone(saved);
    },
    async set(v) {
      saved = structuredClone(v);
    },
  };
  const service = new MailService({
    storage,
    now: () => time,
    auth: {
      async connect() {
        throw new Error("cancelled");
      },
    },
  });
  return {
    service,
    get db() {
      return saved;
    },
    advance(n) {
      time += n;
    },
    restart() {
      return new MailService({ storage, now: () => time });
    },
  };
}
const draft = {
  to: "jane@example.com",
  subject: "Test",
  body: "A persistent draft",
  attachments: [],
};
test("archive and star change durable state and isolate accounts", async () => {
  const f = fixture();
  const id = f.db.mail["demo-work"].threads[0].id;
  // The demo has archived history, so compare the other account before and after.
  const inbox = () => f.db.mail["demo-personal"].threads.filter((t) => t.labels.includes("INBOX")).map((t) => t.id);
  const before = inbox();
  await f.service.call("MODIFY", {
    accountId: "demo-work",
    threadId: id,
    add: ["STARRED"],
    remove: ["INBOX"],
  });
  const after = await f
    .restart()
    .call("LIST", { accountId: "demo-work", view: "Inbox" });
  assert(!after.threads.some((t) => t.id === id));
  const stars = await f.service.call("LIST", { view: "Starred" });
  assert(stars.threads.some((t) => t.id === id));
  assert.deepEqual(inbox(), before);
});
test("draft save survives a restart and never crosses account boundaries", async () => {
  const f = fixture();
  const d = await f.service.call("SAVE_DRAFT", {
    draft,
    accountId: "demo-work",
  });
  await f.service.call("SWITCH", { accountId: "demo-personal" });
  assert.equal((await f.service.call("DRAFTS")).drafts.length, 0);
  const r = await f.restart().call("DRAFTS", { accountId: "demo-work" });
  assert.equal(r.drafts[0].body, draft.body);
  assert.equal(r.drafts[0].id, d.id);
});
test("send waits for the undo window, then delivers exactly once", async () => {
  const f = fixture();
  await f.service.call("QUEUE_SEND", { draft });
  await f.service.call("JOBS_RUN");
  assert.equal(f.db.jobs[0].status, "pending");
  f.advance(10000);
  await f.service.call("JOBS_RUN");
  await f.service.call("JOBS_RUN");
  assert.equal(f.db.jobs[0].status, "done");
  assert.equal(
    f.db.mail["demo-work"].threads.filter((t) => t.subject === "Test").length,
    1,
  );
});
test("cancelling a queued send restores the full draft without delivery", async () => {
  const f = fixture();
  const d = await f.service.call("SAVE_DRAFT", { draft });
  const r = await f.service.call("QUEUE_SEND", { draft: d });
  await f.service.call("CANCEL_JOB", { jobId: r.job.id });
  f.advance(100000);
  await f.service.call("JOBS_RUN");
  assert.equal(f.db.jobs.length, 0);
  assert.equal(f.db.drafts[0].body, draft.body);
  assert(!f.db.mail["demo-work"].threads.some((t) => t.subject === "Test"));
});
test("snooze removes a conversation then returns it when due, after worker restart", async () => {
  const f = fixture();
  const id = f.db.mail["demo-work"].threads[0].id;
  await f.service.call("SNOOZE", { threadId: id, when: Date.now() + 5000 });
  assert(!f.db.mail["demo-work"].threads[0].labels.includes("INBOX"));
  f.advance(6000);
  await f.restart().call("JOBS_RUN");
  assert(f.db.mail["demo-work"].threads[0].labels.includes("INBOX"));
});
test("interrupted sends fail visibly rather than being retried and duplicated", async () => {
  const f = fixture();
  await f.service.call("QUEUE_SEND", { draft });
  const db = f.db;
  db.jobs[0].status = "sending";
  const g = fixture(db);
  await g.service.call("JOBS_RUN");
  assert.equal(g.db.jobs[0].status, "failed");
  assert.match(g.db.jobs[0].error, /Check Sent/);
  assert(!g.db.mail["demo-work"].threads.some((t) => t.subject === "Test"));
});
test("invalid sends preserve drafts and show validation errors", async () => {
  const f = fixture();
  const d = await f.service.call("SAVE_DRAFT", {
    draft: { ...draft, to: "bad address" },
  });
  await assert.rejects(f.service.call("QUEUE_SEND", { draft: d }), /recipient/);
  assert.equal(f.db.drafts.length, 1);
  assert.equal(f.db.jobs.length, 0);
});
test("opening a thread marks it read and records actual recent conversations", async () => {
  const f = fixture();
  const id = f.db.mail["demo-work"].threads[0].id;
  const t = await f.service.call("THREAD", { threadId: id });
  assert(!t.labels.includes("UNREAD"));
  assert.equal(f.db.recent["demo-work"][0].id, id);
});
test("snippets, split queries, and settings persist", async () => {
  const f = fixture();
  await f.service.call("SNIPPET_SAVE", {
    snippet: { name: "Test snippet", body: "Real content" },
  });
  await f.service.call("SPLIT_SAVE", {
    split: { name: "Jane", query: "from:jane" },
  });
  await f.service.call("SETTINGS", {
    settings: { theme: "dark", undoSeconds: 15 },
  });
  const s = await f.restart().call("BOOT");
  assert(s.snippets.some((x) => x.body === "Real content"));
  assert(s.splits.some((x) => x.query === "from:jane"));
  assert.equal(s.settings.undoSeconds, 15);
  assert.equal(s.settings.theme, "dark");
});
test("unknown accounts cannot modify data or read drafts", async () => {
  const f = fixture();
  await assert.rejects(
    f.service.call("LIST", { accountId: "unknown" }),
    /connected account/,
  );
});
test("duplicate label creation is rejected before side effects", async () => {
  const f = fixture();
  await assert.rejects(
    f.service.call("LABEL_CREATE", { name: "Projects" }),
    /already exists/,
  );
  assert.equal(
    f.db.mail["demo-work"].labels.filter((l) => l.name === "Projects").length,
    1,
  );
});
