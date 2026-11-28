// What each sidebar view loads from Gmail, and how the app filters it.
// Gmail views use a Gmail query. Insight views load recent mail and keep the
// conversations whose insight matches (Needs action, a category, a label).
import { analyzeThread, CATEGORY_NAME, ruleMatches } from "../../core/insights.js";
import { viewQuery as gmailViewQuery } from "../../core/mail.js";
import type { Insight, MailThread, WorkspaceState } from "./types";

export const DEFAULT_VIEW = "Inbox";
export const QUICK_FILTERS = [
  ["unread", "Unread", "is:unread"],
  ["people", "People", ""],
  ["attachments", "Attachments", "has:attachment"],
  ["starred", "Starred", "is:starred"],
] as const;

// Category views shown in the sidebar, in order.
export const CATEGORY_VIEWS = ["finance", "subscription", "travel", "package", "calendar", "security", "newsletter", "promotion", "social", "notification"];

export const isInsightView = (view: string) =>
  ["Needs action", "Important", "Other"].includes(view) || view.startsWith("cat:") || view.startsWith("lbl:");
// Tabs above the inbox. "Important" and "Other" use insights; other saved
// splits keep their Gmail query.
export const INBOX_TABS = ["Inbox", "Needs action", "Important", "Other"];
export const isInboxView = (view: string, splits: WorkspaceState["splits"]) =>
  INBOX_TABS.includes(view) || splits.some((x) => x.id === view);
export const isListView = (view: string) =>
  !["Drafts", "Scheduled", "Reminders", "Snippets", "Views"].includes(view) && !view.startsWith("v:");

// Opt-in views: each one is a full page about one part of life in mail.
export const VIEW_KINDS = ["subscriptions", "spending", "travel", "packages", "events", "security", "newsletters"] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];
// What each view loads from Gmail, how far back and how many pages.
export const VIEW_SOURCE: Record<ViewKind, { query: string; pages: number; categories: string[] }> = {
  subscriptions: { query: "newer_than:400d (subscription OR renew OR renewal OR receipt OR billing OR billed OR trial OR membership OR plan)", pages: 3, categories: ["subscription", "finance"] },
  spending: { query: "newer_than:400d (receipt OR invoice OR order OR payment OR paid OR statement OR bill OR charged OR refund)", pages: 3, categories: ["finance", "subscription"] },
  travel: { query: "newer_than:365d (flight OR itinerary OR booking OR reservation OR check-in OR hotel OR train OR boarding OR trip)", pages: 2, categories: ["travel"] },
  packages: { query: "newer_than:60d (shipped OR delivery OR delivered OR tracking OR parcel OR package OR order)", pages: 2, categories: ["package"] },
  events: { query: "newer_than:90d (invitation OR invite OR invited OR rsvp OR appointment OR reminder OR filename:ics)", pages: 1, categories: ["calendar"] },
  security: { query: "newer_than:180d (security OR sign-in OR password OR verification OR suspicious OR unusual)", pages: 1, categories: ["security"] },
  newsletters: { query: "newer_than:90d (unsubscribe OR newsletter OR digest OR weekly OR issue)", pages: 2, categories: ["newsletter"] },
};

// The Gmail query a view loads.
export function viewBaseQuery(view: string, splits: WorkspaceState["splits"], search: string) {
  if (view === "Search") return search;
  if (["Needs action", "Important", "Other"].includes(view)) return "in:inbox";
  if (view.startsWith("cat:") || view.startsWith("lbl:")) return "newer_than:90d -in:spam -in:trash -in:drafts";
  if (view === "Inbox") return "in:inbox";
  // Saved splits, then built-in folders (Sent, Done, Starred…) and Gmail labels.
  return splits.find((x) => x.id === view)?.query || gmailViewQuery(view);
}
export function viewQuery(view: string, splits: WorkspaceState["splits"], search: string, filters: string[]) {
  const extra = QUICK_FILTERS.filter(([id, , q]) => q && filters.includes(id)).map(([, , q]) => q);
  const base = viewBaseQuery(view, splits, search);
  return [base, ...extra].filter(Boolean).join(" ") || undefined;
}

