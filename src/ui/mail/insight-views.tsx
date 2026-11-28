// Views: one full page for one part of life in mail (subscriptions,
// spending, travel, packages, events, security, newsletters). Owners choose
// which views to keep. Every row opens the email it came from.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowsClockwise,
  CurrencyDollar,
  AirplaneTilt,
  Package,
  CalendarBlank,
  ShieldCheck,
  Newspaper,
  Copy,
  Sparkle,
  SidebarSimple,
  Check,
} from "@phosphor-icons/react";
import type { MailController, Snapshot } from "./controller";
import type { MailThread } from "./types";
import { formatMoney, relativeDay } from "../../core/insights.js";
import { insightId, VIEW_KINDS, VIEW_NAME, type ViewKind } from "./views";
import { AccountMark, DueChip } from "./redesign";
import {
  PERIODS,
  type Period,
  type Row,
  charges,
  change,
  mainCurrency,
  merchantOf,
  monthly,
  periodRange,
  subscriptions,
  sum,
  within,
  weekly,
} from "./view-data";

const DAY = 86400000;
export const VIEW_INFO: Record<ViewKind, { icon: typeof Newspaper; help: string }> = {
  subscriptions: { icon: ArrowsClockwise, help: "What you pay for every month, what renews next and what changed" },
  spending: { icon: CurrencyDollar, help: "What you spent, month over month, by shop, and bills to pay" },
  travel: { icon: AirplaneTilt, help: "Upcoming flights, trains and stays, with codes" },
  packages: { icon: Package, help: "Orders on the way and delivery problems" },
  events: { icon: CalendarBlank, help: "Invitations and appointments coming up" },
  security: { icon: ShieldCheck, help: "Sign-ins and account changes" },
  newsletters: { icon: Newspaper, help: "Who sends you the most, and what you read" },
};
// Dates show the year only when it is not this year.
const date = (at: number, opts?: Intl.DateTimeFormatOptions) =>
  new Date(at).toLocaleDateString("en-US", opts || { month: "short", day: "numeric", ...(new Date(at).getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
const sender = (t: MailThread) => t.messages.at(-1)?.from.name || t.messages.at(-1)?.from.email || "";
const pct = (v: number | null) => (v === null ? "New" : `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`);

function Kpi({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: "up" | "down" | "" }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {note && <span className={`kpi-note ${tone || ""}`}>{note}</span>}
    </div>
  );
}
function Section({ title, count, children, aside }: { title: string; count?: number; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="v-section">
      <header>
        <h2>
          {title}
          {count !== undefined && <span>{count}</span>}
        </h2>
        {aside}
      </header>
      {children}
    </section>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="v-empty">{children}</p>;
}
function Line({ model, s, t, main, sub, right }: { model: MailController; s: Snapshot; t: MailThread; main: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <button className="v-row" onClick={() => void model.run(() => model.openThread(t))}>
      {(s.state?.accounts.length || 0) > 1 && <AccountMark s={s} id={t.accountId} />}
      <span className="v-main">
        <strong>{main}</strong>
        {sub && <small>{sub}</small>}
      </span>
      {right && <span className="v-right">{right}</span>}
    </button>
  );
}

// Charts are drawn at their real pixel width, so text and marks keep size.
function useWidth(min = 260) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(min);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(min, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [box, w] as const;
}
const niceMax = (max: number) => {
  if (max <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / step) * step;
};

type Bucket = { key: string; label: string; total: number; n: number };
// One series as thin bars: rounded tops on the baseline, quiet axis, hover.
function Bars({ data, title, format, partialLast = true, unit = "payment" }: { data: Bucket[]; title: string; format: (v: number) => string; partialLast?: boolean; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [box, W] = useWidth();
  const nice = niceMax(Math.max(0, ...data.map((d) => d.total)));
  const H = 168, pad = { l: 48, r: 8, t: 10, b: 24 };
  const bw = (W - pad.l - pad.r) / data.length;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / nice);
  return (
    <figure className="v-chart">
      <figcaption>{title}</figcaption>
      <div ref={box} className="v-chart-box">
        <svg width={W} height={H} style={{ width: W, height: H }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${format(d.total)}`).join(", ")}`}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={pad.l} x2={W - pad.r} y1={y(nice * f)} y2={y(nice * f)} className="grid" />
              <text x={pad.l - 8} y={y(nice * f) + 4} className="axis" textAnchor="end">{format(nice * f)}</text>
            </g>
          ))}
          {data.map((d, i) => {
            const w = Math.max(6, Math.min(40, bw - 10)), x = pad.l + i * bw + (bw - w) / 2, top = y(d.total), h = Math.max(0, H - pad.b - top);
            const last = partialLast && i === data.length - 1;
            const every = Math.ceil(data.length / Math.max(1, Math.floor(W / 64)));
            return (
              <g key={d.key} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={pad.l + i * bw} y={pad.t} width={bw} height={H - pad.t - pad.b} fill="transparent" />
                {h > 0 && <path className={`bar ${last ? "partial" : ""} ${hover === i ? "hover" : ""}`} d={`M${x},${top + Math.min(4, h)} q0,-4 4,-4 h${w - 8} q4,0 4,4 v${h - Math.min(4, h)} h${-w} z`} />}
                {i % every === 0 && <text x={x + w / 2} y={H - 6} className="axis" textAnchor="middle">{d.label}{last ? "*" : ""}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      {hover !== null && (
        <div className="v-tip" style={{ left: `${16 + pad.l + (hover + 0.5) * bw}px` }}>
          <strong>{format(data[hover].total)}</strong>
          <span>{data[hover].label} · {data[hover].n} {unit}{data[hover].n === 1 ? "" : "s"}</span>
        </div>
      )}
      {partialLast && <p className="v-note">* So far.</p>}
    </figure>
  );
}
const moneyFmt = (currency: string) => (v: number) => formatMoney(v.toFixed(0), currency).replace(/\.00$/, "");

// This month against last month, added up day by day. Two series, so both
// have a legend and a label at their end.
function Cumulative({ list, currency }: { list: { at: number; amount: number }[]; currency: string }) {
  const [box, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
  const days = 31, today = now.getDate();
  const run = (from: number, upto: number) => {
    const out: number[] = [];
    let n = 0;
    for (let d = 1; d <= upto; d++) {
      const a = from + (d - 1) * DAY, b = a + DAY;
      n += list.filter((c) => c.at >= a && c.at < b).reduce((x, c) => x + c.amount, 0);
      out.push(n);
    }
    return out;
  };
  const prevDays = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
  const cur = run(start, today), last = run(prev, prevDays);
  const nice = niceMax(Math.max(1, ...cur, ...last));
  const H = 180, pad = { l: 52, r: 70, t: 12, b: 24 };
  const x = (d: number) => pad.l + ((d - 1) / (days - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / nice);
  const path = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const fmt = moneyFmt(currency);
  return (
    <figure className="v-chart">
      <figcaption>This month against last month</figcaption>
      <div className="v-legend">
        <span><i className="sw now" />This month</span>
        <span><i className="sw before" />Last month</span>
      </div>
      <div ref={box} className="v-chart-box">
        <svg width={W} height={H} style={{ width: W, height: H }} viewBox={`0 0 ${W} ${H}`} role="img"
          aria-label={`Spent so far this month ${fmt(cur.at(-1) || 0)}; last month in total ${fmt(last.at(-1) || 0)}`}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const d = Math.round(((e.clientX - r.left - pad.l) / (W - pad.l - pad.r)) * (days - 1)) + 1;
            setHover(d >= 1 && d <= days ? d : null);
          }}
          onMouseLeave={() => setHover(null)}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={pad.l} x2={W - pad.r} y1={y(nice * f)} y2={y(nice * f)} className="grid" />
              <text x={pad.l - 8} y={y(nice * f) + 4} className="axis" textAnchor="end">{fmt(nice * f)}</text>
            </g>
          ))}
          {[1, 10, 20, 31].map((d) => <text key={d} x={x(d)} y={H - 6} className="axis" textAnchor="middle">{d}</text>)}
          <path d={path(last)} className="line before" />
          <path d={path(cur)} className="line now" />
          {last.length > 0 && <text x={x(last.length) + 6} y={y(last.at(-1)!) + 4} className="axis end">{fmt(last.at(-1)!)}</text>}
          {cur.length > 0 && <><circle cx={x(cur.length)} cy={y(cur.at(-1)!)} r={4} className="dot now" /><text x={x(cur.length) + 8} y={y(cur.at(-1)!) + 4} className="axis end strong">{fmt(cur.at(-1)!)}</text></>}
          {hover && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="cross" />}
        </svg>
      </div>
      {hover && (
        <div className="v-tip" style={{ left: `${16 + x(hover)}px` }}>
          <strong>Day {hover}</strong>
          <span>This month: {hover <= cur.length ? fmt(cur[hover - 1]) : "—"}</span>
          <span>Last month: {hover <= last.length ? fmt(last[hover - 1]) : "—"}</span>
        </div>
      )}
    </figure>
  );
}

// Dates ahead on one line: each dot is one item; hover names it, click opens.
function Timeline({ title, items, days = 30, onOpen }: { title: string; items: { at: number; label: string; sub: string; tone?: string; t: MailThread }[]; days?: number; onOpen: (t: MailThread) => void }) {
  const [box, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = start.getTime() + days * DAY;
  // Room on both ends so "Today" and the last date are never cut.
  const H = 64, pad = { l: 24, r: 24 };
  const x = (at: number) => pad.l + ((at - start.getTime()) / (end - start.getTime())) * (W - pad.l - pad.r);
  const shown = items.filter((i) => i.at >= start.getTime() && i.at <= end).sort((a, b) => a.at - b.at);
  // Stack dots that fall on the same day.
  const lane: Record<string, number> = {};
  return (
    <figure className="v-chart">
      <figcaption>{title}</figcaption>
      <div ref={box} className="v-chart-box">
        <svg width={W} height={H} style={{ width: W, height: H }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${shown.map((i) => `${i.label} ${date(i.at)}`).join(", ") || "nothing"}`}>
          <line x1={pad.l} x2={W - pad.r} y1={36} y2={36} className="grid" />
          {[0, 7, 14, 21, 28].filter((d) => d <= days).map((d) => (
            <g key={d}>
              <line x1={x(start.getTime() + d * DAY)} x2={x(start.getTime() + d * DAY)} y1={32} y2={40} className="grid" />
              <text x={x(start.getTime() + d * DAY)} y={58} className="axis" textAnchor="middle">{d ? date(start.getTime() + d * DAY) : "Today"}</text>
            </g>
          ))}
          {shown.map((i, n) => {
            const k = new Date(i.at).toDateString();
            const level = (lane[k] = (lane[k] ?? -1) + 1);
            return (
              <circle key={n} cx={x(i.at)} cy={36 - level * 11} r={hover === n ? 6 : 5} className={`dot ${i.tone || "now"}`}
                onMouseEnter={() => setHover(n)} onMouseLeave={() => setHover(null)} onClick={() => onOpen(i.t)} style={{ cursor: "pointer" }} />
            );
          })}
        </svg>
      </div>
      {hover !== null && shown[hover] && (
        <div className="v-tip" style={{ left: `${16 + x(shown[hover].at)}px`, top: "4px" }}>
          <strong>{shown[hover].label}</strong>
          <span>{shown[hover].sub}</span>
        </div>
      )}
    </figure>
  );
}

// Steps of one flow with the count at each step.
function Pipeline({ steps }: { steps: { label: string; count: number; tone?: string }[] }) {
  const total = Math.max(1, steps.reduce((n, s) => n + s.count, 0));
  return (
    <figure className="v-chart pipeline">
      <figcaption>Where your parcels are</figcaption>
      <div className="pipe">
        {steps.map((st) => (
          <div key={st.label} className={`pipe-step ${st.tone || ""}`} style={{ flexGrow: Math.max(1, st.count) }}>
            <b>{st.count}</b>
            <span>{st.label}</span>
          </div>
        ))}
      </div>
      <p className="v-note">{total} tracked in the last 60 days.</p>
    </figure>
  );
}

// The next two weeks, one column per day.
function DayStrip({ items, onOpen }: { items: { at: number; label: string; t: MailThread; tone?: string }[]; onOpen: (t: MailThread) => void }) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const cols = Array.from({ length: 14 }, (_, i) => start.getTime() + i * DAY);
  return (
    <figure className="v-chart">
      <figcaption>The next two weeks</figcaption>
      <div className="day-strip">
        {cols.map((d, i) => {
          const list = items.filter((x) => x.at >= d && x.at < d + DAY);
          return (
            <div key={d} className={`day-col ${i === 0 ? "today" : ""} ${[0, 6].includes(new Date(d).getDay()) ? "weekend" : ""}`}>
              <small>{new Date(d).toLocaleDateString("en-US", { weekday: "narrow" })}</small>
              <b>{new Date(d).getDate()}</b>
              <div className="day-dots">
                {list.map((x, n) => (
                  <button key={n} className={`day-dot ${x.tone || ""}`} title={`${x.label} · ${new Date(x.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`} onClick={() => onOpen(x.t)} aria-label={x.label} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </figure>
  );
}

function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <div className="tab-row" role="tablist" aria-label="Period">
      {PERIODS.map(([id, name]) => (
        <button key={id} role="tab" aria-selected={value === id} className={`seg ${value === id ? "active" : ""}`} onClick={() => onChange(id)}>
          {name}
        </button>
      ))}
    </div>
  );
}

function Subscriptions({ model, s, rows, period }: { model: MailController; s: Snapshot; rows: Row[]; period: Period }) {
  const now = Date.now();
  const subs = useMemo(() => subscriptions(rows, now), [rows]);
  const subCharges = useMemo(() => charges(rows.filter((r) => r.i.category === "subscription" || subs.some((x) => x.charges.some((c) => c.row === r)))), [rows, subs]);
  const cur = mainCurrency(subCharges);
  const range = periodRange(period, now);
  const paid = sum(within(subCharges, range.start, range.end).filter((c) => c.currency === cur));
  const before = sum(within(subCharges, range.prevStart, range.prevEnd).filter((c) => c.currency === cur));
  const live = subs.filter((x) => ["active", "trial", "failed"].includes(x.status));
  // Trials and failed payments are not paid yet, so they are not in the cost.
  const perMonth = live.filter((x) => x.status === "active" && x.currency === cur).reduce((n, x) => n + x.monthly, 0);
  const soon = live.filter((x) => x.next && x.next < now + 30 * DAY).sort((a, b) => a.next! - b.next!);
  const look = subs.filter((x) => x.status === "failed" || x.status === "trial" || (x.priceChange && x.status === "active"));
  const ended = subs.filter((x) => ["cancelled", "ending"].includes(x.status));
  const d = change(paid, before);
  return (
    <>
      <div className="kpis">
        <Kpi label="Active" value={live.length} note={ended.length ? `${ended.length} ended` : undefined} />
        <Kpi label="Monthly cost" value={formatMoney(perMonth.toFixed(2), cur)} note="Active plans; yearly ones per month" />
        <Kpi label={`Paid · ${PERIODS.find((p) => p[0] === period)![1].toLowerCase()}`} value={formatMoney(paid.toFixed(2), cur)} note={`${pct(d)} vs the period before`} tone={d && d > 0 ? "up" : d && d < 0 ? "down" : ""} />
        <Kpi label="Renewing in 30 days" value={soon.length} note={soon.length ? formatMoney(soon.reduce((n, x) => n + x.amount, 0).toFixed(2), cur) : undefined} />
      </div>
      <div className="v-charts">
        <Bars title="Subscription payments by month" data={monthly(subCharges.filter((c) => c.currency === cur), 6, now)} format={moneyFmt(cur)} />
        <figure className="v-chart">
          <figcaption>Monthly cost by service</figcaption>
          <ul className="v-bars">
            {live.filter((x) => x.status === "active" && x.currency === cur).sort((a, b) => b.monthly - a.monthly).slice(0, 7).map((x, _, all) => (
              <li key={x.key}>
                <span className="v-bar-name">{x.name}</span>
                <span className="v-bar-track"><i style={{ width: `${(x.monthly / (all[0]?.monthly || 1)) * 100}%` }} /></span>
                <span className="v-amount">{formatMoney(x.monthly.toFixed(2), cur)}</span>
              </li>
            ))}
          </ul>
        </figure>
      </div>
      <Timeline title="Renewals in the next 30 days" onOpen={(t) => void model.run(() => model.openThread(t))}
        items={soon.map((x) => ({ at: x.next!, label: `${x.name} · ${formatMoney(x.amount.toFixed(2), x.currency)}`, sub: `Renews ${date(x.next!)}`, tone: x.status === "trial" ? "warn" : "now", t: x.latest.t }))} />
      <Section title="Worth a look" count={look.length}>
        <div className="v-two">
          {look.length ? look.map((x) => (
            <Line key={x.key} model={model} s={s} t={x.latest.t} main={x.name}
              sub={x.status === "failed" ? "The last payment failed" : x.status === "trial" ? "Free trial ending" : `Price changed ${x.priceChange}`}
              right={<span className={`status-chip ${x.status === "failed" ? "alert" : x.status === "trial" ? "warn" : ""}`}>{x.status === "failed" ? "Failed" : x.status === "trial" ? "Trial" : "Price up"}</span>} />
          )) : <Empty>No failed payments, trials or price changes.</Empty>}
        </div>
      </Section>
      <Section title="All subscriptions" count={subs.length}>
        {subs.length ? (
          <div className="v-table" role="table" aria-label="All subscriptions">
            <div className="v-tr head" role="row">
              <span role="columnheader">Service</span><span role="columnheader">Price</span><span role="columnheader">Last paid</span><span role="columnheader">Next</span><span role="columnheader">Status</span>
            </div>
            {subs.map((x) => (
              <button key={x.key} className="v-tr" role="row" onClick={() => void model.run(() => model.openThread(x.latest.t))}>
                <span role="cell" className="v-name">{(s.state?.accounts.length || 0) > 1 && <AccountMark s={s} id={x.accountId} />}{x.name}</span>
                <span role="cell" className="num">{x.amount ? `${formatMoney(x.amount.toFixed(2), x.currency)}${x.period === "yearly" ? " / yr" : x.period === "monthly" ? " / mo" : ""}` : "—"}</span>
                <span role="cell">{x.lastCharge ? date(x.lastCharge) : "—"}</span>
                <span role="cell">{x.next ? date(x.next) : "—"}</span>
                <span role="cell"><span className={`status-chip ${x.status === "failed" ? "alert" : x.status === "trial" ? "warn" : x.status === "active" ? "ok" : ""}`}>{{ active: "Active", trial: "Trial", cancelled: "Cancelled", failed: "Payment failed", ending: "No recent charge" }[x.status]}</span></span>
              </button>
            ))}
          </div>
        ) : <Empty>No subscriptions found in the mail of the last year.</Empty>}
      </Section>
    </>
  );
}

function Spending({ model, s, rows, period }: { model: MailController; s: Snapshot; rows: Row[]; period: Period }) {
  const now = Date.now();
  const all = useMemo(() => charges(rows), [rows]);
  const cur = mainCurrency(all);
  const mine = all.filter((c) => c.currency === cur);
  const range = periodRange(period, now);
  const inPeriod = within(mine, range.start, range.end), before = within(mine, range.prevStart, range.prevEnd);
  const d = change(sum(inPeriod), sum(before));
  const bills = rows.filter((r) => r.i.needsAction && r.i.actionKind === "pay").sort((a, b) => (a.i.due || 9e15) - (b.i.due || 9e15));
  const refunds = rows.filter((r) => r.i.facts?.kind === "refund" && (r.t.date >= range.start));
  const shops = new Map<string, { name: string; total: number; n: number }>();
  for (const c of inPeriod) {
    const v = shops.get(c.merchant) || { name: c.merchant, total: 0, n: 0 };
    v.total += c.amount; v.n++;
    shops.set(c.merchant, v);
  }
  const top = [...shops.values()].sort((a, b) => b.total - a.total).slice(0, 8);
  const topMax = top[0]?.total || 1;
  const other = all.filter((c) => c.currency !== cur);
  return (
    <>
      <div className="kpis">
        <Kpi label={`Spent · ${PERIODS.find((p) => p[0] === period)![1].toLowerCase()}`} value={formatMoney(sum(inPeriod).toFixed(2), cur)} note={`${inPeriod.length} payments`} />
        <Kpi label="Vs the period before" value={pct(d)} note={formatMoney(sum(before).toFixed(2), cur)} tone={d && d > 0 ? "up" : d && d < 0 ? "down" : ""} />
        <Kpi label="Bills to pay" value={bills.length} note={bills.length ? formatMoney(bills.reduce((n, r) => n + Number(r.i.facts?.amount || 0), 0).toFixed(2), cur) : "None due"} />
        <Kpi label="Refunds" value={refunds.length} note={refunds.length ? formatMoney(refunds.reduce((n, r) => n + Number(r.i.facts?.amount || 0), 0).toFixed(2), cur) : undefined} />
      </div>
      <div className="v-charts">
        <Bars title="Spending by month" data={monthly(mine, 6, now)} format={moneyFmt(cur)} />
        <Cumulative list={mine} currency={cur} />
      </div>
      {other.length > 0 && <p className="v-note">Not in the chart: {other.length} payment{other.length === 1 ? "" : "s"} in other currencies.</p>}
      <div className="v-cols">
        <Section title="Where it went" count={top.length}>
          {top.length ? (
            <ul className="v-bars">
              {top.map((x) => (
                <li key={x.name}>
                  <span className="v-bar-name">{x.name}<small>{x.n}×</small></span>
                  <span className="v-bar-track"><i style={{ width: `${(x.total / topMax) * 100}%` }} /></span>
                  <span className="v-amount">{formatMoney(x.total.toFixed(2), cur)}</span>
                </li>
              ))}
            </ul>
          ) : <Empty>No payments in this period.</Empty>}
        </Section>
        <Section title="Bills to pay" count={bills.length}>
          {bills.length ? bills.slice(0, 8).map((r) => (
            <Line key={insightId(r.t)} model={model} s={s} t={r.t} main={merchantOf(r)} sub={r.t.subject}
              right={<>{r.i.facts?.amount && <span className="v-amount">{formatMoney(r.i.facts.amount, r.i.facts.currency)}</span>}<DueChip insight={r.i} /></>} />
          )) : <Empty>No bills waiting.</Empty>}
        </Section>
      </div>
      <Section title="Payments" count={inPeriod.length}>
        {inPeriod.length ? (
          <div className="v-table compact" role="table" aria-label="Payments">
            {inPeriod.slice(0, 40).map((c) => (
              <button key={insightId(c.row.t)} className="v-tr" role="row" onClick={() => void model.run(() => model.openThread(c.row.t))}>
                <span role="cell">{date(c.at)}</span>
                <span role="cell" className="v-name">{(s.state?.accounts.length || 0) > 1 && <AccountMark s={s} id={c.row.t.accountId} />}{c.merchant}</span>
                <span role="cell" className="muted">{c.row.i.category === "subscription" ? "Subscription" : "Purchase"}</span>
                <span role="cell" className="num">{formatMoney(c.amount.toFixed(2), c.currency)}</span>
              </button>
            ))}
          </div>
        ) : <Empty>No payments in this period.</Empty>}
      </Section>
    </>
  );
}

function Travel({ model, s, rows }: { model: MailController; s: Snapshot; rows: Row[] }) {
  const now = Date.now();
  const trips = rows.filter((r) => r.i.category === "travel" && r.i.facts?.trip);
  const upcoming = trips.filter((r) => (r.i.facts.trip.departs || 0) > now - DAY).sort((a, b) => (a.i.facts.trip.departs || 9e15) - (b.i.facts.trip.departs || 9e15));
  const past = trips.filter((r) => r.i.facts.trip.departs && r.i.facts.trip.departs <= now - DAY).sort((a, b) => b.i.facts.trip.departs - a.i.facts.trip.departs);
  const next = upcoming.find((r) => r.i.facts.trip.departs);
  const year = new Date(now).getFullYear();
  const card = (r: Row) => {
    const trip = r.i.facts.trip;
    return (
      <div className="trip-card" key={insightId(r.t)}>
        <button className="v-row" onClick={() => void model.run(() => model.openThread(r.t))}>
          <span className="trip-when">{trip.departs ? <><b>{date(trip.departs, { day: "numeric" })}</b><small>{date(trip.departs, { month: "short" })}</small></> : <small>—</small>}</span>
          <span className="v-main">
            <strong>{trip.from && trip.to ? `${trip.from} → ${trip.to}` : r.t.subject}</strong>
            <small>{[trip.carrier || sender(r.t), trip.kind, trip.departs ? new Date(trip.departs).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : ""].filter(Boolean).join(" · ")}</small>
          </span>
          {r.i.needsAction && <DueChip insight={r.i} />}
        </button>
        {trip.confirmation && (
          <button className="code-chip" title="Copy confirmation code" onClick={() => void navigator.clipboard?.writeText(trip.confirmation).then(() => model.toast("Code copied"))}>
            {trip.confirmation} <Copy />
          </button>
        )}
      </div>
    );
  };
  return (
    <>
      <div className="kpis">
        <Kpi label="Next trip" value={next ? relativeDay(next.i.facts.trip.departs) : "—"} note={next ? `${next.i.facts.trip.from || ""}${next.i.facts.trip.to ? ` → ${next.i.facts.trip.to}` : ""}` : "Nothing booked"} />
        <Kpi label="Upcoming bookings" value={upcoming.length} />
        <Kpi label={`Trips in ${year}`} value={trips.filter((r) => new Date(r.i.facts.trip.departs || r.t.date).getFullYear() === year).length} />
      </div>
      <Timeline title="The next 90 days" days={90} onOpen={(t) => void model.run(() => model.openThread(t))}
        items={upcoming.filter((r) => r.i.facts.trip.departs).map((r) => ({ at: r.i.facts.trip.departs, label: r.i.facts.trip.from && r.i.facts.trip.to ? `${r.i.facts.trip.from} → ${r.i.facts.trip.to}` : r.t.subject, sub: `${r.i.facts.trip.carrier || sender(r.t)} · ${date(r.i.facts.trip.departs)}`, t: r.t }))} />
      <Section title="Coming up" count={upcoming.length}>{upcoming.length ? upcoming.map(card) : <Empty>No upcoming trips in your mail.</Empty>}</Section>
      <Section title="Past trips" count={past.length}>{past.length ? past.slice(0, 12).map(card) : <Empty>No past trips in the last year.</Empty>}</Section>
    </>
  );
}

function Packages({ model, s, rows }: { model: MailController; s: Snapshot; rows: Row[] }) {
  const steps = ["ordered", "in_transit", "out_for_delivery", "delivered"];
  const seen = new Set<string>();
  const latest = rows.filter((r) => r.i.category === "package" && r.i.facts?.package).filter((r) => {
    const k = r.i.facts.package.tracking || r.t.subject.toLowerCase().replace(/^(re|fwd?):\s*|^(shipped|delivered|out for delivery[^:]*):\s*/gi, "").slice(0, 30);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const problem = latest.filter((r) => ["delayed", "attempted", "customs"].includes(r.i.facts.package.status));
  const moving = latest.filter((r) => !problem.includes(r) && r.i.facts.package.status !== "delivered" && r.i.facts.package.status !== "return");
  const done = latest.filter((r) => r.i.facts.package.status === "delivered");
  const row = (r: Row) => {
    const p = r.i.facts.package, at = steps.indexOf(p.status);
    return (
      <button key={insightId(r.t)} className="v-row package-row" onClick={() => void model.run(() => model.openThread(r.t))}>
        {(s.state?.accounts.length || 0) > 1 && <AccountMark s={s} id={r.t.accountId} />}
        <span className="v-main">
          <strong>{r.t.subject}</strong>
          <small>{p.carrier || sender(r.t)}{p.tracking ? ` · ${p.tracking}` : ""}</small>
          <span className={`stepper ${at < 0 ? "problem" : ""}`} aria-label={p.status.replaceAll("_", " ")}>{steps.map((st, i) => <i key={st} className={i <= at ? "on" : ""} />)}</span>
        </span>
        <span className={`v-right ${at < 0 ? "alert-text" : ""}`}>
          {at < 0 ? { delayed: "Delayed", attempted: "Missed delivery", customs: "Customs fee", return: "Return" }[p.status as string] : p.status === "delivered" ? `Delivered ${relativeDay(r.t.date)}` : p.eta ? `Arrives ${relativeDay(p.eta)}` : p.status.replaceAll("_", " ")}
        </span>
      </button>
    );
  };
  return (
    <>
      <div className="kpis">
        <Kpi label="On the way" value={moving.length} />
        <Kpi label="Need attention" value={problem.length} tone={problem.length ? "up" : ""} note={problem.length ? "Delays, missed deliveries or fees" : "All fine"} />
        <Kpi label="Delivered recently" value={done.length} />
      </div>
      <Pipeline steps={[
        { label: "Ordered", count: latest.filter((r) => r.i.facts.package.status === "ordered").length },
        { label: "On the way", count: latest.filter((r) => ["in_transit", "customs"].includes(r.i.facts.package.status)).length },
        { label: "Out for delivery", count: latest.filter((r) => r.i.facts.package.status === "out_for_delivery").length, tone: "now" },
        { label: "Delivered", count: done.length, tone: "done" },
        { label: "Problem", count: problem.length, tone: problem.length ? "alert" : "" },
      ]} />
      {problem.length > 0 && <Section title="Needs attention" count={problem.length}>{problem.map(row)}</Section>}
      <Section title="On the way" count={moving.length}>{moving.length ? moving.map(row) : <Empty>Nothing on the way.</Empty>}</Section>
      <Section title="Delivered" count={done.length}>{done.length ? done.slice(0, 10).map(row) : <Empty>No recent deliveries.</Empty>}</Section>
    </>
  );
}

function Events({ model, s, rows }: { model: MailController; s: Snapshot; rows: Row[] }) {
  const now = Date.now();
  const list = rows.filter((r) => r.i.category === "calendar");
  const upcoming = list.filter((r) => (r.i.facts?.event?.starts || 0) > now - 3600000).sort((a, b) => a.i.facts.event.starts - b.i.facts.event.starts);
  const rsvp = list.filter((r) => r.i.needsAction && r.i.actionKind === "rsvp");
  const undated = list.filter((r) => !r.i.facts?.event?.starts);
  let lastDay = "";
  return (
    <>
      <div className="kpis">
        <Kpi label="Next 14 days" value={upcoming.filter((r) => r.i.facts.event.starts < now + 14 * DAY).length} />
        <Kpi label="Waiting for your answer" value={rsvp.length} tone={rsvp.length ? "up" : ""} />
      </div>
      <DayStrip onOpen={(t) => void model.run(() => model.openThread(t))}
        items={upcoming.map((r) => ({ at: r.i.facts.event.starts, label: r.i.facts.event.title || r.t.subject, t: r.t, tone: r.i.needsAction ? "warn" : "" }))} />
      <Section title="Coming up" count={upcoming.length}>
        {upcoming.length ? upcoming.map((r) => {
          const day = date(r.i.facts.event.starts, { weekday: "long", month: "short", day: "numeric" });
          const head = day !== lastDay ? <div className="v-day">{relativeDay(r.i.facts.event.starts) === "today" ? "Today" : day}</div> : null;
          lastDay = day;
          return (
            <div key={insightId(r.t)}>
              {head}
              <Line model={model} s={s} t={r.t} main={r.i.facts.event.title || r.t.subject}
                sub={`${new Date(r.i.facts.event.starts).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · ${sender(r.t)}`}
                right={r.i.actionKind === "rsvp" && r.i.needsAction ? <span className="status-chip warn">RSVP</span> : null} />
            </div>
          );
        }) : <Empty>No upcoming events in your mail.</Empty>}
      </Section>
      {undated.length > 0 && <Section title="Without a date" count={undated.length}>{undated.slice(0, 8).map((r) => <Line key={insightId(r.t)} model={model} s={s} t={r.t} main={r.t.subject} sub={sender(r.t)} />)}</Section>}
    </>
  );
}

function Security({ model, s, rows, period }: { model: MailController; s: Snapshot; rows: Row[]; period: Period }) {
  const range = periodRange(period);
  const list = rows.filter((r) => r.i.category === "security" && r.t.date >= range.start).sort((a, b) => b.t.date - a.t.date);
  const services = new Set(list.map((r) => merchantOf(r)));
  const phishing = list.filter((r) => /verify|locked|suspend|urgent/i.test(r.t.subject) && !/^(no-?reply|security|alerts?)@/i.test(r.t.messages.at(-1)?.from.email || ""));
  return (
    <>
      <div className="kpis">
        <Kpi label="Alerts" value={list.length} note={`From ${services.size} service${services.size === 1 ? "" : "s"}`} />
        <Kpi label="Check with care" value={phishing.length} note="Asks you to act fast" tone={phishing.length ? "up" : ""} />
      </div>
      <Bars title="Alerts per week" data={weekly(rows.filter((r) => r.i.category === "security").map((r) => ({ at: r.t.date })), 12)} format={(v) => String(Math.round(v))} unit="alert" />
      <p className="v-note">Open the service yourself to check an alert. Do not use links in mail that asks you to act fast.</p>
      <Section title="Alerts" count={list.length}>
        {list.length ? list.map((r) => <Line key={insightId(r.t)} model={model} s={s} t={r.t} main={r.t.subject} sub={`${merchantOf(r)} · ${relativeDay(r.t.date)}`} right={phishing.includes(r) ? <span className="status-chip alert">Check</span> : null} />) : <Empty>No security alerts in this period.</Empty>}
      </Section>
    </>
  );
}

function Newsletters({ model, s, rows, period }: { model: MailController; s: Snapshot; rows: Row[]; period: Period }) {
  const now = Date.now();
  const range = periodRange(period, now);
  const list = rows.filter((r) => r.i.category === "newsletter");
  const inPeriod = list.filter((r) => r.t.date >= range.start);
  const by = new Map<string, { name: string; n: number; unread: number; last: Row }>();
  for (const r of inPeriod) {
    const k = r.t.messages.at(-1)?.from.email || "";
    const v = by.get(k) || { name: sender(r.t), n: 0, unread: 0, last: r };
    v.n++;
    if (r.t.labels.includes("UNREAD")) v.unread++;
    if (r.t.date > v.last.t.date) v.last = r;
    by.set(k, v);
  }
  const top = [...by.values()].sort((a, b) => b.n - a.n);
  const unread = inPeriod.filter((r) => r.t.labels.includes("UNREAD")).length;
  const asCharges = list.map((r) => ({ at: r.t.date, amount: 1, currency: "", merchant: "", row: r }));
  return (
    <>
      <div className="kpis">
        <Kpi label="Issues" value={inPeriod.length} note={`From ${by.size} sender${by.size === 1 ? "" : "s"}`} />
        <Kpi label="Unread" value={inPeriod.length ? `${Math.round((unread / inPeriod.length) * 100)}%` : "—"} note={`${unread} not opened`} />
      </div>
      <Bars title="Issues per week" data={weekly(asCharges, 12, now)} format={(v) => String(Math.round(v))} unit="issue" />
      <Section title="Senders" count={top.length}>
        {top.length ? (
          <div className="v-table" role="table" aria-label="Newsletter senders">
            <div className="v-tr head" role="row"><span role="columnheader">Sender</span><span role="columnheader">Issues</span><span role="columnheader">Unread</span><span role="columnheader">Latest</span></div>
            {top.map((x) => (
              <button key={x.name} className="v-tr four" role="row" onClick={() => void model.run(() => model.openThread(x.last.t))}>
                <span role="cell" className="v-name">{(s.state?.accounts.length || 0) > 1 && <AccountMark s={s} id={x.last.t.accountId} />}{x.name}</span>
                <span role="cell" className="num">{x.n}</span>
                <span role="cell" className="num">{x.unread}</span>
                <span role="cell">{relativeDay(x.last.t.date)}</span>
              </button>
            ))}
          </div>
        ) : <Empty>No newsletters in this period.</Empty>}
      </Section>
    </>
  );
}
export function InsightView({ model, s, kind }: { model: MailController; s: Snapshot; kind: ViewKind }) {
  const [period, setPeriod] = useState<Period>("30d");
  const rows = useMemo(
    () => s.viewThreads.map((t) => ({ t, i: s.insights[insightId(t)] })).filter((r): r is Row => !!r.i),
    [s.viewThreads, s.insights],
  );
  const timed = ["subscriptions", "spending", "security", "newsletters"].includes(kind);
  return (
    <div className="v-page">
      <header className="list-header">
        <div className="list-title-row">
          <button className="icon-button nav-toggle" aria-label="Show mailboxes" onClick={() => model.patch({ nav: !s.nav })}>
            <SidebarSimple />
          </button>
          <div className="list-title">
            <h1>{VIEW_NAME[kind]}</h1>
            <span>
              {s.loading && !rows.length ? "Reading your mail…" : `From ${rows.length} emails across ${s.state?.accounts.length || 1} account${(s.state?.accounts.length || 1) === 1 ? "" : "s"}`}
              {s.viewReading && <em className="reading"><Sparkle weight="fill" /> AI is reading amounts and dates</em>}
            </span>
          </div>
          <div className="top-actions">{timed && <PeriodPicker value={period} onChange={setPeriod} />}</div>
        </div>
      </header>
      <div className="v-body" aria-busy={s.loading}>
        {kind === "subscriptions" && <Subscriptions model={model} s={s} rows={rows} period={period} />}
        {kind === "spending" && <Spending model={model} s={s} rows={rows} period={period} />}
        {kind === "travel" && <Travel model={model} s={s} rows={rows} />}
        {kind === "packages" && <Packages model={model} s={s} rows={rows} />}
        {kind === "events" && <Events model={model} s={s} rows={rows} />}
        {kind === "security" && <Security model={model} s={s} rows={rows} period={period} />}
        {kind === "newsletters" && <Newsletters model={model} s={s} rows={rows} period={period} />}
      </div>
    </div>
  );
}

// Choose which visualizations to keep. Nothing is read until one is kept.
export function ViewPicker({ model, s }: { model: MailController; s: Snapshot }) {
  const enabled = s.state?.settings.views?.enabled || [];
  const ai = !!s.state?.settings.ai?.enabled;
  return (
    <div className="v-page">
      <header className="list-header">
        <div className="list-title-row">
          <button className="icon-button nav-toggle" aria-label="Show mailboxes" onClick={() => model.patch({ nav: !s.nav })}><SidebarSimple /></button>
          <div className="list-title"><h1>Views</h1><span>Pages built from your mail. Keep the ones you want.</span></div>
        </div>
      </header>
      <div className="v-body picker">
        <ul className="v-promise">
          <li><strong>What it reads:</strong> only the mail it needs, for example receipts for Spending or bookings for Travel.</li>
          <li><strong>Where it runs:</strong> in your browser and your own Cloudflare account.{ai ? " AI is on, so short text from those emails goes to OpenAI to read amounts and dates." : " AI is off, so built-in rules read amounts and dates."}</li>
          <li><strong>What it keeps:</strong> {ai ? "the amounts and dates AI read, in your own database." : "nothing new."} Remove one at any time.</li>
        </ul>
        <div className="view-options">
          {VIEW_KINDS.map((kind) => {
            const on = enabled.includes(kind), Icon = VIEW_INFO[kind].icon;
            return (
              <div key={kind} className={`view-option ${on ? "on" : ""}`}>
                <Icon aria-hidden />
                <span className="v-main">
                  <strong>{VIEW_NAME[kind]}</strong>
                  <small>{VIEW_INFO[kind].help}</small>
                </span>
                {on && <button className="small ghost" onClick={() => void model.run(() => model.view(`v:${kind}`))}>Open</button>}
                <button className={`small keep-button ${on ? "on" : ""}`} aria-pressed={on}
                  onClick={() => void model.run(() => model.setViews(on ? enabled.filter((x) => x !== kind) : [...enabled, kind]))}>
                  {on ? <><Check /> Kept</> : "Keep"}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
