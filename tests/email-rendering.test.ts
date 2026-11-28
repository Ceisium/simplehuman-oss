// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import {
  emailDocument,
  safeEmailCss,
} from "../src/ui/mail/email-document";
import { parseMailThread } from "../src/core/message";
import { makeMime } from "../src/core/mail.js";
import type { MailMessage } from "../src/ui/mail/types";
const message = (html: string): MailMessage => ({
  id: "m1",
  from: { name: "Sender", email: "sender@example.com" },
  to: "me@example.com",
  cc: "",
  subject: "Test",
  date: 0,
  messageId: "",
  references: "",
  text: "Plain fallback",
  html,
  attachments: [],
  labels: [],
});
describe("mail content rendering boundaries", () => {
  it("preserves table layouts and safe CSS while removing every unsolicited resource", () => {
    const doc = emailDocument(
      message(
        '<style>@import "https://tracker.invalid/x";@media(max-width:600px){.card{width:100%}}.card{color:#123;background:url(https://tracker.invalid/a)}</style><table class="card" style="padding:12px;border:1px solid #ddd"><tr><td>Hello</td></tr></table><img src="https://tracker.invalid/pixel" srcset="https://tracker.invalid/2 2x">',
      ),
    );
    const parsed = new DOMParser().parseFromString(doc.srcDoc, "text/html");
    expect(parsed.querySelector("table")?.getAttribute("style")).toContain(
      "padding:12px",
    );
    expect(parsed.querySelector("style:last-of-type")?.textContent).toContain(
      "@media",
    );
    expect(parsed.querySelector("img[src], [srcset]")).toBeNull();
    expect(
      parsed.querySelector("style:last-of-type")?.textContent,
    ).not.toContain("tracker.invalid");
    expect(doc.blockedImages).toBeGreaterThan(0);
  });
  it("keeps scripts, forms, nested frames, SVG and navigation attacks out", () => {
    const doc = emailDocument(
      message(
        '<script>alert(1)</script><iframe srcdoc="<script>alert(2)</script>"></iframe><svg onload="alert(3)"></svg><form action="https://tracker.invalid"><input></form><a href="javascript:alert(4)">link</a><img src="data:image/svg+xml;base64,abc" onerror="alert(5)">',
      ),
    );
    const parsed = new DOMParser().parseFromString(doc.srcDoc, "text/html");
    expect(
      parsed.querySelector("script,iframe,svg,form,input,[onerror],[onload]"),
    ).toBeNull();
    expect(parsed.querySelector("a")?.hasAttribute("href")).toBe(false);
    expect(doc.srcDoc).toContain("script-src 'none'");
  });
  it("collapses only the top quoted block and retains its full history", () => {
    const doc = emailDocument(
      message(
        '<p>Latest reply</p><div class="gmail_quote">Old message<div class="gmail_quote">Older message</div></div>',
      ),
    );
    const parsed = new DOMParser().parseFromString(doc.srcDoc, "text/html");
    expect(parsed.querySelectorAll("details.quoted-history")).toHaveLength(1);
    expect(parsed.querySelector("details")?.hasAttribute("open")).toBe(false);
    expect(parsed.querySelector("details")?.textContent).toContain(
      "Older message",
    );
    expect(parsed.querySelector("p")?.textContent).toBe("Latest reply");
  });
  it("resolves safe CID images and leaves network images blocked until requested", () => {
    const img = "data:image/png;base64,aGVsbG8=";
    const doc = emailDocument(
      message('<img src="cid:logo"><img src="https://example.com/image.png">'),
      { logo: img },
    );
    const parsed = new DOMParser().parseFromString(doc.srcDoc, "text/html");
    expect(parsed.querySelector("img")?.getAttribute("src")).toBe(img);
    const allowed = emailDocument(
      message('<img src="https://example.com/image.png">'),
      {},
      true,
    );
    expect(
      new DOMParser()
        .parseFromString(allowed.srcDoc, "text/html")
        .querySelector("img")
        ?.getAttribute("src"),
    ).toBe("https://example.com/image.png");
  });
  it("parses escaped CSS URLs as resources and drops font imports", () => {
    expect(
      safeEmailCss(".x{background:u\\72l(https://example.com);color:red}"),
    ).not.toContain("example.com");
    expect(
      safeEmailCss(
        "@font-face{src:url(https://example.com/font)}.x{padding:12px}",
      ),
    ).toBe(".x{padding:12px}");
  });
  it("decodes legacy charsets, encoded headers and unnamed inline MIME parts", () => {
    const parsed = parseMailThread({
      id: "t",
      messages: [
        {
          id: "m",
          internalDate: "1",
          payload: {
            mimeType: "multipart/mixed",
            headers: [{ name: "Subject", value: "=?UTF-8?B?SGVsbG8g4pyT?=" }],
            parts: [
              {
                mimeType: "text/html",
                headers: [
                  {
                    name: "Content-Type",
                    value: "text/html; charset=iso-8859-1",
                  },
                ],
                body: {
                  data: Buffer.from("<p>caf\xe9</p>", "latin1").toString(
                    "base64url",
                  ),
                },
              },
              {
                mimeType: "image/png",
                headers: [{ name: "Content-ID", value: "<logo>" }],
                body: { size: 5, attachmentId: "a1" },
              },
            ],
          },
        },
      ],
    });
    expect(parsed.subject).toBe("Hello ✓");
    expect(parsed.messages[0].html).toContain("café");
    expect(parsed.messages[0].attachments[0]).toMatchObject({
      contentId: "logo",
      inline: true,
      id: "a1",
    });
  });
  it("writes both plain text and HTML alternatives without losing reply identity", () => {
    const raw = Buffer.from(
      makeMime(
        {
          to: "other@example.com",
          cc: "",
          bcc: "",
          subject: "Test",
          body: "Hello",
          html: "<p><strong>Hello</strong></p>",
          attachments: [],
          inReplyTo: "<previous@example.com>",
        },
        "me@example.com",
      ),
      "base64url",
    ).toString();
    expect(raw).toContain("multipart/alternative");
    expect(raw).toContain("text/plain; charset=UTF-8");
    expect(raw).toContain("text/html; charset=UTF-8");
    expect(raw).toContain("In-Reply-To: <previous@example.com>");
  });
});

