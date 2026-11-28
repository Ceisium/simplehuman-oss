import { createDatabase, demoList } from "./demo.js";
import { analyzeThread, ruleMatches } from "./insights.js";

const VIEWS = ["subscriptions", "spending", "travel", "packages", "events", "security", "newsletters"];
// Views the owner chose to keep, in their order.
export function cleanViews(value = {}) {
  return { enabled: (Array.isArray(value.enabled) ? value.enabled : []).filter((v, i, all) => VIEWS.includes(v) && all.indexOf(v) === i) };
}
const COLORS = ["gray", "red", "orange", "amber", "green", "teal", "blue", "indigo", "violet", "pink"];
export function cleanClassifier(c = {}) {
  const value = {
    id: String(c.id || crypto.randomUUID()).slice(0, 64),
    name: String(c.name || "").trim().slice(0, 32),
    color: COLORS.includes(c.color) ? c.color : "gray",
    description: String(c.description || "").trim().slice(0, 500),
    rule: { from: String(c.rule?.from || "").trim().slice(0, 300), words: String(c.rule?.words || "").trim().slice(0, 300) },
    accounts: Array.isArray(c.accounts) ? c.accounts.map(String).slice(0, 20) : [],
    enabled: c.enabled !== false,
    // What the label does to matching mail, like a Gmail filter.
    actions: {
      gmailLabel: c.actions?.gmailLabel !== false,
      skipInbox: c.actions?.skipInbox === true || c.skipInbox === true,
      markRead: c.actions?.markRead === true,
      star: c.actions?.star === true,
    },
  };
  if (!value.name) throw new Error("Give the label a name.");
  if (!value.description && !value.rule.from && !value.rule.words)
    throw new Error("Describe what belongs in this label, or add a sender or words to match.");
  return value;
}
// Add the owner's rule-based labels to an insight.
export function withRules(insight, thread, classifiers, accountId) {
  const labels = new Set(insight.labels || []);
  for (const c of classifiers)
    if (c.enabled !== false && (!c.accounts?.length || !accountId || c.accounts.includes(accountId)) && ruleMatches(c, thread)) labels.add(c.id);
  return { ...insight, labels: [...labels] };
}
import { GmailClient } from "./gmail.js";
import { validateMessage, viewQuery } from "./mail.js";
const clone = (v) => structuredClone(v);
export class MailService {
  constructor({
    storage,
    auth,
    now = () => Date.now(),
    onJobs = async () => {},
    gmailFactory = (token) => new GmailClient(token),
  }) {
    this.storage = storage;
    this.auth = auth;
    this.now = now;
    this.onJobs = onJobs;
    this.gmailFactory = gmailFactory;
    this.queue = Promise.resolve();
  }
  call(method, args = {}) {
    const result = this.queue.then(() => this.handle(method, args));
    this.queue = result.catch(() => {});
    return result;
  }
  async read() {
    let db = await this.storage.get();
    if (!db || db.version !== 2) {
      db = createDatabase();
      await this.storage.set(db);
    }
    return db;
  }
  async write(db) {
    await this.storage.set(db);
    await this.onJobs(db.jobs);
  }
  public(db) {
    const {
      accounts,
      activeAccountId,
      settings,
      snippets,
      splits,
      jobs,
      recent,
      drafts,
    } = db;
    return clone({
      accounts,
      activeAccountId,
      settings,
      snippets,
      splits,
      jobs: jobs.map(({ draft, ...j }) => ({
        ...j,
        subject: draft?.subject ?? j.subject,
        to: draft?.to,
      })),
      recent,
      drafts,
      classifiers: db.classifiers || [],
      actionOverrides: db.actionOverrides || { threads: {}, senders: {} },
    });
  }
  account(db, id) {
    const a = db.accounts.find((x) => x.id === id);
    if (!a) throw new Error("Choose a connected account.");
    return a;
  }
  async api(db, id) {
    const a = this.account(db, id);
    return this.gmailFactory(await this.auth.token(a, db.settings));
  }
  async modify(db, id, threadId, add = [], remove = []) {
    const a = this.account(db, id);
    if (!a.demo) await (await this.api(db, id)).modify(threadId, add, remove);
    const thread = db.mail[id]?.threads.find((t) => t.id === threadId);
    if (thread) {
      thread.labels = [
        ...new Set([
          ...thread.labels.filter((l) => !remove.includes(l)),
          ...add,
        ]),
      ];
      for (const m of thread.messages) m.labels = [...thread.labels];
    }
    return thread;
  }
  async handle(method, args) {
    const db = await this.read();
    const id = args.accountId || db.activeAccountId;
    switch (method) {
      case "BOOT":
        return this.public(db);
      case "SETTINGS": {
        const allowed = [
          "clientId",
          "authMode",
          "brokerUrl",
          "theme",
          "recent",
          "signature",
          "autoAdvance",
          "undoSeconds",
        ];
        for (const key of allowed)
          if (key in args.settings) db.settings[key] = args.settings[key];
        if ("ai" in args.settings)
          db.settings.ai = { enabled: args.settings.ai?.enabled === true };
        if ("views" in args.settings)
          db.settings.views = cleanViews(args.settings.views);
        if (
          !["light", "dark"].includes(db.settings.theme) ||
          !["session", "broker"].includes(db.settings.authMode)
        )
          throw new Error("Invalid settings.");
        db.settings.undoSeconds = Math.max(
          0,
          Math.min(30, Number(db.settings.undoSeconds) || 0),
        );
        await this.write(db);
        return this.public(db);
      }
      case "CONNECT": {
        const a = await this.auth.connect(db.settings, args.email);
        const i = db.accounts.findIndex((x) => x.id === a.id);
        if (i < 0) db.accounts.push(a);
        else db.accounts[i] = a;
        db.activeAccountId = a.id;
        db.mail[a.id] ??= { threads: [], labels: [] };
        await this.write(db);
        return this.public(db);
      }
      case "SWITCH":
        this.account(db, id);
        db.activeAccountId = id;
        await this.write(db);
        return this.public(db);
      case "DISCONNECT": {
        const a = this.account(db, id);
        if (!a.demo) await this.auth.disconnect(a);
        db.accounts = db.accounts.filter((x) => x.id !== id);
        delete db.mail[id];
        delete db.recent[id];
        db.drafts = db.drafts.filter((x) => x.accountId !== id);
        db.jobs = db.jobs.filter((x) => x.accountId !== id);
        if (!db.accounts.length) {
          const demo = createDatabase();
          db.accounts = demo.accounts;
          db.mail = demo.mail;
        }
        if (db.activeAccountId === id) db.activeAccountId = db.accounts[0].id;
        await this.write(db);
        return this.public(db);
      }
      case "LIST": {
        const a = this.account(db, id);
        const query = args.query || viewQuery(args.view || "Inbox");
        let result;
        if (a.demo) result = demoList(db, id, query, args.pageToken);
        else {
          const api = await this.api(db, id);
          result = await api.list(query, args.pageToken);
          db.mail[id].labels = await api.labels();
          const cache = new Map(
            (db.mail[id].threads || []).map((x) => [x.id, x]),
          );
          for (const t of result.threads) cache.set(t.id, t);
          db.mail[id].threads = [...cache.values()].slice(-120);
          await this.write(db);
        }
        return { ...result, labels: db.mail[id].labels };
      }
      case "LIST_ALL": {
        // The combined inbox: one page from each account in one call.
        const ids = (Array.isArray(args.accounts) && args.accounts.length ? args.accounts : db.accounts.map((a) => a.id))
          .filter((x) => db.accounts.some((a) => a.id === x));
        const query = args.query || viewQuery(args.view || "Inbox");
        const results = [];
        for (const accountId of ids) {
          const a = this.account(db, accountId);
          try {
            if (a.demo) results.push({ accountId, ...demoList(db, accountId, query, args.cursors?.[accountId], args.pageSize) });
            else {
              const api = await this.api(db, accountId);
              results.push({ accountId, ...(await api.list(query, args.cursors?.[accountId])) });
            }
          } catch (e) {
            results.push({ accountId, error: e instanceof Error ? e.message : "Could not load mail.", retryAt: e?.retryAt });
          }
        }
        const active = db.mail[db.activeAccountId];
        return { results, labels: active?.labels || [] };
      }
      case "THREAD": {
        const a = this.account(db, id);
        let thread = a.demo
          ? db.mail[id].threads.find((t) => t.id === args.threadId)
          : await (await this.api(db, id)).thread(args.threadId);
        if (!thread) throw new Error("Conversation not found.");
        if (thread.labels.includes("UNREAD")) {
          await this.modify(db, id, thread.id, [], ["UNREAD"]);
          thread.labels = thread.labels.filter((l) => l !== "UNREAD");
        }
        db.recent[id] = [
          {
            id: thread.id,
            subject: thread.subject,
            sender: thread.messages.at(-1)?.from.name,
            at: this.now(),
          },
          ...(db.recent[id] || []).filter((x) => x.id !== thread.id),
        ].slice(0, 15);
        await this.write(db);
        return clone(thread);
      }
      case "ACTIONS_STATUS": return [];
      case "QUEUE_MODIFY": {
        for (const p of args.plans) await this.modify(db, id, p.id, p.add, p.remove);
        await this.write(db);
        return { queued: false };
      }
      case "MODIFY": {
        const thread = db.mail[id]?.threads.find((t) => t.id === args.threadId);
        const before = thread ? [...thread.labels] : null;
        await this.modify(db, id, args.threadId, args.add, args.remove);
        await this.write(db);
        return { before };
      }
      case "MUTE": {
        const a = this.account(db, id);
        if (!a.demo) throw new Error("Use the website to mute conversations.");
        const t = db.mail[id]?.threads.find((t) => t.id === args.threadId);
        const before = t ? [...t.labels] : [];
        await this.modify(
          db,
          id,
          args.threadId,
          args.muted === false ? [] : ["MUTED"],
          args.muted === false ? ["MUTED"] : ["INBOX"],
        );
        await this.write(db);
        return { before };
      }
      case "LABEL_CREATE": {
        const name = String(args.name || "")
          .trim()
          .slice(0, 100);
        if (!name) throw new Error("Name your label.");
        const a = this.account(db, id);
        if (
          db.mail[id].labels.some(
            (l) => l.name.toLowerCase() === name.toLowerCase(),
          )
        )
          throw new Error("That label already exists.");
        const label = a.demo
          ? { id: name, name, type: "user" }
          : await (await this.api(db, id)).createLabel(name);
        db.mail[id].labels.push(label);
        await this.write(db);
        return label;
      }
      case "SAVE_DRAFT": {
        const d = clone(args.draft);
        const a = this.account(db, id);
        d.id = d.id || crypto.randomUUID();
        d.accountId = id;
        d.updated = this.now();
        // Save locally first. Editing never depends on the network being available.
        const i = db.drafts.findIndex(
          (x) => x.id === d.id && x.accountId === id,
        );
        if (i < 0) db.drafts.push(d);
        else db.drafts[i] = d;
        await this.write(db);
        return clone(d);
      }
      case "SYNC_DRAFT": {
        const d = db.drafts.find(
          (x) => x.id === args.draftId && x.accountId === id,
        );
        if (!d) throw new Error("Draft not found.");
        if (!this.account(db, id).demo) {
          const result = await (
            await this.api(db, id)
          ).saveDraft(d, this.account(db, id).email);
          d.gmailDraftId = result.id;
          await this.write(db);
        }
        return clone(d);
      }
      case "DRAFTS": {
        const a = this.account(db, id);
        let remote = [];
        let nextPageToken = "";
        if (!a.demo) {
          const result = await (await this.api(db, id)).drafts(args.pageToken);
          remote = result.drafts;
          nextPageToken = result.nextPageToken;
        }
        const local = db.drafts.filter((x) => x.accountId === id);
        return {
          drafts: [
            ...local,
            ...remote
              .filter(
                (r) => !local.some((l) => l.gmailDraftId === r.gmailDraftId),
              )
              .map((d) => ({ ...d, accountId: id })),
          ],
          nextPageToken,
        };
      }
      case "DELETE_DRAFT": {
        const d = db.drafts.find(
          (x) => x.id === args.draftId && x.accountId === id,
        );
        if (
          (d?.gmailDraftId || args.gmailDraftId) &&
          !this.account(db, id).demo
        )
          await (
            await this.api(db, id)
          ).deleteDraft(d?.gmailDraftId || args.gmailDraftId);
        db.drafts = db.drafts.filter(
          (x) => x.id !== args.draftId || x.accountId !== id,
        );
        await this.write(db);
        return true;
      }
      case "QUEUE_SEND": {
        this.account(db, id);
        validateMessage(args.draft);
        const when = args.when
          ? Number(args.when)
          : this.now() + db.settings.undoSeconds * 1000;
        if (!Number.isFinite(when) || when < this.now() - 1000)
          throw new Error("Choose a future date and time.");
        if (args.draft.remindAt !== undefined && args.draft.remindAt <= when)
          throw new Error("Choose a reminder after the message will be sent.");
        const job = {
          id: crypto.randomUUID(),
          accountId: id,
          type: "send",
          status: "pending",
          when,
          draft: clone(args.draft),
          created: this.now(),
        };
        db.jobs.push(job);
        db.drafts = db.drafts.filter(
          (d) => d.id !== args.draft.id || d.accountId !== id,
        );
        await this.write(db);
        return {
          job: this.public(db).jobs.find((j) => j.id === job.id),
          state: this.public(db),
        };
      }
      case "CANCEL_JOB": {
        const job = db.jobs.find(
          (j) => j.id === args.jobId && j.accountId === id,
        );
        if (!job || !["pending", "failed"].includes(job.status))
          throw new Error(
            "This job has already started. Check Sent before trying again.",
          );
        if (job.type === "snooze")
          await this.modify(db, id, job.threadId, ["INBOX"], []);
        if (job.type === "send")
          db.drafts.push({
            ...job.draft,
            id: job.draft.id || crypto.randomUUID(),
            accountId: id,
            updated: this.now(),
          });
        db.jobs = db.jobs.filter((j) => j.id !== job.id);
        await this.write(db);
        return this.public(db);
      }
      case "SNOOZE": {
        if (
          !Number.isFinite(Number(args.when)) ||
          Number(args.when) <= this.now()
        )
          throw new Error("Choose a future date and time.");
        const thread = db.mail[id]?.threads.find((t) => t.id === args.threadId);
        await this.modify(db, id, args.threadId, [], ["INBOX"]);
        db.jobs = db.jobs.filter(
          (j) =>
            !(
              j.accountId === id &&
              j.type === "snooze" &&
              j.threadId === args.threadId
            ),
        );
        db.jobs.push({
          id: crypto.randomUUID(),
          type: "snooze",
          accountId: id,
          threadId: args.threadId,
          subject: thread?.subject || "Conversation",
          when: Number(args.when),
          status: "pending",
          ...(args.condition === "no_reply"
            ? {
                condition: "no_reply",
                baselineMessageId: thread?.messages.at(-1)?.id,
                baselineAt: this.now(),
              }
            : {}),
        });
        await this.write(db);
        return this.public(db);
      }
      case "JOBS_RUN":
        await this.runJobs(db);
        return this.public(db);
      case "SNIPPET_SAVE": {
        const s = {
          id: args.snippet.id || crypto.randomUUID(),
          name: String(args.snippet.name).trim().slice(0, 100),
          body: String(args.snippet.body || ""),
        };
        if (!s.name || !s.body.trim())
          throw new Error("Add a name and content.");
        const i = db.snippets.findIndex((x) => x.id === s.id);
        if (i < 0) db.snippets.push(s);
        else db.snippets[i] = s;
        await this.write(db);
        return this.public(db);
      }
      case "SNIPPET_DELETE":
        db.snippets = db.snippets.filter((x) => x.id !== args.id);
        await this.write(db);
        return this.public(db);
      case "SPLIT_SAVE": {
        const s = {
          id: args.split.id || crypto.randomUUID(),
          name: String(args.split.name || "")
            .trim()
            .slice(0, 40),
          query: String(args.split.query || "").trim(),
        };
        if (!s.name || !s.query)
          throw new Error("Add a name and a Gmail search query.");
        const i = db.splits.findIndex((x) => x.id === s.id);
        if (i < 0) db.splits.push(s);
        else db.splits[i] = s;
        await this.write(db);
        return this.public(db);
      }
      case "CLASSIFIER_SAVE": {
        const c = cleanClassifier(args.classifier);
        db.classifiers ??= [];
        const i = db.classifiers.findIndex((x) => x.id === c.id);
        if (i < 0) {
          if (db.classifiers.length >= 30) throw new Error("You can have up to 30 labels.");
          db.classifiers.push(c);
        } else db.classifiers[i] = c;
        await this.write(db);
        return this.public(db);
      }
      case "ACTION_OVERRIDE": {
        // "Not an action" for one conversation, or for every mail from a sender.
        const o = (db.actionOverrides ??= { threads: {}, senders: {} });
        if (args.key) o.threads[String(args.key).slice(0, 400)] = args.value !== false;
        if (args.sender) o.senders[String(args.sender).toLowerCase().slice(0, 320)] = args.value !== false;
        for (const bag of [o.threads, o.senders]) {
          for (const k of Object.keys(bag)) if (!bag[k]) delete bag[k];
          const keys = Object.keys(bag);
          for (const k of keys.slice(0, Math.max(0, keys.length - 1000))) delete bag[k];
        }
        await this.write(db);
        return this.public(db);
      }
      case "FILTER_APPLY": {
        // Run a label's actions on matching conversations, once each. A later
        // change by hand in Gmail is never undone, because applied keys stay.
        const c = (db.classifiers || []).find((x) => x.id === args.classifierId);
        if (!c) throw new Error("This label no longer exists.");
        const a = this.account(db, id);
        if (c.accounts?.length && !c.accounts.includes(id)) return { applied: 0 };
        const actions = c.actions || { gmailLabel: true };
        let labelId = "";
        if (actions.gmailLabel) {
          db.mail[id] ??= { threads: [], labels: [] };
          const found = db.mail[id].labels.find((l) => l.name.toLowerCase() === c.name.toLowerCase());
          if (found) labelId = found.id;
          else {
            const label = a.demo ? { id: c.name, name: c.name, type: "user" } : await (await this.api(db, id)).createLabel(c.name);
            db.mail[id].labels.push(label);
            labelId = label.id;
          }
        }
        const add = [...(labelId ? [labelId] : []), ...(actions.star ? ["STARRED"] : [])];
        const remove = [...(actions.skipInbox ? ["INBOX"] : []), ...(actions.markRead ? ["UNREAD"] : [])];
        const done = (db.filtersApplied ??= {});
        let applied = 0;
        for (const threadId of (args.threadIds || []).slice(0, 60).map(String)) {
          const key = `${c.id}:${id}:${threadId}`;
          if (done[key] || (!add.length && !remove.length)) continue;
          await this.modify(db, id, threadId, add, remove);
          done[key] = this.now();
          applied++;
        }
        const keys = Object.keys(done);
        if (keys.length > 5000) for (const k of keys.sort((x, y) => done[x] - done[y]).slice(0, keys.length - 5000)) delete done[k];
        await this.write(db);
        return { applied, labelId, labels: db.mail[id].labels };
      }
      case "CLASSIFIER_DELETE":
        db.classifiers = (db.classifiers || []).filter((x) => x.id !== args.id);
        await this.write(db);
        return this.public(db);
      case "INSIGHTS": {
        // Rules only here. The Worker adds AI when the owner turns it on.
        const out = {};
        for (const item of (args.items || []).slice(0, 120)) {
          const a = db.accounts.find((x) => x.id === item.accountId);
          const thread = a && db.mail[a.id]?.threads.find((t) => t.id === item.threadId);
          if (!thread) continue;
          out[`${a.id}:${thread.id}`] = withRules(analyzeThread(thread, { me: a.email, now: this.now() }), thread, db.classifiers || [], a.id);
        }
        return out;
      }
      case "SPLIT_DELETE":
        db.splits = db.splits.filter((x) => x.id !== args.id);
        await this.write(db);
        return this.public(db);
      case "AI": {
        const a = this.account(db, id);
        if (a.demo)
          throw new Error("Connect Gmail with your OAuth service to use AI.");
        return this.auth.ai(a, {
          task: args.task,
          prompt: args.prompt,
          context: args.context,
        });
      }
      case "ATTACHMENT": {
        if (args.data) return { data: args.data };
        return (await this.api(db, id)).attachment(
          args.messageId,
          args.attachmentId,
        );
      }
      default:
        throw new Error("Unknown operation.");
    }
  }
  async runJobs(db) {
    // A worker restart during delivery is an ambiguous result. Never retry a send automatically.
    for (const job of db.jobs)
      if (job.status === "sending") {
        job.status = "failed";
        job.error = "Delivery was interrupted. Check Sent before resending.";
      }
    for (const job of db.jobs.filter(
      (j) => j.status === "pending" && j.when <= this.now(),
    )) {
      try {
        if (job.type === "snooze") {
          let returnToInbox = true;
          if (job.condition === "no_reply") {
            const a = this.account(db, job.accountId),
              t = a.demo
                ? db.mail[a.id].threads.find((t) => t.id === job.threadId)
                : await (await this.api(db, a.id)).thread(job.threadId);
            const baseline =
              t?.messages.findIndex((m) => m.id === job.baselineMessageId) ??
              -1;
            const later =
              baseline >= 0
                ? t.messages.slice(baseline + 1)
                : (t?.messages || []).filter(
                    (m) => m.date > (job.baselineAt || job.created),
                  );
            returnToInbox = !later.some(
              (m) =>
                !m.labels.includes("SENT") &&
                !m.labels.includes("DRAFT") &&
                m.from.email.toLowerCase() !== a.email.toLowerCase(),
            );
          }
          if (returnToInbox)
            await this.modify(db, job.accountId, job.threadId, ["INBOX"], []);
          job.status = "done";
        } else {
          job.status = "sending";
          await this.write(db);
          const a = this.account(db, job.accountId);
          let sentThreadId, sentMessageId;
          if (a.demo) {
            let t = db.mail[a.id].threads.find(
              (t) => t.id === job.draft.threadId,
            );
            const m = {
              id: crypto.randomUUID(),
              from: { name: a.name, email: a.email },
              to: job.draft.to,
              cc: job.draft.cc || "",
              subject: job.draft.subject,
              date: this.now(),
              text: job.draft.body,
              html: job.draft.html || "",
              attachments: job.draft.attachments || [],
              messageId: `<${crypto.randomUUID()}@simplehuman.example>`,
              labels: ["SENT"],
            };
            if (t) {
              t.messages.push(m);
              t.labels = [...new Set([...t.labels, "SENT"])];
              t.date = m.date;
            } else {
              t = {
                id: crypto.randomUUID(),
                subject: m.subject,
                snippet: m.text.slice(0, 150),
                date: m.date,
                labels: ["SENT"],
                messages: [m],
              };
              db.mail[a.id].threads.unshift(t);
            }
            sentThreadId = t.id;
            sentMessageId = m.id;
          } else {
            const api = await this.api(db, a.id);
            const hydrated = clone(job.draft);
            for (const f of hydrated.attachments || [])
              if (!f.data && f.id) {
                const data = await api.attachment(
                  hydrated.sourceMessageId,
                  f.id,
                );
                f.data = data.data.replace(/-/g, "+").replace(/_/g, "/");
              }
            const sent = await api.send(hydrated, a.email);
            sentThreadId = sent.threadId;
            sentMessageId = sent.id;
            job.status = "done";
            await this.write(db);
            if (hydrated.gmailDraftId)
              await api.deleteDraft(hydrated.gmailDraftId).catch(() => {});
          }
          job.status = "done";
          if (job.draft.remindAt && sentThreadId)
            db.jobs.push({
              id: crypto.randomUUID(),
              type: "snooze",
              accountId: job.accountId,
              threadId: sentThreadId,
              subject: job.draft.subject,
              when: job.draft.remindAt,
              condition: job.draft.remindCondition || "no_reply",
              baselineMessageId: sentMessageId,
              baselineAt: this.now(),
              status: "pending",
              created: this.now(),
            });
          if (job.draft.markDone && job.draft.threadId)
            await this.modify(
              db,
              job.accountId,
              job.draft.threadId,
              [],
              ["INBOX"],
            ).catch(() => {});
        }
      } catch (e) {
        job.status = "failed";
        job.error =
          job.type === "send"
            ? `${e.message} Check Sent before resending.`
            : e.message;
      }
      await this.write(db);
    }
    db.jobs = db.jobs.filter(
      (j) => j.status !== "done" || j.when > this.now() - 7 * 86400000,
    );
    await this.write(db);
  }
}
