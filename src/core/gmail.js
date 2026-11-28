import { makeMime, parseGmailThread } from "./mail.js";
export class GmailClient {
  constructor(token, fetcher = fetch) {
    this.token = token;
    // Native browser fetch requires its Window/WorkerGlobalScope receiver.
    this.fetch = fetcher.bind(globalThis);
  }
  async request(path, options = {}) {
    const response = await this.fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/${path}`,
      {
        ...options,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          ...options.headers,
        },
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      const e = new Error(
        response.status === 401
          ? "Your Gmail session expired. Reconnect this account."
          : error.error?.message ||
            `Gmail request failed (${response.status}).`,
      );
      e.status = response.status;
      throw e;
    }
    return response.status === 204 ? {} : response.json();
  }
  profile() {
    return this.request("profile");
  }
  async labels() {
    return (await this.request("labels")).labels || [];
  }
  async list(query, pageToken) {
    const params = new URLSearchParams({
      q: query,
      maxResults: "40",
      includeSpamTrash: "true",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const result = await this.request(`threads?${params}`);
    const items = result.threads || [];
    const threads = [];
    for (let i = 0; i < items.length; i += 6)
      threads.push(
        ...(await Promise.all(
          items.slice(i, i + 6).map((x) => this.thread(x.id)),
        )),
      );
    return {
      threads,
      nextPageToken: result.nextPageToken || "",
      estimate: result.resultSizeEstimate || threads.length,
    };
  }
  async thread(id) {
    return parseGmailThread(
      await this.request(`threads/${encodeURIComponent(id)}?format=full`),
    );
  }
  async modify(id, add = [], remove = []) {
    const base = `threads/${encodeURIComponent(id)}`;
    if (add.includes("TRASH"))
      await this.request(`${base}/trash?fields=id`, { method: "POST" });
    if (remove.includes("TRASH"))
      await this.request(`${base}/untrash?fields=id`, { method: "POST" });
    const addLabelIds = add.filter((x) => x !== "TRASH"),
      removeLabelIds = remove.filter((x) => x !== "TRASH");
    if (addLabelIds.length || removeLabelIds.length)
      return this.request(`${base}/modify?fields=id`, {
        method: "POST",
        body: JSON.stringify({ addLabelIds, removeLabelIds }),
      });
    return {};
  }
  async send(draft, from) {
    const body = { raw: makeMime(draft, from) };
    if (draft.threadId) body.threadId = draft.threadId;
    return this.request("messages/send", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }
  async saveDraft(draft, from) {
    // Incomplete drafts are valid; recipient and body checks run only on send.
    const raw = makeMime(draft, from, { validate: false });
    const message = { raw };
    if (draft.threadId) message.threadId = draft.threadId;
    return this.request(
      `drafts${draft.gmailDraftId ? `/${encodeURIComponent(draft.gmailDraftId)}` : ""}`,
      {
        method: draft.gmailDraftId ? "PUT" : "POST",
        body: JSON.stringify({ message }),
      },
    );
  }
  deleteDraft(id) {
    return this.request(`drafts/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }
  async drafts(pageToken) {
    const p = new URLSearchParams({ maxResults: "40" });
    if (pageToken) p.set("pageToken", pageToken);
    const list = await this.request(`drafts?${p}`);
    const drafts = [];
    for (let i = 0; i < (list.drafts || []).length; i += 6)
      drafts.push(
        ...(await Promise.all(
          list.drafts.slice(i, i + 6).map(async (d) => {
            const r = await this.request(`drafts/${d.id}?format=full`);
            const t = parseGmailThread({
              id: d.message.threadId,
              messages: [r.message],
            });
            const m = t.messages[0];
            return {
              id: `gmail-${d.id}`,
              gmailDraftId: d.id,
              threadId: r.message.payload?.headers?.some(
                (h) => h.name.toLowerCase() === "in-reply-to",
              )
                ? t.id
                : undefined,
              to: m.to,
              cc: m.cc,
              bcc: m.bcc,
              sourceMessageId: m.id,
              subject: m.subject,
              body: m.text,
              html: m.html,
              attachments: m.attachments,
              updated: m.date,
            };
          }),
        )),
      );
    return { drafts, nextPageToken: list.nextPageToken || "" };
  }
  createLabel(name) {
    return this.request("labels", {
      method: "POST",
      body: JSON.stringify({
        name,
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
      }),
    });
  }
  attachment(messageId, id) {
    return this.request(
      `messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(id)}`,
    );
  }
}
