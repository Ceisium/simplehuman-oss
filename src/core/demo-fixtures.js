// Demo mail for the preview workspace and new installs. Every person,
// company and address in these fixtures is fictional (.example domains).
import work from "./fixtures/work.json" with { type: "json" };
import personal from "./fixtures/personal.json" with { type: "json" };
import side from "./fixtures/side.json" with { type: "json" };
import edge from "./fixtures/edge.json" with { type: "json" };
import { historyFixtures } from "./fixtures/history.js";

export const DEMO_VERSION = 5;
export const DEMO_ACCOUNTS = [
  { id: "demo-work", key: "work", email: "alex@studio.example", name: "Alex Morgan", demo: true },
  { id: "demo-personal", key: "personal", email: "alex@personal.example", name: "Alex Morgan", demo: true },
  { id: "demo-side", key: "side", email: "alex@sideproject.example", name: "Alex Morgan", demo: true },
];
export const FIXTURES = [...work, ...personal, ...side, ...edge, ...historyFixtures()];

const HOUR = 3600000;
// "{{+3d}}" → "Thursday, November 19"; "{{-2h}}" → "3:40 PM".
export function fillDates(text, now) {
  return String(text ?? "").replace(/\{\{\s*([+-]\d+(?:\.\d+)?)([dh])\s*\}\}/g, (_, n, unit) => {
    const at = new Date(now + Number(n) * (unit === "d" ? 24 : 1) * HOUR);
    return unit === "h"
      ? at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
      : at.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  });
}
const bytes = (size) => Math.max(1, Math.min(Number(size) || 1, 30 * 1024 * 1024));

export function fixtureThreads(accountKey, accountEmail, accountId, now = Date.now()) {
  return FIXTURES.filter((f) => f.account === accountKey).map((f) => {
    const messages = (f.messages || []).map((m, i) => {
      const date = now - Math.max(0.05, Number(m.hoursAgo) || 1) * HOUR;
      return {
        id: `m-${accountId}-${f.key}-${i}`,
        from: { name: fillDates(m.from?.name, now) || m.from?.email, email: m.from?.email || "unknown@example.com" },
        to: fillDates(m.to, now) || accountEmail,
        cc: fillDates(m.cc, now),
        replyTo: "",
        subject: fillDates(f.subject, now),
        date,
        text: fillDates(m.text, now),
        html: fillDates(m.html, now),
        unsubscribe: m.unsubscribe || "",
        messageId: `<${f.key}-${i}@demo.example>`,
        references: i ? `<${f.key}-0@demo.example>` : "",
        // Attachment bytes are not stored for fixtures; size is shown only.
        attachments: (m.attachments || []).map((a) => ({ filename: a.filename, mimeType: a.mimeType || "application/octet-stream", size: bytes(a.size), data: "" })),
        labels: [],
      };
    }).sort((a, b) => a.date - b.date);
    const labels = [
      ...(f.archived ? [] : ["INBOX"]),
      ...(f.unread ? ["UNREAD"] : []),
      ...(f.important ? ["IMPORTANT"] : []),
      ...(f.starred ? ["STARRED"] : []),
      ...(f.userLabels || []),
    ];
    for (const m of messages) m.labels = [...labels];
    const sentByMe = messages.filter((m) => m.from.email === accountEmail);
    for (const m of sentByMe) m.labels.push("SENT");
    return {
      id: `${accountId}-${f.key}`,
      subject: fillDates(f.subject, now) || "(no subject)",
      snippet: fillDates(f.snippet, now),
      date: messages.at(-1)?.date || now,
      labels: [...new Set([...labels, ...(sentByMe.length ? ["SENT"] : [])])],
      messages,
      fixture: f.key,
    };
  });
}

export function fixtureExpectations(now = Date.now()) {
  return Object.fromEntries(FIXTURES.map((f) => [f.key, { ...f.expect, reason: fillDates(f.expect?.reason, now) }]));
}
