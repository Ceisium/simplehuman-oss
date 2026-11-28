import { MailService } from "../../core/service.js";
import { browserStorage } from "../../core/browser-storage.js";
import { createDatabase } from "../../core/demo.js";
import { DEMO_VERSION } from "../../core/demo-fixtures.js";
import { demoCalendar } from "./demo-calendar";
import { journal } from "./draft-journal";

export const installed = false;

// The demo database lives in the browser. A newer demo set replaces it.
function demoStorage() {
  const store = browserStorage();
  return {
    async get() {
      const value: any = await store.get();
      return value?.demoVersion === DEMO_VERSION ? value : null;
    },
    set: store.set,
  };
}
let devAI: Promise<boolean> | undefined;
async function devPost(method: string, args: Record<string, unknown> = {}) {
  const r = await fetch("/api/dev-ai", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-simplehuman-request": "1" },
    body: JSON.stringify({ method, args }),
  });
  const value = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(value.error || "The AI request failed.");
  return value;
}
function devAIReady() {
  devAI ??= devPost("STATUS").then((v) => !!v.ready, () => false);
  return devAI;
}
// /preview: rules from the in-browser service, AI from the local dev route.
async function previewAI(service: MailService, method: string, args: Record<string, unknown>) {
  const state: any = await service.call("BOOT");
  const account = state.accounts.find((a: any) => a.id === (args.accountId || state.activeAccountId));
  const aiOn = state.settings?.ai?.enabled && (await devAIReady());
  if (method === "INSIGHTS") {
    const items = (args.items as any[]) || [];
    const rules = await service.call("INSIGHTS", { items: items.map((i) => ({ accountId: i.accountId, threadId: i.thread.id })) });
    if (!aiOn) return rules;
    const refined = await devPost("INSIGHTS", {
      items: items.map((i) => {
        const id = `${i.accountId}:${i.thread.id}`, a = state.accounts.find((x: any) => x.id === i.accountId);
        return { id, thread: i.thread, me: a?.email, base: rules[id],
          classifiers: (state.classifiers || []).filter((c: any) => c.enabled !== false && c.description && (!c.accounts?.length || c.accounts.includes(i.accountId))) };
      }),
    }).catch(() => ({}));
    for (const [id, v] of Object.entries(refined as Record<string, any>))
      rules[id] = { ...v, labels: [...new Set([...(v.labels || []), ...(rules[id]?.labels || [])])] };
    return rules;
  }
  if (!aiOn) throw new Error("Turn on AI in Settings first.");
  if (method === "AI_LABEL_PREVIEW" || method === "AI_FACTS")
    return devPost(method, {
      ...args,
      items: ((args.items as any[]) || []).map((i) => ({ ...i, me: state.accounts.find((a: any) => a.id === i.accountId)?.email })),
    });
  return devPost(method, { ...args, me: account?.email, name: account?.name });
}
let demo: MailService | undefined;
let audit: Promise<MailService> | undefined;
const versions = new Map<string, number>();
const files = new Map<string, Record<string, unknown>>();
const cacheKey = (accountId: string, value: string) =>
  JSON.stringify([accountId, value]);

