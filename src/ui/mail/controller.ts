import { rpc as transport } from "./client";
import { address, recipients, bytes64 } from "../../core/mail.js";
import {
  intents,
  remember,
  forget,
  discardAccount,
  reconcileIntents,
} from "./action-outbox";
import { journal } from "./draft-journal";
import { dayKey, calendarRange, type CalendarState } from "./calendar";
import { readMailRoute, snapshotRoute, mailRouteUrl } from "./navigation";
// Only what classification needs leaves the list: no HTML bodies.
const slim = (t: MailThread) => ({
  ...t,
  messages: t.messages.slice(-4).map((m) => ({
    ...m,
    html: "",
    text: (m.visibleText || m.text || "").slice(0, 4000),
    visibleText: undefined,
    attachments: m.attachments.map((a) => ({ filename: a.filename, mimeType: a.mimeType, size: a.size })),
  })),
});
import type {
  MailDraft,
  MailRpc,
  MailThread,
  MailLabel,
  WorkspaceState,
  MailBootstrap,
  Insight,
} from "./types";
import {
  DEFAULT_VIEW,
  isInsightView,
  isListView,
  keep,
  rulesFor,
  insightId,
  sortForView,
  viewQuery,
  withOverrides,
  overrideKey,
  VIEW_SOURCE,
  type ViewKind,
} from "./views";
export type Modal = {
  type: string;
  query?: string;
  mode?: string;
  condition?: "no_reply" | "always";
  ids?: string[];
  value?: any;
  title?: string;
  run?: () => Promise<void>;
};
export type Snapshot = {
  state: WorkspaceState | null;
  threads: MailThread[];
  thread: MailThread | null;
  draft: MailDraft | null;
  inline: boolean;
  view: string;
  query: string;
  nextPage: string;
  estimate: number;
  selected: number;
  selection: Set<string>;
  labels: MailLabel[];
  drafts: MailDraft[];
  nav: boolean;
  modal: Modal | null;
  loading: boolean;
  busy: boolean;
  status: string;
  error: string;
  notice: { id: number; text: string; undo?: () => Promise<void> }[];
  recovery: MailDraft[];
  calendar: CalendarState | null;
  syncStatus: string;
  /** "all" for the combined inbox, or one account id. */
  scope: string;
  /** Quick filters: unread, people, attachments, starred. */
  filters: string[];
  /** Insights by `${accountId}:${threadId}`. */
  insights: Record<string, Insight>;
  /** Accounts that failed to load in the combined inbox. */
  failed: string[];
  /** Conversations loaded for the open view (Subscriptions, Spending…). */
  viewThreads: MailThread[];
  /** True while a view's facts are being read by AI. */
  viewReading: boolean;
  /** True while AI insights for the loaded mail are on their way. */
  refining: boolean;
  /** Needs action counts from the last inbox load, for the sidebar. */
  attention: { total: number; overdue: number; today: number; unread: Record<string, number> };
};
export class MailController {
  snapshot: Snapshot = {
    state: null,
    threads: [],
    thread: null,
    draft: null,
    inline: false,
    view: DEFAULT_VIEW,
    query: "",
    nextPage: "",
    estimate: 0,
    selected: 0,
    selection: new Set(),
    labels: [],
    drafts: [],
    nav: false,
    modal: null,
    loading: true,
    busy: false,
    status: "Saved",
    error: "",
    notice: [],
    recovery: [],
    calendar: null,
    syncStatus: "",
    scope: "all",
    filters: [],
    insights: {},
    failed: [],
    attention: { total: 0, overdue: 0, today: 0, unread: {} },
    refining: false,
    viewThreads: [],
    viewReading: false,
  };
  listeners = new Set<() => void>();
  private lastDraftId = "";
  rpc: MailRpc;
  private ticket = 0;
  private pendingActions: any[] = [];
  private queueReading = false;
  private outboxFlushing = false;
  private queueKnown = new Set<string>();
  private queueRestore = new Map<
    string,
    { accountId: string; view: string; query: string; rows: MailThread[] }
  >();
  private cooldown = new Map<string, number>();
  private calendarTicket = 0;
  private draftChannel: BroadcastChannel | undefined;
  private privacyChannel: BroadcastChannel | undefined;
  private initialized = false;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private saveChain = Promise.resolve();
  private undoAction: (() => Promise<void>) | undefined;
  private intervals: ReturnType<typeof setInterval>[] = [];
  private initial?: MailBootstrap;
  private readCache = new Map<string, { at: number; value: any }>();
  private reading = new Map<string, Promise<any>>();
  private readEpoch = 0;
  private navigationReady = false;
  private restoringNavigation = false;
  private navigationTicket = 0;
  private searchEntryPending = false;
  private onHistory = () => {
    void this.run(() => this.restoreNavigation());
  };
  constructor(rpc: MailRpc = transport, initial?: MailBootstrap) {
    this.rpc = rpc;
    this.initial = initial;
    if (initial) this.snapshot = { ...this.snapshot, state: initial.state };
  }
  private clearReads() {
    this.readEpoch++;
    this.readCache.clear();
    this.reading.clear();
  }
  async refresh() {
    // Reuse a read already in flight; repeated refresh presses cannot fan out.
    this.readCache.clear();
    await this.load(false, true);
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.snapshot;
  patch(next: Partial<Snapshot>, recordNavigation = true) {
    const before = snapshotRoute(this.snapshot);
    this.snapshot = { ...this.snapshot, ...next };
    for (const f of this.listeners) f();
    if (
      recordNavigation &&
      JSON.stringify(before) !== JSON.stringify(snapshotRoute(this.snapshot))
    ) {
      // A new user action wins over a history read still in flight.
      if (this.restoringNavigation) {
        ++this.navigationTicket;
        this.restoringNavigation = false;
        this.navigationReady = true;
      }
      this.writeNavigation();
    }
  }
  private writeNavigation(replace = false) {
    if (!this.navigationReady || this.restoringNavigation) return;
    const url = mailRouteUrl(
      new URL(location.href),
      snapshotRoute(this.snapshot),
    );
    if (url !== location.pathname + location.search + location.hash)
      history[replace ? "replaceState" : "pushState"]({}, "", url);
  }
  private async restoreNavigation(initial = false) {
    if (!initial && this.snapshot.calendar?.edit) {
      const calendar = this.snapshot.calendar;
      // Keep the requested entry intact. Reinsert the current view so that
      // cancelling the confirmation still lets Back ask again next time.
      history.pushState(
        {},
        "",
        mailRouteUrl(new URL(location.href), snapshotRoute(this.snapshot)),
      );
      this.modal({
        type: "calendar-discard",
        run: async () => {
          this.patch({ calendar: { ...calendar, edit: undefined } });
          history.back();
        },
      });
      return;
    }
    const navigation = ++this.navigationTicket;
    const target = readMailRoute(new URL(location.href));
    this.searchEntryPending = false;
    this.restoringNavigation = true;
    ++this.ticket;
    ++this.calendarTicket;
    try {
      // Leaving a draft must finish its existing save before history hides it.
      await this.closeDraft(false);
      if (navigation !== this.navigationTicket) return;
      const wantAll = target.account === "all" || !target.account;
      const scopeChanged = (this.snapshot.scope === "all") !== wantAll;
      if (wantAll) this.patch({ scope: "all" }, false);
      const accountChanged =
        !wantAll && target.account !== this.snapshot.state?.activeAccountId;
      if (!wantAll) this.patch({ scope: target.account }, false);
      if (accountChanged) {
        if (!this.snapshot.state?.accounts.some((a) => a.id === target.account))
          throw new Error(
            "This account is not connected. Choose an account to continue.",
          );
        const state = await this.call("SWITCH", { accountId: target.account });
        if (navigation !== this.navigationTicket) return;
        this.patch(
          {
            state,
            thread: null,
            calendar: null,
            threads: [],
            drafts: [],
          },
          false,
        );
        this.pendingActions = [];
        await this.readActions(false);
      }
      const sameList =
        !initial &&
        !accountChanged &&
        !scopeChanged &&
        this.snapshot.view === target.view &&
        this.snapshot.query === target.query;
      this.patch(
        {
          view: target.view,
          query: target.query,
          thread: null,
          calendar: null,
          modal: null,
          nav: false,
          selection: new Set(),
          loading: !sameList,
          ...(sameList
            ? {}
            : { threads: [], drafts: [], nextPage: "", selected: 0 }),
        },
        false,
      );
      if (!sameList) await this.load();
      if (navigation !== this.navigationTicket) return;
      if (target.thread) {
        // Combined-inbox links name the account: "<account>~<thread>".
        const [owner, id] = target.thread.includes("~") ? target.thread.split("~") : ["", target.thread];
        if (owner) {
          const at = this.snapshot.threads.findIndex((t) => t.id === id && t.accountId === owner);
          if (at >= 0) this.patch({ selected: at }, false);
          else this.restoreTarget = { id, accountId: owner };
        }
        await this.open(id, false).finally(() => {
          this.restoreTarget = null;
        });
      }
      if (navigation !== this.navigationTicket) return;
      if (target.calendar)
        await this.openCalendar(
          target.date || dayKey(new Date()),
          target.calendar,
          false,
        );
      if (navigation !== this.navigationTicket) return;
      const draft = this.snapshot.state?.drafts.find(
        (d) => d.id === target.draft && d.accountId === this.account?.id,
      );
      if (draft) this.compose(draft, !!target.thread, false);
    } catch (e) {
      if (navigation === this.navigationTicket) {
        this.patch({ loading: false });
        if (initial) throw e;
        this.toast(
          e instanceof Error ? e.message : "Could not restore this view.",
        );
        // A failed save leaves the draft visible, with a URL that still names it.
      }
    } finally {
      if (navigation === this.navigationTicket) {
        this.restoringNavigation = false;
        this.navigationReady = true;
        this.writeNavigation(true);
      }
    }
  }
  // The account in use. In the combined inbox this is the account of the
  // conversation in focus, so replies and actions go to the right mailbox.
  get account() {
    const state = this.snapshot.state;
    if (!state) return undefined;
    if (this.snapshot.scope === "all") {
      const t = this.snapshot.thread || this.snapshot.threads[this.snapshot.selected];
      const id = this.snapshot.draft?.accountId || t?.accountId || state.activeAccountId;
      return state.accounts.find((a) => a.id === id) || state.accounts[0];
    }
    return state.accounts.find((a) => a.id === state.activeAccountId);
  }
  scopeAccounts() {
    const state = this.snapshot.state;
    if (!state) return [];
    return this.snapshot.scope === "all"
      ? state.accounts
      : state.accounts.filter((a) => a.id === state.activeAccountId);
  }
  private restoreTarget: { id: string; accountId: string } | null = null;
  accountOf(threadId: string) {
    if (this.restoreTarget?.id === threadId) return this.restoreTarget.accountId;
    const t =
      this.snapshot.thread?.id === threadId
        ? this.snapshot.thread
        : this.snapshot.threads.find((x) => x.id === threadId);
    return t?.accountId || this.account?.id || "";
  }
  call = async (method: string, args: Record<string, unknown> = {}) => {
    const accountId = String(args.accountId || this.account?.id || "");
    const provider = method.startsWith("CALENDAR_") ? "calendar" : "gmail";
    const cacheable =
      !!accountId &&
      !!this.snapshot.state &&
      ["LIST", "LIST_ALL", "CALENDAR_LIST"].includes(method);
    if (
      [
        "QUEUE_MODIFY",
        "MODIFY",
        "MUTE",
        "SNOOZE",
        "DISCONNECT",
        "SWITCH",
        "SETTINGS",
        "SPLIT_SAVE",
        "SPLIT_DELETE",
        "LABEL_CREATE",
        "QUEUE_SEND",
        "SYNC_DRAFT",
        "FILTER_APPLY",
      ].includes(method) ||
      (method.startsWith("CALENDAR_") &&
        !["CALENDAR_LIST", "CALENDAR_AVAILABILITY"].includes(method))
    )
      this.clearReads();
    const key = JSON.stringify([
      this.snapshot.state?.ownerId || "demo",
      accountId,
      method,
      args,
    ]);
    const now = Date.now();
    for (const [k, row] of this.readCache)
      if (now - row.at >= 15000) this.readCache.delete(k);
    if (cacheable) {
      const cached = this.readCache.get(key);
      if (cached) return structuredClone(cached.value);
      const pending = this.reading.get(key);
      if (pending) return structuredClone(await pending);
    }
    const epoch = this.readEpoch;
    const request = (async () => {
      try {
        const value = await this.rpc(method, { accountId, ...args });
        if (
          cacheable &&
          epoch === this.readEpoch &&
          !value?.stale &&
          !value?.retryAt
        ) {
          this.readCache.delete(key);
          this.readCache.set(key, {
            at: Date.now(),
            value: structuredClone(value),
          });
          while (this.readCache.size > 5)
            this.readCache.delete(this.readCache.keys().next().value!);
        }
        return value;
      } catch (e) {
        const error = e as Error & { retryAt?: number; provider?: string };
        if (error.retryAt)
          this.cooldown.set(
            `${accountId}:${error.provider || provider}`,
            error.retryAt,
          );
        throw e;
      }
    })();
    if (cacheable) this.reading.set(key, request);
    try {
      return await request;
    } finally {
      if (this.reading.get(key) === request) this.reading.delete(key);
    }
  };
  private restoreRows(rows: MailThread[]) {
    const ids = new Set(rows.map((t) => t.id));
    const added = rows.filter(
      (t) => !this.snapshot.threads.some((x) => x.id === t.id),
    ).length;
    this.patch({
      threads: [
        ...this.snapshot.threads.filter((t) => !ids.has(t.id)),
        ...rows,
      ].sort((a, b) => b.date - a.date),
      estimate: this.snapshot.estimate + added,
    });
  }
  private async readActions(notify = true, only?: string) {
    if (!this.account || this.queueReading) return;
    this.queueReading = true;
    // The combined inbox reads every account's queue; one account reads its own.
    const ids = only ? [only] : this.scopeAccounts().map((a) => a.id);
    try {
      for (const accountId of ids) {
        const rows = await this.call("ACTIONS_STATUS", { accountId });
        if (!this.scopeAccounts().some((a) => a.id === accountId) || !Array.isArray(rows)) continue;
        this.applyActions(rows, notify, accountId);
      }
    } finally {
      this.queueReading = false;
    }
  }
  private applyActions(rows: any[], notify = true, accountId = this.account?.id) {
    if (!accountId) return;
    const previous = new Set(
      this.pendingActions.filter((r) => r.accountId === accountId).map((r) => r.id),
    );
    // A view can be read after submission but before the worker saves changes.
    // Drop that view when confirmed progress or a terminal result arrives.
    if (
      rows.some((row) => {
        const pending = this.pendingActions.find((p) => p.id === row.id);
        return (
          pending &&
          (pending.cursor !== row.cursor || pending.status !== row.status)
        );
      })
    )
      this.clearReads();
    const confirmed = rows.some(
      (r: any) =>
        r.status === "done" &&
        (previous.has(r.id) || this.queueKnown.has(r.id)),
    );
    this.pendingActions = [
      ...this.pendingActions.filter((r) => r.accountId !== accountId),
      ...rows.filter((r: any) => r.status === "queued").map((r: any) => ({ ...r, accountId })),
    ];
    const local = this.snapshot.state?.ownerId
      ? intents(this.snapshot.state.ownerId, accountId)
      : [];
    this.pendingActions.push(
      ...local.map((r) => ({
        id: r.operationId,
        accountId,
        status: "queued",
        cursor: 0,
        total: r.plans.length,
        nextAt: 0,
        plans: r.plans,
      })),
    );
    for (const row of rows) {
      if (
        notify &&
        (previous.has(row.id) || this.queueKnown.has(row.id)) &&
        row.status === "failed"
      ) {
        const saved = this.queueRestore.get(row.id);
        if (
          saved &&
          saved.accountId === accountId &&
          (this.snapshot.scope === "all" || this.account?.id === accountId) &&
          saved.view === this.snapshot.view &&
          saved.query === this.snapshot.query
        ) {
          const remaining = new Set(
            row.plans.slice(row.cursor).map((p: any) => p.id),
          );
          const restored = saved.rows.filter(
            (t) =>
              remaining.has(t.id) &&
              !this.snapshot.threads.some((x) => x.id === t.id),
          );
          this.restoreRows(restored);
        }
        this.toast(`${row.cursor} of ${row.total} saved. ${row.error}`);
      }
      if (row.status !== "queued") {
        this.queueRestore.delete(row.id);
        this.queueKnown.delete(row.id);
      }
    }
    const total = this.pendingActions.reduce(
      (n, r) => n + r.total - r.cursor,
      0,
    );
    this.patch({
      syncStatus: total
        ? `${total} mail actions waiting to sync${this.pendingActions.some((r) => r.nextAt > Date.now()) ? ". Gmail is busy." : "."}`
        : "",
    });
    if (
      notify &&
      previous.size &&
      !total &&
      !rows.some((r: any) => previous.has(r.id) && r.status === "failed")
    )
      this.toast(
        confirmed
          ? "Mail actions synced"
          : "Some pending mail actions could not be confirmed. Refresh mail before trying again.",
      );
  }
  private overlayActions(rows: MailThread[]) {
    let result = rows;
    for (const op of this.pendingActions)
      for (const plan of op.plans) {
        const mine = (t: MailThread) =>
          t.id === plan.id && (!op.accountId || !t.accountId || t.accountId === op.accountId);
        result = result.map((t) =>
          mine(t)
            ? {
                ...t,
                labels: [
                  ...new Set([
                    ...t.labels.filter((l) => !plan.remove.includes(l)),
                    ...plan.add,
                  ]),
                ],
              }
            : t,
        );
        const inbox = ["Inbox", "Important", "Other", "Calendar", "Needs action"].includes(
          this.snapshot.view,
        );
        if (
          (inbox && plan.remove.includes("INBOX")) ||
          (this.snapshot.view !== "Trash" && plan.add.includes("TRASH")) ||
          (this.snapshot.view !== "Spam" && plan.add.includes("SPAM"))
        )
          result = result.filter((t) => !mine(t));
      }
    return result;
  }
  private async flushIntents(accountId = this.account?.id) {
    const owner = this.snapshot.state?.ownerId;
    if (!owner || !accountId || this.outboxFlushing || !navigator.onLine)
      return;
    this.outboxFlushing = true;
    const flush = async () => {
      for (const row of intents(owner, accountId)) {
        try {
          const result = await this.call("QUEUE_MODIFY", {
            accountId,
            operationId: row.operationId,
            plans: row.plans,
          });
          forget(row.operationId);
          this.queueKnown.add(result.id);
          const previous = this.queueRestore.get(row.operationId);
          if (previous && result.id !== row.operationId) {
            this.queueRestore.set(result.id, previous);
            this.queueRestore.delete(row.operationId);
          }
        } catch (e) {
          const status = (e as any).status;
          if (status && status < 500 && ![401, 429].includes(status)) {
            forget(row.operationId);
            const before = this.queueRestore.get(row.operationId);
            if (
              before &&
              (before.accountId === this.account?.id || this.snapshot.scope === "all") &&
              before.view === this.snapshot.view &&
              before.query === this.snapshot.query
            ) {
              const affected = new Set(row.plans.map((p) => p.id));
              this.restoreRows(before.rows.filter((t) => affected.has(t.id)));
            }
            this.queueRestore.delete(row.operationId);
            throw e;
          }
          break;
        }
      }
    };
    try {
      if (navigator.locks)
        await navigator.locks.request(
          `simplehuman-labels:${owner}:${accountId}`,
          flush,
        );
      else await flush();
    } finally {
      this.outboxFlushing = false;
    }
  }
  private async queueLabels(
    plans: { id: string; add: string[]; remove: string[] }[],
    accountId: string,
    before?: Snapshot,
  ) {
    const operationId = crypto.randomUUID(),
      owner = this.snapshot.state?.ownerId;
    if (owner && !this.account?.demo) {
      remember({ owner, accountId, operationId, plans, createdAt: Date.now() });
      if (before)
        this.queueRestore.set(operationId, {
          accountId,
          view: before.view,
          query: before.query,
          rows: before.threads,
        });
      await this.flushIntents(accountId);
      await this.readActions(true, accountId);
      return true;
    }
    const result = await this.call("QUEUE_MODIFY", {
      accountId,
      operationId,
      plans,
    });
    if (result.queued) {
      this.queueKnown.add(result.id);
      await this.readActions(true, accountId);
    }
    return result.queued;
  }
  async run(fn: () => Promise<unknown> | unknown) {
    try {
      return await fn();
    } catch (e) {
      this.toast(e instanceof Error ? e.message : "The request failed.");
    }
  }
  toast(text: string, undo?: () => Promise<void>) {
    const id = Date.now() + Math.random();
    if (undo) this.undoAction = undo;
    this.patch({
      notice: [...this.snapshot.notice.slice(-1), { id, text, undo }],
    });
  }
  dismiss(id: number) {
    this.patch({ notice: this.snapshot.notice.filter((n) => n.id !== id) });
  }
  async boot() {
    try {
      const initial = this.initial;
      this.initial = undefined;
      const state = initial?.state || (await this.rpc("BOOT"));
      if (this.snapshot.state?.ownerId !== state.ownerId) this.clearReads();
      this.patch({ state });
      if (initial) this.applyActions(initial.actions, false);
      if (state.ownerId)
        reconcileIntents(
          state.ownerId,
          state.accounts.map((a: any) => a.id),
        );
      for (const a of state.accounts) await this.flushIntents(a.id);
      if (state.ownerId)
        await journal.reconcile(
          state.ownerId,
          state.accounts.map((a: { id: string }) => a.id),
        );
      const rows = await journal.list(
        state.accounts.map((a: { id: string }) => a.id),
      );
      this.patch({ recovery: rows.map((r) => r.draft) });
      if (!initial) await this.readActions(false);
      await this.restoreNavigation(true);
    } catch (e) {
      this.patch({
        error: e instanceof Error ? e.message : "Could not open mail.",
        loading: false,
      });
    }
  }
  start() {
    window.addEventListener("popstate", this.onHistory);
    this.privacyChannel ??= new BroadcastChannel("simplehuman-privacy");
    this.privacyChannel.onmessage = (event) => {
      if (event.data?.type !== "disconnected") return;
      const id = String(event.data.accountId);
      this.clearReads();
      void this.run(async () => {
        await journal.removeAccount(id);
        discardAccount(id);
        const active = this.account?.id === id;
        if (active) {
          clearTimeout(this.saveTimer);
          ++this.ticket;
          this.patch({
            draft: null,
            thread: null,
            calendar: null,
            threads: [],
            drafts: [],
            recovery: [],
          });
        }
        this.patch({ state: await this.rpc("BOOT") });
        if (active && this.account) await this.load();
      });
    };
    this.draftChannel ??= new BroadcastChannel("simplehuman-draft-windows");
    this.draftChannel.onmessage = (event) => {
      const value = event.data;
      if (
        value?.type !== "pop-in" ||
        value.accountId !== this.account?.id ||
        this.snapshot.draft
      )
        return;
      void this.run(async () => {
        const state = await this.call("BOOT"),
          draft = state.drafts.find(
            (d: MailDraft) =>
              d.id === value.id && d.accountId === this.account?.id,
          );
        this.patch({ state });
        if (draft) this.compose(draft, !!this.snapshot.thread);
      });
    };
    if (!this.initialized) {
      this.initialized = true;
      void this.boot();
    }
    this.intervals.push(
      setInterval(() => {
        const s = this.snapshot;
        if (
          s.state &&
          !s.draft &&
          !s.modal &&
          !s.nav &&
          !s.thread &&
          !s.selection.size &&
          !s.loading &&
          !this.pendingActions.length &&
          (this.cooldown.get(`${this.account?.id}:gmail`) || 0) <= Date.now() &&
          document.visibilityState === "visible"
        )
          void this.run(() => this.load(false, true));
      }, 60000),
    );
    this.intervals.push(
      setInterval(() => {
        const owner = this.snapshot.state?.ownerId,
          waiting = owner
            ? (this.snapshot.state?.accounts || []).filter((a) => intents(owner, a.id).length)
            : [];
        if (this.pendingActions.length || waiting.length)
          void this.run(async () => {
            // Every account with local actions, not only the one in focus.
            for (const a of waiting) await this.flushIntents(a.id);
            await this.flushIntents();
            await this.readActions();
          });
        if (
          this.snapshot.state?.cleanupPending ||
          this.snapshot.state?.jobs.some((j) => j.status === "pending")
        )
          void this.run(async () =>
            this.patch({ state: await this.call("JOBS_RUN") }),
          );
      }, 4000),
    );
  }
  stop() {
    window.removeEventListener("popstate", this.onHistory);
    this.clearReads();
    this.privacyChannel?.close();
    this.privacyChannel = undefined;
    this.draftChannel?.close();
    this.draftChannel = undefined;
    for (const i of this.intervals) clearInterval(i);
    this.intervals = [];
    clearTimeout(this.saveTimer);
    if (this.snapshot.draft)
      void journal.save(this.snapshot.draft, this.snapshot.state?.ownerId);
  }
  async load(append = false, quiet = false) {
    if (!this.account) return;
    const ticket = ++this.ticket,
      s = this.snapshot;
    if (
      this.snapshot.scope !== "all" &&
      (this.cooldown.get(`${this.account.id}:gmail`) || 0) > Date.now() &&
      s.threads.length
    )
      return;
    this.patch({
      loading: true,
      error: "",
      ...(!append && !quiet && !s.threads.length
        ? { threads: [], nextPage: "", selection: new Set<string>() }
        : {}),
    });
    try {
      if (["Scheduled", "Reminders", "Snippets"].includes(s.view)) {
        const state = await this.call("BOOT");
        if (ticket === this.ticket) this.patch({ state });
      } else if (s.view === "Drafts") {
        const r = await this.call("DRAFTS", {
          pageToken: append ? s.nextPage : undefined,
        });
        if (ticket === this.ticket)
          this.patch({
            drafts: append ? [...s.drafts, ...r.drafts] : r.drafts,
            nextPage: r.nextPageToken || "",
          });
      } else if (s.view.startsWith("v:")) {
        await this.loadView(s.view.slice(2) as ViewKind);
      } else if (s.view === "Views") {
        // The view picker needs no mail.
      } else await this.loadList(ticket, append, quiet);
    } catch (e) {
      if (ticket === this.ticket) {
        const message = e instanceof Error ? e.message : "Could not load mail.";
        if (s.threads.length) {
          this.patch({ threads: s.threads, error: "" });
          this.toast(message);
        } else this.patch({ error: message });
      }
    } finally {
      if (ticket === this.ticket) this.patch({ loading: false });
    }
  }
  // Conversations loaded for the current view, before view filters.
  private pool: MailThread[] = [];
  private cursors: Record<string, string> = {};
  private insightTicket = 0;
  // Load one page from each account in scope and merge by date. Mail older
  // than an account that still has more pages stays hidden until "Load
  // more", so the combined list never skips mail from a slower account.
  private async loadList(ticket: number, append: boolean, quiet: boolean) {
    const s = this.snapshot,
      state = s.state!;
    const accounts = this.scopeAccounts().filter(
      (a) => !append || this.cursors[a.id],
    );
    const query = viewQuery(s.view, state.splits, s.query, s.filters);
    const results =
      s.scope === "all" && state.accounts.length > 1
        ? await this.listAll(accounts, s.view === "No Reply" ? "in:sent" : query, append)
        : await Promise.all(
      accounts.map(async (a) => {
        if (
          s.scope === "all" &&
          (this.cooldown.get(`${a.id}:gmail`) || 0) > Date.now()
        )
          return { a, skipped: true as const };
        try {
          const r = await this.call("LIST", {
            accountId: a.id,
            view: s.view === "No Reply" ? "Sent" : s.view,
            query: s.view === "No Reply" ? "in:sent" : query,
            pageToken: append ? this.cursors[a.id] : undefined,
          });
          return { a, r };
        } catch (error) {
          return { a, error: error as Error };
        }
      }),
    );
    if (ticket !== this.ticket) return;
    const failed = results.filter((x) => "error" in x && x.error);
    if (failed.length && failed.length === results.length)
      throw (failed[0] as any).error;
    const cursors = append ? { ...this.cursors } : {};
    const incoming: MailThread[] = [];
    let labels = s.labels,
      estimate = 0,
      stale = false;
    for (const x of results) {
      if (!("r" in x) || !x.r) {
        if ("skipped" in x && append) cursors[x.a.id] = this.cursors[x.a.id];
        continue;
      }
      const { a, r } = x;
      if (r.retryAt) this.cooldown.set(`${a.id}:gmail`, r.retryAt);
      if (r.stale) stale = true;
      cursors[a.id] = r.nextPageToken || "";
      let rows: MailThread[] = r.threads.map((t: MailThread) => ({ ...t, accountId: a.id }));
      if (s.view === "No Reply")
        rows = rows.filter(
          (t) =>
            t.messages.at(-1)?.from.email.toLowerCase() === a.email.toLowerCase(),
        );
      incoming.push(...rows);
      if ((a.id === state.activeAccountId || accounts.length === 1) && r.labels) labels = r.labels;
      estimate += s.view === "No Reply" ? rows.length : r.estimate || rows.length;
    }
    if (stale) this.toast("Showing recent mail. Gmail is busy; updates will resume later.");
    const failedEmails = failed.map((x) => x.a.email);
    if (failedEmails.length)
      this.toast(`Couldn’t load ${failedEmails.join(", ")}. Showing your other accounts.`);
    this.cursors = cursors;
    const merged = new Map<string, MailThread>(
      (append ? this.pool : []).map((t) => [insightId(t), t]),
    );
    for (const t of incoming) merged.set(insightId(t), t);
    this.pool = this.overlayActions([...merged.values()]).sort((a, b) => b.date - a.date);
    const insights = { ...s.insights, ...rulesFor(incoming, state) };
    this.patch({
      labels: this.snapshot.labels?.length && labels === s.labels ? this.snapshot.labels : labels || [],
      insights,
      failed: failedEmails,
      nextPage: Object.values(cursors).some(Boolean) ? "more" : "",
      estimate,
    });
    this.applyView(quiet);
    void this.refineInsights(incoming);
  }
  // One server call for every account in the combined inbox.
  private async listAll(accounts: { id: string; email: string }[], query: string | undefined, append: boolean) {
    const ready = accounts.filter(
      (a) => (this.cooldown.get(`${a.id}:gmail`) || 0) <= Date.now(),
    );
    const value = await this.call("LIST_ALL", {
      accounts: ready.map((a) => a.id),
      query,
      cursors: append ? this.cursors : {},
      pageSize: 20,
    });
    this.patch({ labels: value.labels || this.snapshot.labels || [] });
    return accounts.map((a) => {
      const r = value.results.find((x: any) => x.accountId === a.id);
      if (!r) return { a, skipped: true as const };
      if (r.error) {
        if (r.retryAt) this.cooldown.set(`${a.id}:gmail`, r.retryAt);
        return { a, error: new Error(r.error) };
      }
      return { a, r };
    });
  }
  // The visible list: the pool filtered by the view and quick filters, up to
  // the oldest mail every account with more pages has reached.
  private applyView(quiet = true) {
    const s = this.snapshot;
    const open = Object.entries(this.cursors).filter(([, c]) => c);
    let frontier = 0;
    if (open.length > 1 || (open.length && Object.keys(this.cursors).length > 1))
      for (const [id] of open) {
        const own = this.pool.filter((t) => t.accountId === id);
        if (own.length) frontier = Math.max(frontier, own.at(-1)!.date);
      }
    const visible = sortForView(
      s.view,
      this.pool.filter(
        (t) => t.date >= frontier && keep(s.view, t, s.insights[insightId(t)], s.filters),
      ),
      s.insights,
    );
    if (["Inbox", "Important", "Other", "Needs action"].includes(s.view) && !s.filters.length) {
      const live = this.pool.filter((t) => t.labels.includes("INBOX"));
      const items = live.map((t) => s.insights[insightId(t)]).filter((x) => x?.needsAction);
      const unread: Record<string, number> = {};
      for (const t of live) if (t.labels.includes("UNREAD")) unread[t.accountId!] = (unread[t.accountId!] || 0) + 1;
      this.patch({
        attention: {
          total: items.length,
          overdue: items.filter((x) => x.urgency === "overdue").length,
          today: items.filter((x) => x.urgency === "today").length,
          unread,
        },
      });
    }
    const focused = s.threads[s.selected];
    const at = focused ? visible.findIndex((t) => insightId(t) === insightId(focused)) : -1;
    this.patch({
      threads: visible,
      selected: quiet && at >= 0 ? at : quiet ? Math.max(0, Math.min(s.selected, visible.length - 1)) : 0,
    });
  }
  // Ask the server (AI when on) for better insights, then refilter once.
  private async refineInsights(threads: MailThread[]) {
    const state = this.snapshot.state;
    if (!state || !threads.length) return;
    const ticket = ++this.insightTicket, view = this.snapshot.view;
    if (state.settings.ai?.enabled) this.patch({ refining: true });
    const byAccount = new Map<string, MailThread[]>();
    for (const t of threads) byAccount.set(t.accountId!, [...(byAccount.get(t.accountId!) || []), t]);
    const updates: Record<string, Insight> = {};
    await Promise.all(
      [...byAccount].map(async ([accountId, rows]) => {
        for (let i = 0; i < rows.length; i += 30) {
          const value = await this.call("INSIGHTS", {
            accountId,
            items: rows.slice(i, i + 30).map((t) => ({ accountId, threadId: t.id, thread: slim(t) })),
          }).catch(() => null);
          if (value) Object.assign(updates, value);
        }
      }),
    );
    if (ticket === this.insightTicket) this.patch({ refining: false });
    if (ticket !== this.insightTicket || !Object.keys(updates).length) return;
    const st = this.snapshot.state!;
    for (const t of threads)
      if (updates[insightId(t)]) updates[insightId(t)] = withOverrides(updates[insightId(t)], t, st);
    this.patch({ insights: { ...this.snapshot.insights, ...updates } });
    if (this.snapshot.view === view && (isInsightView(view) || this.snapshot.filters.includes("people")))
      this.applyView(true);
    void this.applyFilters(threads);
  }
  // Labels act like Gmail filters: run their actions on matching mail.
  // The server applies each label to a conversation once.
  private filterSeen = new Set<string>();
  async applyFilters(threads: MailThread[], only?: string, matched = false) {
    const state = this.snapshot.state;
    const filters = (state?.classifiers || []).filter(
      (c) => c.enabled !== false && (!only || c.id === only) && c.actions && Object.values(c.actions).some(Boolean),
    );
    if (!state || !filters.length) return 0;
    let all = 0;
    for (const c of filters) {
      let total = 0;
      const byAccount = new Map<string, string[]>();
      for (const t of threads) {
        const key = `${c.id}:${t.accountId}:${t.id}`;
        if (this.filterSeen.has(key) || (!matched && !this.snapshot.insights[insightId(t)]?.labels.includes(c.id))) continue;
        this.filterSeen.add(key);
        byAccount.set(t.accountId!, [...(byAccount.get(t.accountId!) || []), t.id]);
      }
      for (const [accountId, ids] of byAccount) {
        const r = await this.call("FILTER_APPLY", { accountId, classifierId: c.id, threadIds: ids }).catch(() => null);
        if (!r?.applied) continue;
        total += r.applied;
        const add = [r.labelId, c.actions?.star ? "STARRED" : ""].filter(Boolean) as string[];
        const remove = [c.actions?.skipInbox ? "INBOX" : "", c.actions?.markRead ? "UNREAD" : ""].filter(Boolean);
        const update = (t: MailThread) => ({ ...t, labels: [...new Set([...t.labels.filter((l) => !remove.includes(l)), ...add])] });
        const leave = c.actions?.skipInbox && ["Inbox", "Important", "Other", "Needs action"].includes(this.snapshot.view);
        this.syncPool(ids, false, (t) => (t.accountId === accountId ? update(t) : t));
        this.patch({
          threads: this.snapshot.threads
            .filter((t) => !(leave && t.accountId === accountId && ids.includes(t.id)))
            .map((t) => (t.accountId === accountId && ids.includes(t.id) ? update(t) : t)),
        });
        if (leave) this.pool = this.pool.filter((t) => !(t.accountId === accountId && ids.includes(t.id)));
      }
      if (total) this.toast(`“${c.name}” applied to ${total} conversation${total === 1 ? "" : "s"}`);
      all += total;
    }
    return all;
  }
  // Keep the pool in step with optimistic list changes.
  private syncPool(ids: string[], remove: boolean, update?: (t: MailThread) => MailThread) {
    this.pool = this.pool
      .filter((t) => !remove || !ids.includes(t.id))
      .map((t) => (update && ids.includes(t.id) ? update(t) : t));
  }
  async setScope(scope: string) {
    if (scope !== "all" && !this.snapshot.state?.accounts.some((a) => a.id === scope)) return;
    await this.closeDraft(false);
    if (scope !== "all" && scope !== this.snapshot.state?.activeAccountId) {
      const state = await this.call("SWITCH", { accountId: scope });
      this.patch({ state });
    }
    this.patch({ scope, thread: null, threads: [], selection: new Set(), selected: 0, nextPage: "" });
    this.pool = [];
    this.cursors = {};
    this.writeNavigation();
    if (isListView(this.snapshot.view)) await this.load();
  }
  // Recompute rule insights for everything loaded (after a settings change).
  private rescore() {
    const state = this.snapshot.state;
    if (!state) return;
    this.patch({ insights: { ...this.snapshot.insights, ...rulesFor(this.pool, state) } });
    this.applyView(true);
    void this.refineInsights(this.pool);
  }
  async saveClassifier(classifier: Partial<import("./types").Classifier>) {
    const state = await this.call("CLASSIFIER_SAVE", { classifier });
    this.patch({ state, modal: null });
    this.rescore();
    return state.classifiers?.find((c: any) => c.name === classifier.name);
  }
  async deleteClassifier(id: string) {
    this.patch({ state: await this.call("CLASSIFIER_DELETE", { id }), modal: null });
    if (this.snapshot.view === `lbl:${id}`) await this.view("Inbox");
    else this.rescore();
  }
  async notAction(t: MailThread, everyFromSender = false) {
    const sender = (t.messages.at(-1)?.from.email || "").toLowerCase();
    const state = await this.call("ACTION_OVERRIDE", everyFromSender ? { sender } : { key: overrideKey(t) });
    this.patch({ state });
    const id = insightId(t);
    const current = this.snapshot.insights[id];
    if (current) this.patch({ insights: { ...this.snapshot.insights, [id]: withOverrides(current, t, state) } });
    this.applyView(true);
    this.toast(everyFromSender ? `Mail from ${sender} won’t need action` : "Removed from Needs action", async () => {
      this.patch({ state: await this.call("ACTION_OVERRIDE", everyFromSender ? { sender, value: false } : { key: overrideKey(t), value: false }) });
      this.rescore();
    });
  }
  async setSettings(settings: Record<string, unknown>) {
    const state = await this.call("SETTINGS", { settings });
    this.patch({ state });
    return state;
  }
  async setAI(enabled: boolean) {
    await this.setSettings({ ai: { enabled } });
    this.rescore();
  }
  // AI helpers for the reader and composer. Each sends only the open thread.
  async ai(method: string, args: Record<string, unknown> = {}) {
    const t = this.snapshot.thread;
    return this.call(method, {
      ...args,
      accountId: args.accountId || this.account?.id,
      ...(t && !("thread" in args) ? { thread: slim(t) } : {}),
    });
  }
  // A view loads its own slice of mail from every account, a few pages
  // deep, then sorts it with rules, AI insights and (with AI on) AI facts.
  private viewTicket = 0;
  async loadView(kind: ViewKind) {
    const state = this.snapshot.state;
    if (!state || !VIEW_SOURCE[kind]) return;
    const ticket = ++this.viewTicket, source = VIEW_SOURCE[kind];
    let cursors: Record<string, string> = {};
    const rows = new Map<string, MailThread>();
    for (let page = 0; page < source.pages; page++) {
      const accounts = state.accounts.filter((a) => page === 0 || cursors[a.id]);
      if (!accounts.length) break;
      const value = await this.call("LIST_ALL", {
        accounts: accounts.map((a) => a.id),
        query: source.query,
        cursors: page ? cursors : {},
        pageSize: 40,
      });
      if (ticket !== this.viewTicket) return;
      cursors = {};
      for (const r of value.results || []) {
        if (r.error) continue;
        cursors[r.accountId] = r.nextPageToken || "";
        for (const t of r.threads) rows.set(`${r.accountId}:${t.id}`, { ...t, accountId: r.accountId });
      }
      const list = [...rows.values()].sort((a, b) => b.date - a.date);
      this.patch({ viewThreads: list, insights: { ...this.snapshot.insights, ...rulesFor(list, state) } });
    }
    const list = this.snapshot.viewThreads;
    await this.refineInsights(list);
    if (ticket === this.viewTicket && state.settings.ai?.enabled) await this.readFacts(list, source.categories, ticket);
  }
  // Ask AI for exact amounts, dates and plans, a few emails at a time.
  private async readFacts(list: MailThread[], categories: string[], ticket: number) {
    const wanted = list.filter((t) => categories.includes(this.snapshot.insights[insightId(t)]?.category || "") && this.snapshot.insights[insightId(t)]?.facts?.source !== "ai");
    if (!wanted.length) return;
    this.patch({ viewReading: true });
    try {
      const byAccount = new Map<string, MailThread[]>();
      for (const t of wanted.slice(0, 160)) byAccount.set(t.accountId!, [...(byAccount.get(t.accountId!) || []), t]);
      for (const [accountId, rows] of byAccount)
        for (let i = 0; i < rows.length; i += 20) {
          const value = await this.call("AI_FACTS", {
            accountId,
            items: rows.slice(i, i + 20).map((t) => ({ accountId, thread: slim(t) })),
          }).catch(() => null);
          if (ticket !== this.viewTicket) return;
          if (!value) continue;
          const insights = { ...this.snapshot.insights };
          for (const [id, facts] of Object.entries(value as Record<string, any>))
            if (insights[id]) insights[id] = { ...insights[id], facts: { ...insights[id].facts, ...facts } };
          this.patch({ insights });
        }
    } finally {
      if (ticket === this.viewTicket) this.patch({ viewReading: false });
    }
  }
  async setViews(enabled: string[]) {
    return this.setSettings({ views: { enabled } });
  }
  async toggleFilter(id: string) {
    const filters = this.snapshot.filters.includes(id)
      ? this.snapshot.filters.filter((f) => f !== id)
      : [...this.snapshot.filters, id];
    this.patch({ filters });
    if (id === "people") this.applyView(false);
    else await this.load();
  }
  async view(name: string) {
    await this.closeDraft(false);
    this.pool = [];
    this.cursors = {};
    this.patch({
      view: name,
      threads: [],
      nextPage: "",
      thread: null,
      nav: false,
      modal: null,
      query: "",
      selected: 0,
    });
    this.writeNavigation();
    await this.load();
  }
  async search(query = "") {
    await this.closeDraft(false);
    this.patch(
      {
        view: "Search",
        thread: null,
        nav: false,
        modal: null,
        query,
        threads: [],
        calendar: null,
      },
      false,
    );
    this.writeNavigation(!!query && this.searchEntryPending);
    this.searchEntryPending = !query;
    if (query) await this.load();
  }
  async open(id: string, recordNavigation = true) {
    await this.closeDraft(false);
    const ticket = ++this.ticket;
    this.patch({ loading: true, error: "" });
    const before = this.snapshot.threads.find((t) => t.id === id);
    const accountId = before?.accountId || this.accountOf(id);
    try {
      const thread = {
        ...(await this.call("THREAD", { threadId: id, accountId })),
        accountId,
      };
      if (ticket !== this.ticket) return;
      const selected = this.snapshot.threads.findIndex((t) => t.id === id);
      this.patch(
        {
          thread,
          selected: Math.max(0, selected),
          threads: this.snapshot.threads.map((t) => (t.id === id ? thread : t)),
          nav: false,
          modal: null,
          selection: new Set(),
          state: this.snapshot.state
            ? {
                ...this.snapshot.state,
                recent: {
                  ...this.snapshot.state.recent,
                  [accountId]: [
                    {
                      id: thread.id,
                      subject: thread.subject,
                      sender: thread.messages.at(-1)?.from.name || "",
                    },
                    ...(
                      this.snapshot.state.recent[accountId] || []
                    ).filter((r) => r.id !== thread.id),
                  ].slice(0, 15),
                },
              }
            : null,
        },
        recordNavigation,
      );
      if (
        !before ||
        before.labels.includes("UNREAD") ||
        [...before.labels].sort().join("\n") !==
          [...thread.labels].sort().join("\n")
      )
        this.clearReads();
    } finally {
      if (ticket === this.ticket) this.patch({ loading: false });
    }
  }
  modal(value: Modal | null) {
    this.patch({ modal: value, nav: false });
  }
  // Choosing one account shows only its mail (Ctrl 1–9, account menu).
  async switch(id: string) {
    if (id === this.account?.id && this.snapshot.scope === id) {
      this.modal(null);
      return;
    }
    await this.closeDraft(false);
    ++this.ticket;
    this.pool = [];
    this.cursors = {};
    this.patch({
      state: await this.call("SWITCH", { accountId: id }),
      scope: id,
      calendar: null,
      thread: null,
      modal: null,
      view: "Inbox",
      drafts: [],
      threads: [],
    });
    this.pendingActions = [];
    await this.readActions(false);
    await this.load();
  }
  async disconnect(accountId: string) {
    discardAccount(accountId);
    const active = this.account?.id === accountId;
    this.patch({ busy: true });
    try {
      if (active) {
        clearTimeout(this.saveTimer);
        await this.saveChain;
      }
      const state = await this.call("DISCONNECT", { accountId });
      await journal.removeAccount(accountId);
      this.patch({
        state,
        modal: null,
        recovery: this.snapshot.recovery.filter(
          (d) => d.accountId !== accountId,
        ),
        ...(active
          ? {
              thread: null,
              draft: null,
              calendar: null,
              threads: [],
              drafts: [],
              selection: new Set<string>(),
              selected: 0,
            }
          : {}),
      });
      if (active && this.account) await this.load();
      this.toast(
        "Account disconnected. File cleanup will finish in the background.",
      );
    } finally {
      this.patch({ busy: false });
    }
  }
  compose(
    value: Partial<MailDraft> = {},
    inline = false,
    recordNavigation = true,
  ) {
    if (this.snapshot.draft) {
      this.toast("Save and close the current draft first.");
      return;
    }
    if (!this.account) return;
    this.patch(
      {
        draft: {
          id: crypto.randomUUID(),
          // A new message in the combined inbox starts from the main
          // account; a reply comes from the account that received the mail.
          accountId:
            this.snapshot.scope === "all" && !value.threadId
              ? this.snapshot.state?.activeAccountId || this.account.id
              : this.account.id,
          to: "",
          cc: "",
          bcc: "",
          subject: "",
          body: this.snapshot.state?.settings.signature
            ? "\n\n" + this.snapshot.state.settings.signature
            : "",
          attachments: [],
          ...structuredClone(value),
        },
        inline,
        nav: false,
        modal: null,
        status: "Saving…",
      },
      recordNavigation,
    );
    this.edit({});
  }
  // Open a conversation that is not in the current list (dashboard rows).
  async openThread(t: MailThread) {
    this.restoreTarget = { id: t.id, accountId: t.accountId || this.account?.id || "" };
    try {
      await this.open(t.id);
    } finally {
      this.restoreTarget = null;
    }
  }
  // Move a new, unsent draft to another account (the From address).
  async setFrom(accountId: string) {
    const draft = this.snapshot.draft;
    if (!draft || draft.accountId === accountId || draft.threadId || draft.gmailDraftId) return;
    clearTimeout(this.saveTimer);
    await this.saveChain;
    await this.call("DELETE_DRAFT", { accountId: draft.accountId, draftId: draft.id }).catch(() => {});
    await journal.remove(draft).catch(() => {});
    this.edit({ accountId });
  }
  edit(value: Partial<MailDraft>) {
    const draft = { ...this.snapshot.draft!, ...value, updated: Date.now() };
    this.patch({ draft, status: "Saving…" });
    void journal
      .save(draft, this.snapshot.state?.ownerId)
      .catch(() =>
        this.toast(
          "Local recovery could not save. Keep this tab open until the server saves.",
        ),
      );
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.run(() => this.save()), 500);
  }
  async save() {
    clearTimeout(this.saveTimer);
    const draft = this.snapshot.draft;
    if (!draft) return;
    const snapshot = structuredClone(draft);
    const pending = this.saveChain.then(async () => {
      try {
        await journal.save(snapshot, this.snapshot.state?.ownerId);
        const result = await this.call("SAVE_DRAFT", {
          accountId: snapshot.accountId,
          draft: snapshot,
        });
        const current = this.snapshot.draft;
        if (current?.id === snapshot.id) {
          const same = current.updated === snapshot.updated;
          this.patch({
            draft: {
              ...current,
              ...(same ? result : { version: result.version }),
            },
            status: same ? "Saved" : "Saving…",
          });
          if (same) await journal.remove(snapshot);
        }
      } catch (e) {
        this.patch({ status: "Not saved — local recovery kept" });
        throw e;
      }
    });
    this.saveChain = pending.catch(() => {});
    await pending;
  }
  async closeDraft(recordNavigation = true) {
    if (!this.snapshot.draft) return;
    this.lastDraftId = this.snapshot.draft.id;
    await this.save();
    this.patch(
      { draft: null, inline: false, state: await this.call("BOOT") },
      recordNavigation,
    );
  }
  async back() {
    if (this.snapshot.modal) {
      this.modal(null);
      return;
    }
    if (this.snapshot.nav) {
      this.patch({ nav: false });
      return;
    }
    if (this.snapshot.calendar) {
      const c = this.snapshot.calendar;
      if (c.edit)
        this.modal({
          type: "calendar-discard",
          run: async () => {
            this.patch({ calendar: { ...c, edit: undefined } });
          },
        });
      else
        this.patch({ calendar: c.booking ? { ...c, booking: false } : null });
      return;
    }
    if (this.snapshot.selection.size) {
      this.patch({ selection: new Set() });
      return;
    }
    const inline = this.snapshot.inline;
    await this.closeDraft();
    if (inline) return;
    this.patch({ thread: null });
    if (this.snapshot.view === "Search") await this.view(DEFAULT_VIEW);
  }
  async reply(mode = "reply", popout = false) {
    let thread = this.snapshot.thread;
    if (!thread && this.snapshot.threads[this.snapshot.selected]) {
      await this.open(this.snapshot.threads[this.snapshot.selected].id);
      thread = this.snapshot.thread;
    }
    if (!thread) return;
    const m = thread.messages.at(-1)!,
      self = this.account!.email.toLowerCase(),
      from = address(m.replyTo || m.from.email);
    let to = from.email.toLowerCase() === self ? m.to : from.email,
      cc = "";
    if (mode === "all") {
      const all = [
        ...new Map(
          [...recipients(to), ...recipients(m.to), ...recipients(m.cc)]
            .filter((a) => a.email.toLowerCase() !== self)
            .map((a) => [a.email.toLowerCase(), a.email]),
        ).values(),
      ];
      to = all.shift() || "";
      cc = all.join(", ");
    }
    const forward = mode === "forward";
    this.compose(
      {
        to: forward ? "" : to,
        cc,
        subject: forward
          ? `Fwd: ${thread.subject}`
          : /^re:/i.test(thread.subject)
            ? thread.subject
            : `Re: ${thread.subject}`,
        body: forward
          ? `---------- Forwarded message ----------\nFrom: ${m.from.email}\nSubject: ${m.subject}\n\n${m.text}`
          : "",
        threadId: forward ? undefined : thread.id,
        inReplyTo: forward ? undefined : m.messageId,
        references: forward
          ? undefined
          : [m.references, m.messageId].filter(Boolean).join(" "),
        forward,
        sourceMessageId: m.id,
        attachments: forward ? m.attachments.filter((f) => !f.inline) : [],
      },
      !forward && !popout,
    );
  }
  async send(when?: number, done = false, instant = false) {
    const draft = this.snapshot.draft;
    if (!draft || this.snapshot.busy) return;
    this.patch({ busy: true });
    try {
      await this.save();
      const r = await this.call("QUEUE_SEND", {
        accountId: draft.accountId,
        draft: this.snapshot.draft,
        when,
        instant,
      });
      await journal.remove(draft);
      this.patch({
        state: r.state,
        draft: null,
        thread: null,
        inline: false,
        modal: null,
      });
      if (done && draft.threadId)
        await this.call("MODIFY", {
          accountId: draft.accountId,
          threadId: draft.threadId,
          add: [],
          remove: ["INBOX"],
        });
      await this.load(false, true);
      this.toast(
        when ? "Message scheduled." : "Message queued.",
        instant
          ? undefined
          : async () => {
              this.patch({
                state: await this.call("CANCEL_JOB", {
                  accountId: draft.accountId,
                  jobId: r.job.id,
                }),
              });
              await this.view("Drafts");
            },
      );
    } finally {
      this.patch({ busy: false });
    }
  }
  async discard() {
    const draft = this.snapshot.draft;
    if (!draft) return;
    clearTimeout(this.saveTimer);
    await this.saveChain;
    await this.call("DELETE_DRAFT", {
      accountId: draft.accountId,
      draftId: draft.id,
    });
    await journal.remove(draft);
    this.patch({ draft: null, inline: false, modal: null });
    await this.load();
  }
  ids() {
    return this.snapshot.selection.size
      ? [...this.snapshot.selection]
      : this.snapshot.thread
        ? [this.snapshot.thread.id]
        : this.snapshot.threads[this.snapshot.selected]
          ? [this.snapshot.threads[this.snapshot.selected].id]
          : [];
  }
  async mutate(action: string, id?: string) {
    const ids = id ? [id] : this.ids();
    if (!ids.length) return;
    const before = this.snapshot,
      accountId = this.account!.id,
      poolBefore = this.pool,
      owners = new Map(ids.map((x) => [x, this.accountOf(x)])),
      scopeKey = this.snapshot.scope === "all" ? "all" : accountId;
    const query =
      before.view === "Search"
        ? before.query
        : before.state?.splits.find((x) => x.id === before.view)?.query || "";
    const inbox =
      ["Important", "Other", "Calendar", "Inbox", "Needs action"].includes(before.view) ||
      /\bin:inbox\b/.test(query);
    const removeRow =
      (action === "done" && inbox) ||
      (action === "trash" && before.view !== "Trash") ||
      (action === "spam" && before.view !== "Spam") ||
      (action === "inbox" && ["Done", "Trash", "Spam"].includes(before.view)) ||
      (action === "mute" && inbox) ||
      (action === "unmute" && before.view === "Muted");
    const plans = ids.map((threadId) => {
      const thread =
        before.thread?.id === threadId
          ? before.thread
          : before.threads.find((t) => t.id === threadId);
      let add: string[] = [],
        remove: string[] = [];
      if (["done", "mute"].includes(action)) remove = ["INBOX"];
      if (action === "inbox") {
        add = ["INBOX"];
        remove = ["TRASH", "SPAM"];
      }
      if (action === "trash") {
        add = ["TRASH"];
        remove = ["INBOX", "SPAM"];
      }
      if (action === "spam") {
        add = ["SPAM"];
        remove = ["INBOX", "TRASH"];
      }
      const toggle = {
        star: "STARRED",
        unread: "UNREAD",
        important: "IMPORTANT",
      }[action as "star" | "unread" | "important"];
      if (toggle) {
        if (thread?.labels.includes(toggle)) remove = [toggle];
        else add = [toggle];
      }
      if (action === "remove-labels")
        remove =
          thread?.labels.filter((l) =>
            before.labels.some((x) => x.id === l && x.type === "user"),
          ) || [];
      return { id: threadId, add, remove };
    });
    const updated = (thread: MailThread) => {
      const plan = plans.find((p) => p.id === thread.id);
      return plan
        ? {
            ...thread,
            labels: [
              ...new Set([
                ...thread.labels.filter((l) => !plan.remove.includes(l)),
                ...plan.add,
              ]),
            ],
          }
        : thread;
    };
    const remaining = before.threads
      .filter((t) => !removeRow || !ids.includes(t.id))
      .map(updated);
    this.syncPool(ids, removeRow, updated);
    this.patch({
      threads: remaining,
      estimate: Math.max(
        0,
        before.estimate - (before.threads.length - remaining.length),
      ),
      selected: Math.max(0, Math.min(before.selected, remaining.length - 1)),
      selection: new Set(),
      modal: null,
      thread: before.thread ? updated(before.thread) : null,
    });
    const changes: { id: string; add: string[]; remove: string[] }[] = [];
    const sameView = () =>
      (this.snapshot.scope === "all" ? "all" : this.account?.id) === scopeKey &&
      this.snapshot.view === before.view &&
      this.snapshot.query === before.query;
    // Each account gets its own Gmail changes.
    const groups = new Map<string, typeof plans>();
    for (const plan of plans)
      groups.set(owners.get(plan.id) || accountId, [...(groups.get(owners.get(plan.id) || accountId) || []), plan]);
    let queued = false;
    try {
      if (!["mute", "unmute"].includes(action)) {
        for (const [owner, group] of groups)
          queued = (await this.queueLabels(group, owner, before)) || queued;
        for (const plan of plans) {
          const labels =
            (before.thread?.id === plan.id
              ? before.thread
              : before.threads.find((t) => t.id === plan.id)
            )?.labels || [];
          changes.push({
            id: plan.id,
            add: plan.add.filter((l) => !labels.includes(l)),
            remove: plan.remove.filter((l) => labels.includes(l)),
          });
        }
      } else
        for (const plan of plans) {
          const result = ["mute", "unmute"].includes(action)
            ? await this.call("MUTE", {
                accountId: owners.get(plan.id) || accountId,
                threadId: plan.id,
                muted: action === "mute",
              })
            : await this.call("MODIFY", {
                accountId: owners.get(plan.id) || accountId,
                threadId: plan.id,
                add: plan.add,
                remove: plan.remove,
              });
          changes.push({
            id: plan.id,
            add: plan.add.filter((l) => !result.before?.includes(l)),
            remove: plan.remove.filter((l) => result.before?.includes(l)),
          });
        }
    } catch (error) {
      this.pool = poolBefore;
      if (sameView()) {
        this.patch({
          threads: [
            ...this.snapshot.threads.filter((t) => !ids.includes(t.id)),
            ...before.threads.filter((t) => ids.includes(t.id)),
          ].sort((a, b) => b.date - a.date),
          estimate:
            this.snapshot.estimate +
            before.threads.filter(
              (t) =>
                ids.includes(t.id) &&
                !this.snapshot.threads.some((x) => x.id === t.id),
            ).length,
          thread: before.thread,
          selected: before.selected,
          selection: before.selection,
        });
        if (changes.length) await this.load(false, true);
      }
      throw error;
    }
    if (!sameView()) return;
    if (["done", "inbox", "trash", "spam", "mute", "unmute"].includes(action)) {
      const next = remaining[Math.min(before.selected, remaining.length - 1)];
      if (before.thread && before.state?.settings.autoAdvance && next)
        await this.open(next.id);
      else this.patch({ thread: null });
      if (
        !queued &&
        (!removeRow || (remaining.length < 10 && !!before.nextPage))
      )
        await this.load(false, true);
    }
    this.toast(
      queued ? "Mail actions queued" : "Conversation updated",
      async () => {
        if (!["mute", "unmute"].includes(action)) {
          const back = new Map<string, { id: string; add: string[]; remove: string[] }[]>();
          for (const p of changes) {
            const owner = owners.get(p.id) || accountId;
            back.set(owner, [...(back.get(owner) || []), { id: p.id, add: p.remove, remove: p.add }]);
          }
          for (const [owner, group] of back) await this.queueLabels(group, owner);
          if (sameView()) {
            const affected = new Set(changes.map((p) => p.id));
            const rows = before.threads.filter((t) => affected.has(t.id));
            this.pool = [...this.pool.filter((t) => !affected.has(t.id)), ...poolBefore.filter((t) => affected.has(t.id))].sort((a, b) => b.date - a.date);
            this.restoreRows(rows);
          }
          return;
        }
        for (const change of changes) {
          if (["mute", "unmute"].includes(action))
            await this.call("MUTE", {
              accountId: owners.get(change.id) || accountId,
              threadId: change.id,
              muted: action === "unmute",
            });
          await this.call("MODIFY", {
            accountId: owners.get(change.id) || accountId,
            threadId: change.id,
            add: change.remove,
            remove: change.add,
          });
        }
        if (sameView()) await this.load(false, true);
      },
    );
  }
  select(id: string) {
    const selection = new Set(this.snapshot.selection);
    selection.has(id) ? selection.delete(id) : selection.add(id);
    this.patch({ selection });
  }
  async move(delta: number, range = false) {
    const next = Math.max(
      0,
      Math.min(
        this.snapshot.threads.length - 1,
        this.snapshot.selected + delta,
      ),
    );
    if (range) {
      const selection = new Set(this.snapshot.selection);
      for (const i of [this.snapshot.selected, next])
        if (this.snapshot.threads[i])
          selection.add(this.snapshot.threads[i].id);
      this.patch({ selection });
    }
    this.patch({ selected: next });
    if (this.snapshot.thread && this.snapshot.threads[next])
      await this.open(this.snapshot.threads[next].id);
  }
  async label(id: string, move = false) {
    const before = this.snapshot,
      accountId = this.account!.id;
    // Each account has its own Gmail label IDs. The label list belongs to the
    // active account, so a user label only applies to that account's mail.
    const listed = before.labels.find((l) => l.id === id),
      labelOwner = before.state?.activeAccountId || accountId,
      portable = !listed || listed.type === "system",
      picked = this.ids(),
      ids = portable ? picked : picked.filter((x) => this.accountOf(x) === labelOwner);
    if (ids.length < picked.length)
      this.toast(`Labels apply per account. Skipped ${picked.length - ids.length} conversation${picked.length - ids.length === 1 ? "" : "s"} from other accounts.`);
    if (!ids.length) return;
    const byAccount = new Map<string, string[]>();
    for (const x of ids) {
      const owner = this.accountOf(x) || accountId;
      byAccount.set(owner, [...(byAccount.get(owner) || []), x]);
    }
    // Add or remove depends on a conversation the label applies to, never a skipped one.
    const focus = before.thread || before.threads[before.selected],
      t = focus && ids.includes(focus.id)
        ? focus
        : [before.thread, ...before.threads].find((x) => x && ids.includes(x.id)),
      remove = !move && t?.labels.includes(id);
    const add = remove ? [] : [id],
      minus = [...(remove ? [id] : []), ...(move ? ["INBOX"] : [])];
    const label = before.labels.find((l) => l.id === id),
      inbox = ["Inbox", "Important", "Other", "Calendar", "Needs action"].includes(before.view);
    const removeRow = !!(
      (move && inbox) ||
      (remove && before.view === `label:${label?.name}`)
    );
    const update = (thread: MailThread) =>
      ids.includes(thread.id)
        ? {
            ...thread,
            labels: [
              ...new Set([
                ...thread.labels.filter((l) => !minus.includes(l)),
                ...add,
              ]),
            ],
          }
        : thread;
    const threads = before.threads
      .filter((t) => !removeRow || !ids.includes(t.id))
      .map(update);
    this.patch({
      modal: null,
      threads,
      estimate: Math.max(
        0,
        before.estimate - (before.threads.length - threads.length),
      ),
      thread: removeRow ? null : before.thread ? update(before.thread) : null,
      selection: new Set(),
      selected: Math.max(0, Math.min(before.selected, threads.length - 1)),
    });
    try {
      for (const [owner, list] of byAccount)
        await this.queueLabels(
          list.map((id) => ({ id, add, remove: minus })),
          owner,
          before,
        );
    } catch (error) {
      if (this.snapshot.view === before.view)
        this.patch({
          threads: [
            ...this.snapshot.threads.filter((t) => !ids.includes(t.id)),
            ...before.threads.filter((t) => ids.includes(t.id)),
          ].sort((a, b) => b.date - a.date),
          estimate:
            this.snapshot.estimate +
            before.threads.filter(
              (t) =>
                ids.includes(t.id) &&
                !this.snapshot.threads.some((x) => x.id === t.id),
            ).length,
          thread: before.thread,
          selected: before.selected,
          selection: before.selection,
        });
      throw error;
    }
    if (
      this.account?.id === accountId &&
      !this.pendingActions.length &&
      before.nextPage &&
      threads.length < 10
    )
      await this.load(false, true);
  }
  async time(when: number) {
    const m = this.snapshot.modal;
    if (m?.mode === "send") return this.send(when);
    const condition =
      m?.condition || this.snapshot.draft?.remindCondition || "no_reply";
    if (m?.mode === "followup" && this.snapshot.draft) {
      this.edit({ remindAt: when, remindCondition: condition });
      this.modal(null);
      return;
    }
    for (const threadId of m?.ids || this.ids())
      this.patch({
        state: await this.call("SNOOZE", { accountId: this.accountOf(threadId), threadId, when, condition }),
      });
    this.patch({
      modal: null,
      ...(!this.snapshot.draft ? { thread: null } : {}),
    });
    if (!this.snapshot.draft) await this.load(false, true);
  }
  async files(files: FileList | File[]) {
    if (!this.snapshot.draft) return;
    this.patch({ busy: true });
    try {
      const attachments = [...this.snapshot.draft.attachments];
      for (const file of Array.from(files)) {
        if (
          attachments.reduce((s, f) => s + f.size, 0) + file.size >
          18 * 1024 * 1024
        )
          throw new Error("Attachments must total less than 18 MB.");
        attachments.push({
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          data: bytes64(new Uint8Array(await file.arrayBuffer())),
        });
      }
      this.edit({ attachments });
      await this.save();
    } finally {
      this.patch({ busy: false });
    }
  }
  async download(
    messageId: string,
    file: {
      id?: string;
      storageId?: string;
      filename: string;
      mimeType: string;
      data?: string;
    },
  ) {
    const r = file.data
        ? { data: file.data }
        : await this.call("ATTACHMENT", {
            messageId,
            attachmentId: file.id,
            storageId: file.storageId,
          }),
      bytes = Uint8Array.from(
        atob(r.data.replace(/-/g, "+").replace(/_/g, "/")),
        (c) => c.charCodeAt(0),
      );
    const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType })),
      a = document.createElement("a");
    a.href = url;
    a.download = file.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async undo() {
    const action = this.undoAction;
    this.undoAction = undefined;
    if (action) await action();
  }
  async openCalendar(
    date = this.snapshot.calendar?.date || dayKey(new Date()),
    mode = this.snapshot.calendar?.mode || "day",
    recordNavigation = true,
  ) {
    if (this.snapshot.calendar?.edit) {
      this.toast("Save or cancel this event first.");
      return;
    }
    const previous = this.snapshot.calendar;
    this.patch(
      {
        calendar: {
          date,
          mode,
          events: previous?.events || [],
          loading: true,
          connected:
            !!this.account?.demo ||
            !!this.account?.calendarConnected ||
            !!previous?.connected,
          error: "",
        },
        nav: false,
      },
      recordNavigation,
    );
    await this.loadCalendar();
  }
  async loadCalendar() {
    const c = this.snapshot.calendar;
    if (!c) return;
    const ticket = ++this.calendarTicket,
      accountId = this.account?.id;
    this.patch({ calendar: { ...c, loading: true, error: "" } });
    try {
      const { start, end } = calendarRange(c.date, c.mode),
        r = await this.call("CALENDAR_LIST", {
          start: start.toISOString(),
          end: end.toISOString(),
        });
      if (
        ticket === this.calendarTicket &&
        this.snapshot.calendar &&
        accountId === this.account?.id
      )
        this.patch({
          calendar: {
            ...this.snapshot.calendar,
            events: r.events,
            connected: r.connected,
            loading: false,
          },
        });
    } catch (e) {
      if (ticket === this.calendarTicket && this.snapshot.calendar)
        this.patch({
          calendar: {
            ...this.snapshot.calendar,
            loading: false,
            error: e instanceof Error ? e.message : "Could not load calendar.",
          },
        });
    }
  }
  async calendarMove(delta: number) {
    const c = this.snapshot.calendar;
    if (!c) return;
    const d = new Date(`${c.date}T12:00`);
    d.setDate(d.getDate() + delta * (c.mode === "week" ? 7 : 1));
    await this.openCalendar(dayKey(d), c.mode);
  }
  calendarCompose(start?: string) {
    const c = this.snapshot.calendar;
    if (!c) return;
    if (c.edit) {
      this.toast("Save or cancel this event first.");
      return;
    }
    const date = start ? new Date(start) : new Date(`${c.date}T00:00`);
    if (!start) date.setHours(new Date().getHours() + 1);
    if (!Number.isFinite(+date)) date.setTime(Date.now());
    const end = new Date(+date + 3600000),
      local = (d: Date) =>
        `${dayKey(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    this.patch({
      calendar: {
        ...c,
        edit: {
          id: crypto.randomUUID().replaceAll("-", ""),
          start: local(date),
          end: local(end),
        },
      },
    });
  }
  calendarEdit(event: import("../../core/calendar").CalendarEvent) {
    const c = this.snapshot.calendar;
    if (!c || c.edit) return;
    const local = (stamp: string) => {
      const date = new Date(stamp);
      return new Date(+date - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
    };
    this.patch({
      modal: null,
      calendar: {
        ...c,
        booking: false,
        edit: {
          id: event.id,
          event,
          start: event.start.date
            ? `${event.start.date}T00:00`
            : local(event.start.dateTime!),
          end: event.end.date
            ? `${event.end.date}T00:00`
            : local(event.end.dateTime!),
        },
      },
    });
  }
  closeCalendar() {
    if (this.snapshot.calendar?.edit) {
      this.modal({
        type: "calendar-discard",
        run: async () => {
          this.patch({ calendar: null });
        },
      });
      return;
    }
    this.patch({ calendar: null });
  }
  async settings(settings: Record<string, unknown>) {
    this.patch({ state: await this.call("SETTINGS", { settings }) });
  }
  async recover(draft: MailDraft) {
    if (this.snapshot.draft) await this.closeDraft();
    this.compose(draft, !!draft.threadId);
    this.patch({
      recovery: this.snapshot.recovery.filter((d) => d.id !== draft.id),
    });
  }
  async popOut() {
    const draft = this.snapshot.draft;
    if (!draft) return;
    if (new URLSearchParams(location.search).has("draft")) {
      await this.save();
      this.draftChannel?.postMessage({
        type: "pop-in",
        id: draft.id,
        accountId: draft.accountId,
      });
      window.close();
      return;
    }
    const popup = window.open("about:blank", "_blank", "width=1080,height=800");
    if (!popup) throw new Error("Allow a new window to open this draft.");
    popup.opener = null;
    try {
      await this.save();
      const target = new URL(location.href);
      target.searchParams.set("draft", draft.id);
      popup.location.replace(target.href);
      await this.closeDraft();
    } catch (e) {
      popup.close();
      throw e;
    }
  }
  async toggleDraft() {
    if (this.snapshot.draft) {
      await this.closeDraft();
      return;
    }
    const state = await this.call("BOOT");
    this.patch({ state });
    const draft =
      state.drafts.find((d: MailDraft) => d.id === this.lastDraftId) ||
      state.drafts
        .filter((d: MailDraft) => d.accountId === this.account?.id)
        .at(-1);
    if (draft) this.compose(draft, !!this.snapshot.thread);
    else await this.view("Drafts");
  }
  async changeSender(id: string) {
    const draft = this.snapshot.draft;
    if (!draft) return;
    if (id === draft.accountId) {
      this.modal(null);
      return;
    }
    await this.save();
    const attachments = [];
    for (const file of draft.attachments) {
      const result = file.data
        ? { data: file.data }
        : await this.call("ATTACHMENT", {
            accountId: draft.accountId,
            messageId: draft.sourceMessageId,
            attachmentId: file.id,
            storageId: file.storageId,
          });
      attachments.push({
        filename: file.filename,
        mimeType: file.mimeType,
        size: file.size,
        data: result.data,
      });
    }
    await this.closeDraft();
    this.patch({
      state: await this.call("SWITCH", { accountId: id }),
      thread: null,
      modal: null,
    });
    this.compose({
      ...draft,
      id: crypto.randomUUID(),
      accountId: id,
      attachments,
      threadId: undefined,
      sourceMessageId: undefined,
      gmailDraftId: undefined,
      version: undefined,
    });
    await this.save();
    this.toast(
      "Draft copied to the selected sender. The original draft was kept.",
    );
  }
}
