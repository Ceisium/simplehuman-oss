import test from "node:test";
import assert from "node:assert/strict";
import { MailService } from "../src/core/service.js";
import { createDatabase } from "../src/core/demo.js";
test("Gmail transport integrates multi-account inbox, labels, read, drafts, replies and disconnect", async () => {
  let db = createDatabase(),
    time = Date.now(),
    requests = [];
  const emails = ["first@gmail.com", "second@gmail.com"];
  for (const id of emails) {
    db.accounts.push({ id, email: id, demo: false });
    db.mail[id] = { threads: [], labels: [] };
  }
  db.activeAccountId = emails[0];
  const service = new MailService({
    storage: {
      async get() {
        return structuredClone(db);
      },
      async set(value) {
        db = structuredClone(value);
      },
    },
    now: () => time,
    auth: {
      async token(a) {
        return a.email;
      },
      async disconnect() {},
    },
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const email = options.headers.Authorization.slice(7),
      u = new URL(url);
    requests.push({ url, options, email });
    if (u.pathname.endsWith("/labels"))
      return Response.json({
        labels: [{ id: "Label_1", name: "Work", type: "user" }],
      });
    if (u.pathname.endsWith("/threads"))
      return Response.json({
        threads: [{ id: "thread" }],
        resultSizeEstimate: 1,
      });
    if (u.pathname.endsWith("/threads/thread"))
      return Response.json({
        id: "thread",
        snippet: "An actual API payload",
        messages: [
          {
            id: "message",
            internalDate: String(time),
            labelIds: ["INBOX", "UNREAD", "IMPORTANT"],
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "From", value: "Jane <jane@example.com>" },
                { name: "To", value: email },
                { name: "Subject", value: "API email" },
                { name: "Message-ID", value: "<original@example.com>" },
              ],
              body: {
                data: Buffer.from("Body from Gmail").toString("base64url"),
              },
            },
          },
        ],
      });
    if (u.pathname.endsWith("/drafts"))
      return Response.json({ id: "draft-id" });
    return Response.json({ id: "ok" });
  };
  try {
    const list = await service.call("LIST", { view: "Inbox" });
    assert.equal(list.threads[0].messages[0].text, "Body from Gmail");
    assert.equal(list.labels[0].name, "Work");
    const thread = await service.call("THREAD", { threadId: "thread" });
    assert(!thread.labels.includes("UNREAD"));
    assert(requests.some((r) => r.options.body?.includes("UNREAD")));
    await service.call("SWITCH", { accountId: emails[1] });
    await service.call("LIST", { view: "Inbox" });
    await service.call("MODIFY", {
      threadId: "thread",
      add: ["Label_1"],
      remove: [],
    });
    const d = await service.call("SAVE_DRAFT", {
      draft: {
        to: "jane@example.com",
        subject: "Re: API email",
        body: "Reply body",
        threadId: "thread",
        inReplyTo: "<original@example.com>",
        attachments: [],
      },
    });
    await service.call("SYNC_DRAFT", { draftId: d.id });
    assert.equal(db.drafts[0].gmailDraftId, "draft-id");
    const synced = db.drafts[0];
    await service.call("QUEUE_SEND", { draft: synced });
    time += 10000;
    await service.call("JOBS_RUN");
    const sent = requests.filter((r) => r.url.endsWith("/messages/send"));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].email, emails[1]);
    const payload = JSON.parse(sent[0].options.body);
    assert.equal(payload.threadId, "thread");
    const mime = Buffer.from(payload.raw, "base64url").toString();
    assert.match(mime, /In-Reply-To: <original@example.com>/);
    assert.match(mime, /From: second@gmail.com/);
    assert(!mime.includes("first@gmail.com"));
    assert.equal(db.jobs[0].status, "done");
    assert(
      requests.some(
        (r) =>
          r.options.method === "DELETE" && r.url.endsWith("/drafts/draft-id"),
      ),
    );
    await service.call("DISCONNECT", { accountId: emails[1] });
    assert(!db.accounts.some((a) => a.id === emails[1]));
    assert(db.accounts.some((a) => a.id === emails[0]));
  } finally {
    globalThis.fetch = realFetch;
  }
});