export async function rpc(method: string, args: Record<string, unknown> = {}) {
  const preview =
    (process.env.NODE_ENV !== "production" || import.meta.env.SIMPLEHUMAN_DEMO_BUILD) &&
    location.pathname === "/preview" &&
    new URLSearchParams(location.search).get("transport") !== "server";
  if (
    method.startsWith("CALENDAR_") &&
    (process.env.NODE_ENV !== "production" || import.meta.env.SIMPLEHUMAN_DEMO_BUILD) &&
    (preview || location.pathname === "/audit")
  )
    return demoCalendar(method, args);
  if (process.env.NODE_ENV !== "production" && location.pathname === "/audit") {
    audit ??= (async () => {
      const r = await fetch("/api/local-fixtures", { cache: "no-store" });
      if (!r.ok) throw new Error("The private mail capture is not available.");
      const data = await r.json(),
        db = createDatabase(),
        id = "private-local-replay";
      db.accounts = [
        {
          id,
          email: data.accountEmail,
          name: "Private local copy",
          demo: true,
        },
      ];
      db.activeAccountId = id;
      db.drafts = [];
      db.jobs = [];
      db.recent = {};
      db.splits = [
        { id: "Important", name: "Important", query: "in:anywhere" },
        { id: "Other", name: "Other", query: "in:inbox -is:important" },
      ];
      db.mail = { [id]: { threads: data.parsedThreads, labels: [] } };
      return new MailService({
        storage: {
          get: async () => structuredClone(db),
          set: async (next: any) => Object.assign(db, structuredClone(next)),
        },
        auth: {
          connect: async () => {
            throw new Error("This local copy cannot connect to Google.");
          },
        },
      });
    })().catch((e) => {
      audit = undefined;
      throw e;
    });
    if (["CONNECT", "SIGN_OUT", "AI"].includes(method))
      throw new Error("This local copy has no external actions.");
    const result = await (await audit).call(method, args);
    if (result?.accounts)
      result.platform = {
        mode: "web",
        backgroundMode: "persistent",
        oauthReady: false,
        aiEnabled: false,
        fixture: true,
      };
    return result;
  }
  if (method === "SIGN_OUT") {
    const { authClient } = await import("@/lib/auth-client");
    const result = await authClient.signOut();
    if (result.error) throw new Error("Sign out failed. Please try again.");
    location.assign("/");
    return new Promise(() => {});
  }
  if (method === "CONNECT") {
    location.assign("/api/gmail/connect");
    return new Promise(() => {});
  }
  if (preview) {
    demo ??= new MailService({
      storage: demoStorage(),
      auth: {
        connect: async () => {
          throw new Error("Use Sign in with Gmail to connect an account.");
        },
      },
    });
    if (method === "INSIGHTS" || method.startsWith("AI_"))
      return previewAI(demo, method, args);
    const result = await demo.call(method, args);
    // Any reply that is the workspace state needs the platform details.
    if (result && typeof result === "object" && Array.isArray(result.accounts) && result.settings) {
      result.platform = {
        mode: "web",
        backgroundMode: "persistent",
        oauthReady: false,
        aiEnabled: await devAIReady(),
      };
    }
    return result;
  }
  const originalDraft = args.draft as any;
  if (originalDraft && ["SAVE_DRAFT", "QUEUE_SEND"].includes(method)) {
    const versionKey = cacheKey(originalDraft.accountId, originalDraft.id);
    args = {
      ...args,
      draft: {
        ...originalDraft,
        ...(versions.has(versionKey)
          ? { version: versions.get(versionKey) }
          : {}),
        attachments: originalDraft.attachments.map((f: any) =>
          f.data && files.has(cacheKey(originalDraft.accountId, f.data))
            ? files.get(cacheKey(originalDraft.accountId, f.data))
            : f,
        ),
      },
    };
  }
  const response = await fetch("/api/rpc", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-Simplehuman-Request": "1",
    },
    body: JSON.stringify({ method, args }),
  });
  const result = await response.json();
  if (response.status === 401) {
    location.assign("/");
    throw new Error("Sign in to continue.");
  }
  if (!response.ok || !result.ok)
    throw Object.assign(
      new Error(
        result.retryAt && Number.isFinite(result.retryAt)
          ? `${result.provider === "calendar" ? "Calendar" : "Gmail"} is busy. Try again after ${new Date(result.retryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Your saved work is safe.`
          : result.error || "The request failed. Please try again.",
      ),
      {
        status: response.status,
        code: result.code,
        retryAt: result.retryAt,
        provider: result.provider,
      },
    );
  if (["SAVE_DRAFT", "SYNC_DRAFT"].includes(method) && result.data?.id) {
    versions.set(
      cacheKey(result.data.accountId, result.data.id),
      result.data.version,
    );
    originalDraft?.attachments.forEach((f: any, i: number) => {
      if (f.data && result.data.attachments?.[i])
        files.set(
          cacheKey(result.data.accountId, f.data),
          result.data.attachments[i],
        );
    });
  }
  if (method === "DRAFTS")
    for (const d of result.data.drafts)
      if (d.version) versions.set(cacheKey(d.accountId, d.id), d.version);
  if (method === "DISCONNECT") {
    await journal.removeAccount(String(args.accountId));
    for (const key of [...versions.keys()])
      if (JSON.parse(key)[0] === args.accountId) versions.delete(key);
    for (const key of [...files.keys()])
      if (JSON.parse(key)[0] === args.accountId) files.delete(key);
    const channel = new BroadcastChannel("simplehuman-privacy");
    channel.postMessage({ type: "disconnected", accountId: args.accountId });
    channel.close();
  }
  return result.data;
}
