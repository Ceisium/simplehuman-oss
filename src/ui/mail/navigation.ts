import type { Snapshot } from "./controller";
export type MailRoute = {
  account: string;
  view: string;
  query: string;
  thread: string;
  draft: string;
  calendar: "" | "day" | "week";
  date: string;
};
export function readMailRoute(url: URL): MailRoute {
  const p = url.searchParams;
  const value = (key: string, max = 256) => (p.get(key) || "").slice(0, max);
  const date = value("date", 10);
  return {
    account: value("account"),
    view: value("view") || "Inbox",
    query: value("q", 2000),
    thread: value("thread"),
    draft: value("draft"),
    calendar:
      p.get("calendar") === "week" ? "week" : p.has("calendar") ? "day" : "",
    date:
      /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(+new Date(date + "T12:00"))
        ? date
        : "",
  };
}
export function snapshotRoute(s: Snapshot): MailRoute {
  return {
    account: s.scope === "all" ? "" : s.state?.activeAccountId || "",
    view: s.view,
    query: s.view === "Search" ? s.query : "",
    thread: s.thread
      ? s.scope === "all" && s.thread.accountId && (s.state?.accounts.length || 0) > 1
        ? `${s.thread.accountId}~${s.thread.id}`
        : s.thread.id
      : "",
    draft: s.draft?.id || "",
    calendar: s.calendar?.mode || "",
    date: s.calendar?.date || "",
  };
}
export function mailRouteUrl(url: URL, route: MailRoute) {
  const next = new URL(url);
  for (const key of [
    "account",
    "view",
    "q",
    "thread",
    "draft",
    "calendar",
    "date",
  ])
    next.searchParams.delete(key);
  const values = {
    account: route.account,
    view: route.view === "Inbox" ? "" : route.view,
    q: route.query,
    thread: route.thread,
    draft: route.draft,
    calendar: route.calendar,
    date: route.calendar ? route.date : "",
  };
  for (const [key, value] of Object.entries(values))
    if (value) next.searchParams.set(key, value);
  return next.pathname + next.search + next.hash;
}
