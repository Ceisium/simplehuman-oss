export const enc = (text) => bytes64(new TextEncoder().encode(text));
export function bytes64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
export const url64 = (text) =>
  enc(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export function decode64(data = "", charset = "utf-8") {
  const value = data.replace(/-/g, "+").replace(/_/g, "/");
  let decoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder();
  }
  return decoder.decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0)));
}
export function address(value = "") {
  const match = value.match(/^(.*?)\s*<([^>]+)>$/);
  return {
    name: (match?.[1] || value.split("@")[0]).replace(/^"|"$/g, "").trim(),
    email: (match?.[2] || value).trim(),
  };
}
export function recipients(value = "") {
  if (/[\r\n]/.test(value))
    throw new Error("Email addresses must be on one line.");
  const entries = value.match(/(?:"[^"]*"|[^,;])+/g) || [];
  return entries.map((x) => address(x.trim())).filter((x) => x.email);
}
export function validateMessage(draft) {
  const all = [
    ...recipients(draft.to),
    ...recipients(draft.cc),
    ...recipients(draft.bcc),
  ];
  if (!all.length) throw new Error("Add at least one recipient.");
  if (all.some((x) => !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(x.email)))
    throw new Error("Check the recipient email addresses.");
  if (/[\r\n]/.test(draft.subject || ""))
    throw new Error("Subject must be on one line.");
  if (!(draft.body || "").trim() && !draft.attachments?.length)
    throw new Error("Write a message or add an attachment.");
  if (
    (draft.attachments || []).reduce((s, x) => s + (x.size || 0), 0) >
    18 * 1024 * 1024
  )
    throw new Error("Attachments must total less than 18 MB.");
}
const safeHeader = (v) => String(v || "").replace(/[\r\n]/g, " ");
const encodedHeader = (v) =>
  /[^\x20-\x7e]/.test(v) ? `=?UTF-8?B?${enc(v)}?=` : v;
const folded = (base64) => base64.match(/.{1,76}/g)?.join("\r\n") || "";
/**
 * @param {any} draft
 * @param {string} from
 * @param {{validate?: boolean, messageId?: string, deliveryId?: string}} [options]
 */
export function makeMime(draft, from, options = {}) {
  const { validate = true, messageId, deliveryId } = options;
  if (validate) validateMessage(draft);
  const boundary = `simplehuman_${crypto.randomUUID().replaceAll("-", "")}`;
  const lines = [`From: ${safeHeader(from)}`, `To: ${safeHeader(draft.to)}`];
  if (messageId) {
    if (!/^<[A-Za-z0-9._-]+@[A-Za-z0-9.-]+>$/.test(messageId))
      throw new Error("Invalid message identity.");
    lines.push(`Message-ID: ${messageId}`);
  }
  if (deliveryId) {
    if (!/^[A-Za-z0-9._-]{1,160}$/.test(deliveryId))
      throw new Error("Invalid delivery identity.");
    lines.push(`X-Simplehuman-Delivery-ID: ${deliveryId}`);
  }
  for (const name of ["cc", "bcc"])
    if (draft[name])
      lines.push(`${name.toUpperCase()}: ${safeHeader(draft[name])}`);
  lines.push(
    `Subject: ${encodedHeader(safeHeader(draft.subject))}`,
    "MIME-Version: 1.0",
  );
  if (draft.inReplyTo)
    lines.push(
      `In-Reply-To: ${safeHeader(draft.inReplyTo)}`,
      `References: ${safeHeader(draft.references || draft.inReplyTo)}`,
    );
  lines.push(
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
  );
  const alternative = `${boundary}_alternative`;
  if (draft.html)
    lines.push(
      `Content-Type: multipart/alternative; boundary="${alternative}"`,
      "",
      `--${alternative}`,
    );
  lines.push(
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    folded(enc(draft.body || "")),
  );
  if (draft.html)
    lines.push(
      `--${alternative}`,
      "Content-Type: text/html; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      folded(enc(draft.html)),
      `--${alternative}--`,
      "",
    );
  for (const file of draft.attachments || []) {
    const filename = safeHeader(file.filename).replace(/["\\]/g, "_");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(file.data || ""))
      throw new Error("Invalid attachment data.");
    const mime = /^[a-z\d!#$&^_.+-]+\/[a-z\d!#$&^_.+-]+$/i.test(file.mimeType)
      ? file.mimeType
      : "application/octet-stream";
    lines.push(
      `--${boundary}`,
      `Content-Type: ${mime}`,
      `Content-Disposition: attachment; filename="${filename.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Content-Transfer-Encoding: base64",
      "",
      folded(file.data),
    );
  }
  lines.push(`--${boundary}--`, "");
  return url64(lines.join("\r\n"));
}
export function parseGmailThread(thread) {
  const messages = (thread.messages || []).map((message) => {
    const headers = Object.fromEntries(
      (message.payload?.headers || []).map((h) => [
        h.name.toLowerCase(),
        h.value,
      ]),
    );
    function walk(part) {
      const content = { text: "", html: "", attachments: [] };
      const partHeaders = Object.fromEntries(
        (part.headers || []).map((h) => [h.name.toLowerCase(), h.value]),
      );
      const contentId = partHeaders["content-id"]?.replace(/^<|>$/g, "");
      const charset =
        partHeaders["content-type"]?.match(/charset=["']?([^;"'\s]+)/i)?.[1] ||
        "utf-8";
      const mimeType = (part.mimeType || "").toLowerCase();
      const disposition = (partHeaders["content-disposition"] || "")
        .split(";", 1)[0]
        .trim()
        .toLowerCase();
      const textBody =
        !part.filename &&
        disposition !== "attachment" &&
        ["text/plain", "text/html"].includes(mimeType);
      // A Content-ID identifies a MIME part; text bodies can have one too.
      // A filename or explicit attachment disposition keeps a text file out
      // of the body. Real CID images still follow the attachment path below.
      if (textBody && part.body?.data) {
        if (mimeType === "text/plain")
          content.text = decode64(part.body.data, charset);
        else content.html = decode64(part.body.data, charset);
      } else if (
        (part.filename || contentId || disposition === "attachment") &&
        (part.body?.attachmentId || part.body?.data)
      )
        content.attachments.push({
          id: part.body.attachmentId,
          filename: part.filename || contentId || "attachment",
          mimeType: part.mimeType,
          size: part.body.size,
          data: part.body.data?.replace(/-/g, "+").replace(/_/g, "/"),
          ...(contentId
            ? {
                contentId,
                ...(disposition !== "attachment" ? { inline: true } : {}),
              }
            : {}),
        });
      const children = (part.parts || []).map(walk);
      if (part.mimeType?.toLowerCase() === "multipart/alternative") {
        // Alternatives are versions of one body, in increasing preference
        // order (RFC 2046). Do not append duplicate HTML representations.
        const html = children.findLast((c) => c.html);
        const text = children.findLast((c) => c.text);
        content.html = html?.html || "";
        content.text = text?.text || "";
        content.attachments.push(...((html || text)?.attachments || []));
      } else {
        for (const child of children) {
          content.text += child.text;
          content.html += child.html;
          content.attachments.push(...child.attachments);
        }
      }
      return content;
    }
    const content = walk(message.payload || {});
    return {
      id: message.id,
      labels: message.labelIds || [],
      from: address(headers.from),
      to: headers.to || "",
      cc: headers.cc || "",
      bcc: headers.bcc || "",
      replyTo: headers["reply-to"] || "",
      subject: headers.subject || "(no subject)",
      date:
        Number(message.internalDate) || Date.parse(headers.date) || Date.now(),
      messageId: headers["message-id"] || "",
      references: headers.references || "",
      unsubscribe: headers["list-unsubscribe"] || "",
      // Mailing-list and robot headers mark bulk mail for the insights rules.
      bulk:
        !!headers["list-id"] ||
        /^(bulk|list|junk)$/i.test(headers.precedence || "") ||
        /^auto-(generated|replied)/i.test(headers["auto-submitted"] || ""),
      snippet: message.snippet || "",
      ...content,
    };
  });
  return {
    id: thread.id,
    subject: messages[0]?.subject || "(no subject)",
    snippet: thread.snippet || thread.messages?.at(-1)?.snippet || "",
    date: messages.at(-1)?.date || Date.now(),
    labels: [...new Set(messages.flatMap((m) => m.labels))],
    messages,
  };
}
// Gmail-style search for the offline workspace. Live accounts send the query to Gmail.
export function matchesQuery(thread, query = "") {
  // Gmail-style groups: "(a OR b)" matches when any part matches.
  const groups = [];
  query = query.replace(/(-?)\(([^()]*)\)/g, (_, neg, inner) => {
    groups.push([!!neg, inner.split(/\s+OR\s+/)]);
    return " ";
  });
  for (const [neg, parts] of groups) {
    const hit = parts.some((p) => p.trim() && matchesQuery(thread, p.trim()));
    if (neg ? hit : !hit) return false;
  }
  const tokens = query.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  const text = [
    thread.subject,
    thread.snippet,
    ...thread.messages.flatMap((m) => [
      m.text,
      m.from.email,
      m.from.name,
      m.to,
    ]),
  ]
    .join(" ")
    .toLowerCase();
  return tokens.every((token) => {
    let negate = token.startsWith("-");
    if (negate) token = token.slice(1);
    const colon = token.indexOf(":");
    const key = colon < 0 ? "" : token.slice(0, colon);
    const value = (colon < 0 ? token : token.slice(colon + 1))
      .replaceAll('"', "")
      .toLowerCase();
    let hit;
    const labels = thread.labels;
    switch (key) {
      case "in":
        hit =
          value === "anywhere" ||
          (value === "inbox"
            ? labels.includes("INBOX")
            : value === "sent"
              ? labels.includes("SENT")
              : value === "drafts"
                ? labels.includes("DRAFT")
                : value === "trash"
                  ? labels.includes("TRASH")
                  : value === "spam"
                    ? labels.includes("SPAM")
                    : false);
        break;
      case "is":
        hit = labels.includes(
          {
            unread: "UNREAD",
            read: "UNREAD",
            starred: "STARRED",
            important: "IMPORTANT",
            muted: "MUTED",
          }[value],
        );
        if (value === "read") hit = !hit;
        break;
      case "from":
        hit = thread.messages.some((m) =>
          `${m.from.name} ${m.from.email}`.toLowerCase().includes(value),
        );
        break;
      case "to":
        hit = thread.messages.some((m) => m.to.toLowerCase().includes(value));
        break;
      case "filename":
        hit = thread.messages.some((m) =>
          m.attachments.some((f) => f.filename.toLowerCase().includes(value)),
        );
        break;
      case "subject":
        hit = thread.subject.toLowerCase().includes(value);
        break;
      case "label":
        hit = labels.some((l) => l.toLowerCase() === value);
        break;
      case "has":
        hit =
          value === "attachment" &&
          thread.messages.some((m) => m.attachments.length);
        break;
      case "newer_than": {
        const m = value.match(/^(\d+)([dmy])$/);
        hit = !!m && thread.date > Date.now() - Number(m[1]) * { d: 1, m: 30, y: 365 }[m[2]] * 86400000;
        break;
      }
      case "category":
        // Gmail's own tabs; the demo has none, so only "primary" matches.
        hit = value === "primary";
        break;
      case "after":
      case "newer":
        hit = thread.date > Date.parse(value);
        break;
      case "before":
      case "older":
        hit = thread.date < Date.parse(value);
        break;
      default:
        hit = text.includes((key ? `${key}:` : "") + value);
    }
    return negate ? !hit : hit;
  });
}
export const viewQuery = (view) =>
  ({
    Inbox: "in:inbox",
    Important: "in:inbox is:important",
    Other: "in:inbox -is:important",
    Starred: "is:starred",
    Sent: "in:sent",
    Done: "-in:inbox -in:trash -in:spam -in:drafts",
    Spam: "in:spam",
    Trash: "in:trash",
    All: "in:anywhere",
    Muted: "is:muted",
    // Insight views load recent mail; the app filters it by category.
    Recent: "newer_than:90d -in:spam -in:trash -in:drafts",
  })[view] || view;