it("detects dates only in readable text and removes forged calendar metadata", () => {
  const m = message(
    '<p>Meet October 20, 2026 at 10am.</p><a href="https://example.com" data-mail-date="2030-01-01">Notes</a><style>.x{color:red}</style>',
  );
  m.date = Date.parse("2026-10-17T10:00:00Z");
  const doc = new DOMParser().parseFromString(
    emailDocument(m).srcDoc,
    "text/html",
  );
  expect(doc.querySelectorAll("a[data-mail-date]")).toHaveLength(1);
  expect(doc.querySelector("a[data-mail-date]")?.textContent).toContain(
    "October 20",
  );
  expect(
    doc
      .querySelector('a[href="https://example.com"]')
      ?.hasAttribute("data-mail-date"),
  ).toBe(false);
  expect(doc.querySelector("script")).toBeNull();
});

it("keeps plain text intact while linking safe URLs and detected dates", async () => {
  const { messageTextParts } = await import(
    "../src/ui/mail/message-dates"
  );
  const text =
    "<script>bad()</script> javascript:bad() Read https://example.com/notes. Meet October 20, 2026 at 10am.";
  const parts = messageTextParts(text, Date.parse("2026-10-17T10:00:00Z"));
  expect(parts.map((part) => part.text).join("")).toBe(text);
  expect(parts.filter((part) => part.href)).toHaveLength(2);
  expect(parts.find((part) => part.href?.startsWith("https:"))?.href).toBe(
    "https://example.com/notes",
  );
  expect(parts.filter((part) => part.date)).toHaveLength(1);
  expect(parts.some((part) => part.href?.startsWith("javascript:"))).toBe(
    false,
  );
});

it("does not turn brands, product codes, usage counts or build durations into dates", async () => {
  const { messageTextParts } = await import(
    "../src/ui/mail/message-dates"
  );
  const text =
    "Weekday hiring. Mini 3W. Used 2,702 min / 3,000 min. Finished in 1 minute and 5 seconds. Meet tomorrow at 10am or October 20, 2026.";
  const reference = Date.parse("2026-10-18T10:00:00Z");
  const parts = messageTextParts(text, reference);
  expect(parts.map((p) => p.text).join("")).toBe(text);
  expect(parts.filter((p) => p.date).map((p) => p.text)).toEqual([
    "tomorrow at 10am",
    "October 20, 2026",
  ]);
  const m = message("<p>" + text + "</p>");
  m.date = reference;
  const doc = new DOMParser().parseFromString(
    emailDocument(m).srcDoc,
    "text/html",
  );
  expect(
    Array.from(doc.querySelectorAll("[data-mail-date]"), (e) => e.textContent),
  ).toEqual(["tomorrow at 10am", "October 20, 2026"]);
});

it("uses one supported MIME alternative and keeps mixed body sections and inline files", () => {
  const part = (html: string) => ({
    mimeType: "text/html",
    body: { data: Buffer.from(html).toString("base64url") },
  });
  const thread = parseMailThread({
    id: "t",
    messages: [
      {
        id: "m",
        internalDate: "1",
        payload: {
          mimeType: "multipart/mixed",
          parts: [
            {
              mimeType: "multipart/alternative",
              parts: [
                {
                  mimeType: "text/plain",
                  body: {
                    data: Buffer.from("Plain fallback").toString("base64url"),
                  },
                },
                part("<p>Older HTML alternative</p>"),
                {
                  mimeType: "multipart/related",
                  parts: [
                    part("<p>Preferred HTML body</p>"),
                    {
                      mimeType: "image/png",
                      headers: [{ name: "Content-ID", value: "<logo>" }],
                      body: { attachmentId: "logo-file", size: 10 },
                    },
                  ],
                },
              ],
            },
            part("<p>Extra body section</p>"),
          ],
        },
      },
    ],
  });
  expect(thread.messages[0].html).toBe(
    "<p>Preferred HTML body</p><p>Extra body section</p>",
  );
  expect(thread.messages[0].text).toBe("Plain fallback");
  expect(thread.messages[0].attachments).toHaveLength(1);
});
