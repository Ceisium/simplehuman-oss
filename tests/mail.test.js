import test from "node:test";
import assert from "node:assert/strict";
import {
  makeMime,
  decode64,
  parseGmailThread,
  validateMessage,
  matchesQuery,
} from "../src/core/mail.js";
import { GmailClient } from "../src/core/gmail.js";
const draft = {
  to: "Jane <jane@example.com>",
  cc: "bob@example.com",
  bcc: "private@example.com",
  subject: "Hello 世界",
  body: "A real message — with Unicode.",
  attachments: [
    {
      filename: "résumé.txt",
      mimeType: "text/plain",
      size: 3,
      data: btoa("abc"),
    },
  ],
};
test("RFC MIME preserves UTF-8, recipients, reply headers, and attachments", () => {
  const raw = decode64(
    makeMime(
      {
        ...draft,
        inReplyTo: "<abc@example.com>",
        references: "<first@example.com> <abc@example.com>",
      },
      "me@example.com",
    ),
  );
  assert.match(raw, /Bcc: private@example.com/i);
  assert.match(raw, /In-Reply-To: <abc@example.com>/);
  assert.match(raw, /References: <first/);
  assert.match(raw, /Subject: =\?UTF-8\?B\?/);
  assert.match(raw, /filename\*=UTF-8''r%C3%A9sum%C3%A9.txt/);
  assert.match(raw, /YWJj/);
});
test("incomplete drafts have no invented recipients and sending validates them", () => {
  const d = { to: "", subject: "", body: "", attachments: [] };
  const raw = decode64(makeMime(d, "me@example.com", { validate: false }));
  assert.match(raw, /To: \r\n/);
  assert.throws(() => validateMessage(d), /recipient/);
});
test("header injection and oversized attachments cannot be sent", () => {
  assert.throws(
    () =>
      makeMime(
        { ...draft, to: "x@example.com\r\nBcc: bad@example.com" },
        "me@example.com",
      ),
    /one line/,
  );
  assert.throws(
    () => makeMime({ ...draft, subject: "hi\nBcc:bad" }, "me@example.com"),
    /one line/,
  );
  assert.throws(
    () =>
      validateMessage({ ...draft, attachments: [{ size: 19 * 1024 * 1024 }] }),
    /18 MB/,
  );
});
test("nested multipart parsing keeps actual bodies, headers, labels, attachments", () => {
  const body = Buffer.from("こんにちは").toString("base64url");
  const t = parseGmailThread({
    id: "t",
    snippet: "hello",
    messages: [
      {
        id: "m",
        internalDate: "1000",
        labelIds: ["INBOX", "UNREAD"],
        payload: {
          headers: [
            { name: "From", value: "Jane <jane@example.com>" },
            { name: "Subject", value: "Original subject" },
            { name: "To", value: "me@example.com" },
          ],
          parts: [
            {
              mimeType: "multipart/alternative",
              parts: [
                { mimeType: "text/plain", body: { data: body } },
                {
                  mimeType: "text/html",
                  body: {
                    data: Buffer.from("<p>Hello</p>").toString("base64url"),
                  },
                },
              ],
            },
            {
              mimeType: "application/pdf",
              filename: "notes.pdf",
              body: { attachmentId: "f", size: 123 },
            },
          ],
        },
      },
    ],
  });
  assert.equal(t.messages[0].text, "こんにちは");
  assert.equal(t.messages[0].from.email, "jane@example.com");
  assert.equal(t.messages[0].attachments[0].id, "f");
  assert.equal(t.subject, "Original subject");
  assert.deepEqual(t.labels, ["INBOX", "UNREAD"]);
  assert(matchesQuery(t, "from:jane is:unread has:attachment"));
  assert(!matchesQuery(t, "from:wrong"));
});
test("Gmail API issues authenticated requests and propagates failures", async () => {
  const seen = [];
  const api = new GmailClient("test-token", async (url, options) => {
    seen.push({ url, options });
    return Response.json({ id: "sent-id" });
  });
  await api.send(draft, "me@example.com");
  assert.match(seen[0].url, /messages\/send$/);
  assert.equal(seen[0].options.headers.Authorization, "Bearer test-token");
  assert.equal(typeof JSON.parse(seen[0].options.body).raw, "string");
  const bad = new GmailClient("expired", async () =>
    Response.json({ error: { message: "expired" } }, { status: 401 }),
  );
  await assert.rejects(bad.profile(), /Reconnect/);
});
test("Gmail transport preserves the global receiver required by native browser fetch", async () => {
  const api = new GmailClient("test-token", async function (url, options) {
    assert.equal(this, globalThis);
    assert.match(url, /\/users\/me\/profile$/);
    assert.equal(options.headers.Authorization, "Bearer test-token");
    return Response.json({ emailAddress: "me@example.com" });
  });
  assert.equal((await api.profile()).emailAddress, "me@example.com");
});
test("Gmail draft save uses create then update, and preserves incomplete content", async () => {
  const seen = [];
  const api = new GmailClient("t", async (url, o) => {
    seen.push([url, o]);
    return Response.json({ id: "d1" });
  });
  await api.saveDraft(
    { to: "", subject: "", body: "", attachments: [] },
    "me@example.com",
  );
  await api.saveDraft({ ...draft, gmailDraftId: "d1" }, "me@example.com");
  assert.equal(seen[0][1].method, "POST");
  assert.equal(seen[1][1].method, "PUT");
  assert.match(seen[1][0], /drafts\/d1$/);
  assert.match(decode64(JSON.parse(seen[0][1].body).message.raw), /To: \r\n/);
});
test("trash and restore use Gmail dedicated endpoints", async () => {
  const urls = [];
  const api = new GmailClient("t", async (url) => {
    urls.push(url);
    return Response.json({ id: "thread" });
  });
  await api.modify("thread", ["TRASH"], ["INBOX"]);
  await api.modify("thread", ["INBOX"], ["TRASH"]);
  assert(urls.some((u) => new URL(u).pathname.endsWith("/trash")));
  assert(urls.some((u) => new URL(u).pathname.endsWith("/untrash")));
  assert.equal(urls.filter((u) => new URL(u).pathname.endsWith("/modify")).length, 2);
});