export const VIEW_NAME: Record<string, string> = {
  subscriptions: "Subscriptions", spending: "Spending", travel: "Travel", packages: "Packages",
  events: "Events", security: "Security", newsletters: "Newsletters",
};
export function viewTitle(view: string, state: WorkspaceState | null) {
  if (view === "Inbox") return "Inbox";
  if (view.startsWith("v:")) return VIEW_NAME[view.slice(2)] || "View";
  if (view === "Views") return "Views";
  if (view.startsWith("cat:")) return CATEGORY_NAME[view.slice(4) as keyof typeof CATEGORY_NAME] || view.slice(4);
  if (view.startsWith("lbl:")) return state?.classifiers?.find((c) => c.id === view.slice(4))?.name || "Label";
  if (view.startsWith("label:")) return view.slice(6);
  if (view === "All") return "All mail";
  return view;
}

export const insightId = (t: MailThread) => `${t.accountId || ""}:${t.id}`;

export function rulesFor(threads: MailThread[], state: WorkspaceState, now = Date.now()) {
  const out: Record<string, Insight> = {};
  for (const t of threads) {
    const account = state.accounts.find((a) => a.id === t.accountId);
    const insight = analyzeThread(t, { me: account?.email || "", now }) as Insight;
    insight.labels = (state.classifiers || [])
      .filter((c) => c.enabled !== false && (!c.accounts?.length || c.accounts.includes(t.accountId || "")) && ruleMatches(c, t))
      .map((c) => c.id);
    out[insightId(t)] = withOverrides(insight, t, state);
  }
  return out;
}
// The owner's "Not an action" choices win over rules and AI.
export function withOverrides(insight: Insight, t: MailThread, state: WorkspaceState): Insight {
  const o = state.actionOverrides;
  if (!o || !insight.needsAction) return insight;
  const sender = (t.messages.at(-1)?.from.email || "").toLowerCase();
  const key = `${t.accountId}:${t.id}:${t.messages.at(-1)?.id || ""}`;
  if (!o.threads?.[key] && !o.senders?.[sender]) return insight;
  return { ...insight, needsAction: false, actionKind: null, reason: "", due: null, urgency: null };
}
export const overrideKey = (t: MailThread) => `${t.accountId}:${t.id}:${t.messages.at(-1)?.id || ""}`;

// Does a conversation belong in the view (and pass the People filter)?
export function keep(view: string, t: MailThread, insight: Insight | undefined, filters: string[]) {
  if (filters.includes("people") && insight && !["person", "work"].includes(insight.category)) return false;
  if (!isInsightView(view)) return true;
  if (!insight) return false;
  if (view === "Needs action") return insight.needsAction;
  if (view === "Important") return insight.important;
  if (view === "Other") return !insight.important;
  if (view.startsWith("cat:")) return insight.category === view.slice(4);
  if (view.startsWith("lbl:")) return insight.labels.includes(view.slice(4));
  return true;
}

const ORDER = { overdue: 0, today: 1, soon: 2, later: 3 } as const;
// Needs action: overdue first, then by due date, then newest.
export function sortForView(view: string, threads: MailThread[], insights: Record<string, Insight>) {
  if (view !== "Needs action") return threads;
  return [...threads].sort((a, b) => {
    const x = insights[insightId(a)], y = insights[insightId(b)];
    const ux = ORDER[(x?.urgency || "later") as keyof typeof ORDER] ?? 3, uy = ORDER[(y?.urgency || "later") as keyof typeof ORDER] ?? 3;
    if (ux !== uy) return ux - uy;
    if (x?.due && y?.due && x.due !== y.due) return x.due - y.due;
    if (!!x?.due !== !!y?.due) return x?.due ? -1 : 1;
    return b.date - a.date;
  });
}
export function attentionGroup(insight: Insight | undefined) {
  const u = insight?.urgency || "later";
  if (!insight?.due && u === "later") return "No date";
  return { overdue: "Overdue", today: "Today", soon: "This week", later: "Later" }[u];
}
