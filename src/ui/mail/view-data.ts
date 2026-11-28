// Numbers for the views: charges, periods, months and subscriptions,
// computed from conversations and their insights. Pure functions.
import type { Insight, MailThread } from "./types";

export type Row = { t: MailThread; i: Insight };
export type Charge = { at: number; amount: number; currency: string; merchant: string; row: Row };
const DAY = 86400000;

export const PERIODS = [
  ["30d", "Last 30 days"],
  ["month", "This month"],
  ["90d", "Last 3 months"],
  ["365d", "Last 12 months"],
] as const;
export type Period = (typeof PERIODS)[number][0];

export function periodRange(period: Period, now = Date.now()) {
  if (period === "month") {
    const start = new Date(now); start.setDate(1); start.setHours(0, 0, 0, 0);
    const prev = new Date(start); prev.setMonth(prev.getMonth() - 1);
    // Compare with the same number of days last month.
    return { start: start.getTime(), end: now, prevStart: prev.getTime(), prevEnd: prev.getTime() + (now - start.getTime()) };
  }
  const days = { "30d": 30, "90d": 90, "365d": 365 }[period];
  return { start: now - days * DAY, end: now, prevStart: now - 2 * days * DAY, prevEnd: now - days * DAY };
}

export const merchantKey = (name: string) =>
  name.toLowerCase().replace(/\b(billing|receipts?|payments?|team|inc|llc|ltd|support|orders?)\b/g, "").replace(/[^a-z0-9]/g, "");
const sender = (t: MailThread) => t.messages.at(-1)?.from.name || t.messages.at(-1)?.from.email || "";
export const merchantOf = (r: Row) =>
  String(r.i.facts?.merchant || sender(r.t)).replace(/\s+(billing|receipts?|payments?)$/i, "");

// Money that left the account: receipts and charges, never bills or statements.
export function charges(rows: Row[]): Charge[] {
  return rows
    .filter((r) => ["finance", "subscription"].includes(r.i.category) && r.i.facts?.amount && r.i.facts.kind === "charge" && !r.i.needsAction)
    .map((r) => ({ at: r.t.messages.at(-1)?.date || r.t.date, amount: Number(r.i.facts.amount), currency: r.i.facts.currency || "USD", merchant: merchantOf(r), row: r }))
    .filter((c) => Number.isFinite(c.amount) && c.amount > 0)
    .sort((a, b) => b.at - a.at);
}
export function mainCurrency(list: Charge[]) {
  const n: Record<string, number> = {};
  for (const c of list) n[c.currency] = (n[c.currency] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || "USD";
}
export const sum = (list: Charge[]) => list.reduce((n, c) => n + c.amount, 0);
export const within = (list: Charge[], start: number, end: number) => list.filter((c) => c.at >= start && c.at <= end);

// Totals for the last `count` calendar months, oldest first.
export function monthly(list: Charge[], count = 6, now = Date.now()) {
  const out: { key: string; label: string; total: number; n: number }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now); d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() - i);
    const end = new Date(d); end.setMonth(end.getMonth() + 1);
    const inMonth = list.filter((c) => c.at >= d.getTime() && c.at < end.getTime());
    out.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleDateString("en-US", { month: "short" }), total: sum(inMonth), n: inMonth.length });
  }
  return out;
}
export function change(now: number, before: number) {
  if (!before) return now ? null : 0;
  return (now - before) / before;
}

export type Subscription = {
  key: string;
  name: string;
  plan: string;
  amount: number;
  currency: string;
  period: "monthly" | "yearly" | "weekly" | "unknown";
  monthly: number;
  lastCharge: number | null;
  next: number | null;
  status: "active" | "trial" | "cancelled" | "failed" | "ending";
  priceChange: string;
  charges: Charge[];
  latest: Row;
  accountId?: string;
};

