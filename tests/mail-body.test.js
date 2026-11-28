import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGmailThread, url64 } from "../src/core/mail.js";
const part = (mimeType, text, extra = {}) => ({
  mimeType,
  headers: [
    { name: "Content-Type", value: mimeType + "; charset=utf-8" },
    { name: "Content-ID", value: "<body-part>" },
  ],
  body: { data: url64(text), size: Buffer.byteLength(text) },
  ...extra,
});
const parse = (payload) =>
  parseGmailThread({ id: "thread", messages: [{ id: "message", payload }] })
    .messages[0];
test("Content-ID on plain and HTML body alternatives does not turn them into files", () => {
  const message = parse({
    mimeType: "multipart/alternative",
    parts: [
      part("text/plain", "Your contact sent a message."),
      part("text/html", "<p>Your contact sent a message.</p>"),
    ],
  });
  assert.equal(message.text, "Your contact sent a message.");
  assert.equal(message.html, "<p>Your contact sent a message.</p>");
  assert.deepEqual(message.attachments, []);
});
test("body Content-IDs keep the selected related body and its real inline image", () => {
  const message = parse({
    mimeType: "multipart/related",
    parts: [
      {
        mimeType: "multipart/alternative",
        parts: [
          part("text/plain", "A message with a logo."),
          part(
            "text/html",
            '<p>A message with a logo.</p><img src="cid:logo">',
          ),
        ],
      },
      part("image/png", "image bytes", {
        headers: [{ name: "Content-ID", value: "<logo>" }],
        body: { attachmentId: "image-file", size: 30 },
      }),
    ],
  });
  assert.match(message.html, /<p>A message/);
  assert.equal(message.attachments.length, 1);
  assert.equal(message.attachments[0].contentId, "logo");
  assert.equal(message.attachments[0].id, "image-file");
});
test("an explicit text attachment remains a file even without a filename", () => {
  const message = parse({
    mimeType: "multipart/mixed",
    parts: [
      part("text/plain", "Main body"),
      part("text/plain", "Attached notes", {
        headers: [{ name: "Content-Disposition", value: "attachment" }],
      }),
    ],
  });
  assert.equal(message.text, "Main body");
  assert.equal(message.attachments.length, 1);
  assert.equal(message.attachments[0].inline, undefined);
});
