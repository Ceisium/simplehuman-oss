import test from "node:test";
import assert from "node:assert/strict";
import { MailService } from "../src/core/service.js";
import { createDatabase } from "../src/core/demo.js";
function fixture() {
  let db = createDatabase(),
    now = Date.now();
  const service = new MailService({
    storage: {
      get: async () => structuredClone(db),
      set: async (v) => {
        db = structuredClone(v);
      },
    },
    now: () => now,
    auth: {},
  });
  return {
    service,
    get db() {
      return db;
    },
    advance: (n) => {
      now += n;
    },
  };
}
test("demo follow-up starts after sending and carries its baseline message", async () => {
  const f = fixture(),
    id = f.db.activeAccountId;
  await f.service.call("QUEUE_SEND", {
    accountId: id,
    draft: {
      id: "followup-demo",
      accountId: id,
      to: "other@example.com",
      cc: "",
      bcc: "",
      subject: "Follow up",
      body: "A test",
      attachments: [],
      remindAt: Date.now() + 60000,
      remindCondition: "no_reply",
    },
    when: Date.now() + 1000,
  });
  assert.equal(f.db.jobs.filter((j) => j.type === "snooze").length, 0);
  f.advance(2000);
  await f.service.call("JOBS_RUN");
  const reminder = f.db.jobs.find((j) => j.type === "snooze");
  assert.equal(reminder.condition, "no_reply");
  assert(reminder.baselineMessageId);
  assert(f.db.mail[id].threads.some((t) => t.id === reminder.threadId));
});
test("a demo incoming reply suppresses a conditional return to Inbox", async () => {
  const f = fixture(),
    id = f.db.activeAccountId,
    thread = f.db.mail[id].threads[0];
  await f.service.call("SNOOZE", {
    accountId: id,
    threadId: thread.id,
    when: Date.now() + 10000,
    condition: "no_reply",
  });
  const live = f.db.mail[id].threads.find((t) => t.id === thread.id);
  live.messages.push({
    ...live.messages.at(-1),
    id: "new-incoming",
    from: { name: "Reply", email: "reply@example.com" },
    labels: ["UNREAD"],
    date: Date.now() + 1000,
  });
  let writes = 0;
  const old = f.service.modify.bind(f.service);
  f.service.modify = async (...args) => {
    writes++;
    return old(...args);
  };
  f.advance(11000);
  await f.service.call("JOBS_RUN");
  assert.equal(writes, 0);
  assert.equal(f.db.jobs.find((j) => j.type === "snooze").status, "done");
});