// Group subscription mail by merchant and work out what is active.
export function subscriptions(rows: Row[], now = Date.now()): Subscription[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (r.i.category !== "subscription") continue;
    const k = merchantKey(merchantOf(r));
    if (!k) continue;
    groups.set(k, [...(groups.get(k) || []), r]);
  }
  // Repeated receipts from one shop at a steady interval are a subscription too.
  const shop = new Map<string, Charge[]>();
  for (const c of charges(rows)) if (c.row.i.category === "finance") shop.set(merchantKey(c.merchant), [...(shop.get(merchantKey(c.merchant)) || []), c]);
  for (const [k, list] of shop) {
    if (groups.has(k) || list.length < 3) continue;
    const gaps = list.slice(1).map((c, i) => list[i].at - c.at);
    const steady = gaps.every((g) => g > 26 * DAY && g < 35 * DAY) && list.every((c) => Math.abs(c.amount - list[0].amount) < 0.01);
    if (steady) groups.set(k, list.map((c) => c.row));
  }
  const out: Subscription[] = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort((a, b) => (b.t.messages.at(-1)?.date || b.t.date) - (a.t.messages.at(-1)?.date || a.t.date));
    const paid = charges(sorted);
    const latest = sorted[0], f = latest.i.facts || {};
    const lastCharge = paid[0]?.at ?? null;
    const gaps = paid.slice(1).map((c, i) => paid[i].at - c.at);
    const median = gaps.length ? gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 0;
    const said = sorted.map((r) => r.i.facts?.period).find(Boolean);
    const period = said || (median > 300 * DAY ? "yearly" : median > 25 * DAY ? "monthly" : median > 5 * DAY ? "weekly" : "unknown");
    const amount = paid[0]?.amount ?? Number(f.amount || 0);
    const step = period === "yearly" ? 365 * DAY : period === "weekly" ? 7 * DAY : 30.44 * DAY;
    const renews = sorted.map((r) => r.i.facts?.renewsOn).find((x) => x && x > now) || null;
    const next = renews || (lastCharge && period !== "unknown" ? lastCharge + step : null);
    const cancelled = sorted.some((r) => r.i.facts?.status === "cancelled" && (r.t.messages.at(-1)?.date || 0) >= (lastCharge || 0));
    const failed = latest.i.facts?.status === "failed";
    const trial = sorted.some((r) => r.i.facts?.trialEndsOn && r.i.facts.trialEndsOn > now);
    const stale = lastCharge && period !== "unknown" ? now - lastCharge > step * 1.6 : false;
    // A subscription has a price, a charge or a renewal date. Forum posts or
    // notices that only mention the word are not subscriptions.
    if (!amount && !paid.length && !renews && !sorted.some((r) => r.i.facts?.trialEndsOn || r.i.facts?.status === "cancelled")) continue;
    const priceChange = sorted.map((r) => r.i.facts?.priceChange).find(Boolean)
      || (paid.length > 1 && Math.abs(paid[0].amount - paid[1].amount) > 0.009 ? `$${paid[1].amount.toFixed(2)} → $${paid[0].amount.toFixed(2)}` : "");
    out.push({
      key,
      name: merchantOf(latest),
      plan: "",
      amount,
      currency: paid[0]?.currency || f.currency || "USD",
      period: period as Subscription["period"],
      monthly: period === "yearly" ? amount / 12 : period === "weekly" ? (amount * 52) / 12 : amount,
      lastCharge,
      next: cancelled || stale ? null : next,
      status: cancelled ? "cancelled" : failed ? "failed" : trial ? "trial" : stale ? "ending" : "active",
      priceChange,
      charges: paid,
      latest,
      accountId: latest.t.accountId,
    });
  }
  const rank = { failed: 0, trial: 1, active: 2, ending: 3, cancelled: 4 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || (a.next || 9e15) - (b.next || 9e15));
}

// Counts or sums for the last `count` weeks (Monday to Sunday), oldest first.
export function weekly(list: { at: number; amount?: number }[], count = 12, now = Date.now()) {
  const monday = new Date(now); monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const out: { key: string; label: string; total: number; n: number }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const start = monday.getTime() - i * 7 * DAY, end = start + 7 * DAY;
    const inWeek = list.filter((c) => c.at >= start && c.at < end);
    out.push({ key: String(start), label: new Date(start).toLocaleDateString("en-US", { month: "short", day: "numeric" }), total: inWeek.reduce((n, c) => n + (c.amount ?? 1), 0), n: inWeek.length });
  }
  return out;
}
