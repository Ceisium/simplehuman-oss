// The combined-inbox interface: sidebar, list header, quick filters,
// attention strip, row details and the reader's action bar.
import { useState, type ReactNode } from "react";
import {
  Tray,
  WarningCircle,
  SquaresFour,
  Tag,
  Plus,
  CaretDown,
  CaretRight,
  PaperPlaneTilt,
  FileText,
  Clock,
  CheckCircle,
  Star,
  Archive,
  Trash,
  Prohibit,
  EnvelopeSimple,
  GearSix,
  Keyboard,
  PencilSimpleLine,
  MagnifyingGlass,
  CurrencyDollar,
  ArrowsClockwise,
  AirplaneTilt,
  Package,
  CalendarBlank,
  ShieldCheck,
  Newspaper,
  Megaphone,
  UsersThree,
  Bell,
  X,
  Sparkle,
  ArrowRight,
  Check,
  SidebarSimple,
} from "@phosphor-icons/react";
import type { MailController, Snapshot } from "./controller";
import type { Insight, MailAccount, MailThread } from "./types";
import { CATEGORY_NAME, ACTION_KINDS, formatMoney, relativeDay } from "../../core/insights.js";
import {
  CATEGORY_VIEWS,
  QUICK_FILTERS,
  INBOX_TABS,
  isInboxView,
  insightId,
  viewTitle,
  attentionGroup,
  isInsightView,
  VIEW_NAME,
  type ViewKind,
} from "./views";
import { VIEW_INFO } from "./insight-views";
import { visibleLabel, labelName } from "./label-name";
const ViewIcon = ({ kind }: { kind: ViewKind }) => {
  const C = VIEW_INFO[kind]?.icon || Tag;
  return <C aria-hidden />;
};

const ACCOUNT_HUES = [46, 250, 150, 320, 200, 20, 90, 280, 175, 0];
export function accountHue(state: Snapshot["state"], id?: string) {
  const i = Math.max(0, state?.accounts.findIndex((a) => a.id === id) ?? 0);
  return ACCOUNT_HUES[i % ACCOUNT_HUES.length];
}
// A short, readable name for an account: the part of the domain people use.
export function accountShort(a?: MailAccount) {
  if (!a) return "";
  const [local, domain = ""] = a.email.split("@");
  const base = domain.split(".").slice(-2, -1)[0] || domain;
  return ["gmail", "googlemail", "outlook", "icloud", "yahoo", "hotmail", "proton"].includes(base) ? local : base;
}
export function AccountMark({ s, id, size = "sm", decorative = false }: { s: Snapshot; id?: string; size?: "sm" | "md"; decorative?: boolean }) {
  const a = s.state?.accounts.find((x) => x.id === id);
  if (!a) return null;
  // One letter when every account starts differently; two when they clash.
  const shorts = (s.state?.accounts || []).map((x) => accountShort(x).toUpperCase());
  const one = new Set(shorts.map((x) => x[0])).size === shorts.length;
  const label = accountShort(a).toUpperCase();
  const text = one ? label.slice(0, 1) : label.slice(0, 2);
  return (
    <span
      className={`account-mark ${size} ${text.length > 1 ? "two" : ""}`}
      style={{ "--hue": accountHue(s.state, id) } as React.CSSProperties}
      title={a.email}
      {...(decorative ? { "aria-hidden": true } : { "aria-label": `Account: ${a.email}` })}
    >
      {text.slice(0, 1)}
      {text.slice(1).toLowerCase()}
    </span>
  );
}

const CATEGORY_ICON: Record<string, typeof Tray> = {
  finance: CurrencyDollar,
  subscription: ArrowsClockwise,
  travel: AirplaneTilt,
  package: Package,
  calendar: CalendarBlank,
  security: ShieldCheck,
  newsletter: Newspaper,
  promotion: Megaphone,
  social: UsersThree,
  notification: Bell,
};
export const CategoryIcon = ({ category }: { category: string }) => {
  const C = CATEGORY_ICON[category] || Tag;
  return <C aria-hidden />;
};

function NavItem({
  active,
  icon,
  label,
  count,
  tone,
  onClick,
  children,
  kbd,
}: {
  active?: boolean;
  icon?: ReactNode;
  label: ReactNode;
  count?: number | string;
  tone?: "alert" | "warn";
  onClick: () => void;
  children?: ReactNode;
  kbd?: string;
}) {
  return (
    <button className={`side-item ${active ? "active" : ""}`} onClick={onClick} aria-current={active ? "page" : undefined}>
      {icon && <span className="side-icon">{icon}</span>}
      <span className="side-label">{label}</span>
      {children}
      {!!count && <span className={`side-count ${tone || ""}`}>{count}</span>}
      {kbd && !count && <kbd className="side-kbd">{kbd}</kbd>}
    </button>
  );
}

export function Sidebar({ model, s }: { model: MailController; s: Snapshot }) {
  const state = s.state!;
  const [browse, setBrowse] = useState(s.view.startsWith("cat:"));
  const [more, setMore] = useState(false);
  const go = (view: string, scope?: string) => () =>
    void model.run(async () => {
      if (scope && scope !== s.scope) await model.setScope(scope);
      if (view !== s.view || scope) await model.view(view);
      model.patch({ nav: false });
    });
  const inboxActive = isInboxView(s.view, state.splits);
  const attention = s.attention;
  const classifiers = state.classifiers || [];
  const views = (state.settings.views?.enabled || []) as ViewKind[];
  const showAccounts = state.accounts.length > 1;
  return (
    <aside className="sidebar" data-focus-zone="navigation" aria-label="Mailboxes">
      <div className="side-top">
        <button className="side-brand" onClick={() => model.modal({ type: "accounts" })} title="Accounts">
          <img src="/simplehuman-mail-logo.png" alt="" width={20} height={20} />
          <span>Simplehuman</span>
          <CaretDown />
        </button>
        <button className="side-icon-button" aria-label="Search (/)" title="Search (/)" onClick={() => void model.run(() => model.search())}>
          <MagnifyingGlass />
        </button>
      </div>
      <button className="side-compose" onClick={() => model.compose()}>
        <PencilSimpleLine /> New message <kbd>C</kbd>
      </button>
      <nav className="side-scroll">
        <NavItem
          active={inboxActive && s.scope === "all"}
          icon={<Tray />}
          label={showAccounts ? "All inboxes" : "Inbox"}
          count={Object.values(attention.unread).reduce((a, b) => a + b, 0) || undefined}
          onClick={go(inboxActive ? s.view : "Inbox", "all")}
          kbd="G I"
        />
        {showAccounts &&
          state.accounts.map((a) => (
            <NavItem
              key={a.id}
              active={inboxActive && s.scope === a.id}
              icon={<AccountMark s={s} id={a.id} />}
              label={<span className="side-account">{a.email}</span>}
              count={attention.unread[a.id] || undefined}
              onClick={go(inboxActive ? s.view : "Inbox", a.id)}
            />
          ))}
        <div className="side-gap" />
        <div className="side-section">
          <span>Views</span>
          <button aria-label="Choose views" title="Choose views (G V)" onClick={go("Views")}>
            <Plus />
          </button>
        </div>
        {views.map((v) => (
          <NavItem
            key={v}
            active={s.view === `v:${v}`}
            icon={<ViewIcon kind={v} />}
            label={VIEW_NAME[v]}
            onClick={go(`v:${v}`)}
          />
        ))}
        {!views.length && (
          <button className="side-hint" onClick={go("Views")}>
            Add views for subscriptions, spending or travel
          </button>
        )}
        <div className="side-section">
          <span>Labels</span>
          <button aria-label="New label" title="New label" onClick={() => model.modal({ type: "classifier" })}>
            <Plus />
          </button>
        </div>
        {classifiers.map((c) => (
          <NavItem
            key={c.id}
            active={s.view === `lbl:${c.id}`}
            icon={<span className={`label-dot c-${c.color}`} />}
            label={c.name}
            onClick={go(`lbl:${c.id}`)}
          />
        ))}
        {!classifiers.length && (
          <button className="side-hint" onClick={() => model.modal({ type: "classifier" })}>
            Make a label that sorts mail for you
          </button>
        )}
        <button className="side-section toggle" onClick={() => setBrowse(!browse)} aria-expanded={browse}>
          <span>Browse</span>
          {browse ? <CaretDown /> : <CaretRight />}
        </button>
        {browse &&
          CATEGORY_VIEWS.map((c) => (
            <NavItem
              key={c}
              active={s.view === `cat:${c}`}
              icon={<CategoryIcon category={c} />}
              label={CATEGORY_NAME[c as keyof typeof CATEGORY_NAME]}
              onClick={go(`cat:${c}`)}
            />
          ))}
        <div className="side-gap" />
        <NavItem active={s.view === "Starred"} icon={<Star />} label="Starred" onClick={go("Starred")} />
        <NavItem active={s.view === "Sent"} icon={<PaperPlaneTilt />} label="Sent" onClick={go("Sent")} kbd="G T" />
        <NavItem active={s.view === "Drafts"} icon={<FileText />} label="Drafts" onClick={go("Drafts")} kbd="G D" />
        <NavItem active={s.view === "Scheduled"} icon={<Clock />} label="Scheduled" onClick={go("Scheduled")} />
        <NavItem active={s.view === "Done"} icon={<CheckCircle />} label="Done" onClick={go("Done")} kbd="G E" />
        <button className="side-section toggle" onClick={() => setMore(!more)} aria-expanded={more}>
          <span>More</span>
          {more ? <CaretDown /> : <CaretRight />}
        </button>
        {more && (
          <>
            <NavItem active={s.view === "Reminders"} icon={<Bell />} label="Reminders" onClick={go("Reminders")} />
            <NavItem active={s.view === "No Reply"} icon={<EnvelopeSimple />} label="Waiting on others" onClick={go("No Reply")} />
            <NavItem active={s.view === "All"} icon={<Archive />} label="All mail" onClick={go("All")} />
            <NavItem active={s.view === "Spam"} icon={<Prohibit />} label="Spam" onClick={go("Spam")} />
            <NavItem active={s.view === "Trash"} icon={<Trash />} label="Trash" onClick={go("Trash")} />
            {s.scope !== "all" &&
              s.labels
                .filter((l) => l.type === "user" && visibleLabel(l))
                .map((l) => (
                  <NavItem key={l.id} active={s.view === `label:${l.name}`} icon={<Tag />} label={labelName(l.name)} onClick={go(`label:${l.name}`)} />
                ))}
          </>
        )}
      </nav>
      <div className="side-bottom">
        <button className="side-icon-button" aria-label="Settings" title="Settings" onClick={() => model.modal({ type: "settings" })}>
          <GearSix />
        </button>
        <button className="side-icon-button" aria-label="Keyboard shortcuts (?)" title="Keyboard shortcuts (?)" onClick={() => model.modal({ type: "shortcuts" })}>
          <Keyboard />
        </button>
        <button className="side-ai" onClick={() => model.modal({ type: "settings", mode: "ai" })} title="AI settings">
          <Sparkle weight={state.settings.ai?.enabled ? "fill" : "regular"} />
          {state.settings.ai?.enabled ? "AI on" : "AI off"}
        </button>
      </div>
    </aside>
  );
}

// Title, inbox tabs and quick filters above the list.
export function ListHeader({ model, s, actions }: { model: MailController; s: Snapshot; actions: ReactNode }) {
  const state = s.state!;
  const inbox = isInboxView(s.view, state.splits);
  const scopeAccount = state.accounts.find((a) => a.id === s.scope);
  const run = (f: () => unknown) => () => void model.run(f);
  const tabs = [
    ...INBOX_TABS.map((id) => ({ id, name: id === "Inbox" ? "All" : id })),
    ...state.splits.filter((x) => !["Important", "Other"].includes(x.id)).map((x) => ({ id: x.id, name: x.name })),
  ];
  const subtitle =
    s.scope === "all"
      ? state.accounts.length > 1
        ? `${state.accounts.length} accounts`
        : state.accounts[0]?.email
      : scopeAccount?.email;
  return (
    <header className="list-header">
      <div className="list-title-row">
        <button className="icon-button nav-toggle" aria-label="Show mailboxes" onClick={() => model.patch({ nav: !s.nav })}>
          <SidebarSimple />
        </button>
        <div className="list-title">
          <h1>{s.view === "Search" ? "Search" : inbox ? (s.scope === "all" ? (state.accounts.length > 1 ? "All inboxes" : "Inbox") : "Inbox") : viewTitle(s.view, state)}</h1>
          {subtitle && <span>{subtitle}</span>}
        </div>
        <div className="top-actions">
          {s.view.startsWith("lbl:") && (
            <button
              className="small"
              onClick={() => model.modal({ type: "classifier", value: state.classifiers?.find((c) => c.id === s.view.slice(4)) })}
            >
              Edit label
            </button>
          )}
          {actions}
        </div>
      </div>
      {inbox && (
        <div className="tab-row" role="tablist" aria-label="Inbox views">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={s.view === t.id}
              className={`seg ${s.view === t.id ? "active" : ""}`}
              onClick={run(() => model.view(t.id))}
            >
              {t.name}
              {s.view === t.id && t.id !== "Needs action" && s.threads.length > 0 && (
                <small className="tab-count">
                  {isInsightView(t.id) ? s.threads.length : s.estimate}
                  {s.nextPage ? "+" : ""}
                </small>
              )}
              {t.id === "Needs action" && s.attention.total > 0 && (
                <span className={`tab-count ${s.attention.overdue ? "alert" : s.attention.today ? "warn" : ""}`}>
                  {s.attention.total}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {s.view !== "Dashboard" && s.view !== "Drafts" && !["Scheduled", "Reminders", "Snippets"].includes(s.view) && (
        <div className="filter-row" role="toolbar" aria-label="Quick filters">
          {QUICK_FILTERS.map(([id, name]) => (
            <button
              key={id}
              className={`chip ${s.filters.includes(id) ? "on" : ""}`}
              aria-pressed={s.filters.includes(id)}
              onClick={run(() => model.toggleFilter(id))}
            >
              {s.filters.includes(id) && <Check />}
              {name}
            </button>
          ))}
          {s.filters.length > 0 && (
            <button className="chip ghost" onClick={run(async () => { model.patch({ filters: [] }); await model.load(); })}>
              <X /> Clear
            </button>
          )}
          {state.accounts.length > 1 && s.scope !== "all" && (
            <button className="chip account-chip" onClick={run(() => model.setScope("all"))}>
              <AccountMark s={s} id={s.scope} /> {accountShort(scopeAccount)} <X />
            </button>
          )}
        </div>
      )}
    </header>
  );
}

// One line above the inbox that names what needs you.
export function AttentionStrip({ model, s }: { model: MailController; s: Snapshot }) {
  const a = s.attention;
  // Only on All: the Needs action tab already carries its own count.
  if (!a.total || s.view !== "Inbox") return null;
  const parts = [`${a.total} need${a.total === 1 ? "s" : ""} action`];
  if (a.overdue) parts.push(`${a.overdue} overdue`);
  if (a.today) parts.push(`${a.today} due today`);
  return (
    <button className={`attention-strip ${a.overdue ? "alert" : ""}`} onClick={() => void model.run(() => model.view("Needs action"))}>
      <WarningCircle weight="fill" />
      <span>{parts.join(" · ")}</span>
      <span className="attention-go">
        Review <ArrowRight />
      </span>
    </button>
  );
}

export function DueChip({ insight }: { insight?: Insight }) {
  if (!insight?.needsAction) return null;
  const u = insight.urgency;
  const late = insight.due ? Math.floor((Date.now() - insight.due) / 86400000) : 0;
  const label = insight.due
    ? u === "overdue"
      ? late >= 1 ? `Overdue ${late}d` : "Overdue"
      : relativeDay(insight.due).replace(/^./, (c) => c.toUpperCase())
    : ACTION_KINDS[insight.actionKind as keyof typeof ACTION_KINDS] || "Action";
  return <span className={`due-chip ${u || ""} ${insight.due ? "" : "kind"}`}>{label}</span>;
}

export function LabelPills({ s, insight, max = 2 }: { s: Snapshot; insight?: Insight; max?: number }) {
  const all = (insight?.labels || [])
    .map((id) => s.state?.classifiers?.find((c) => c.id === id))
    .filter(Boolean);
  if (!all.length) return null;
  return (
    <span className="label-pills">
      {all.slice(0, max).map((c) => (
        <span key={c!.id} className={`label-pill c-${c!.color}`}>
          {c!.name}
        </span>
      ))}
      {all.length > max && <span className="label-pill more">+{all.length - max}</span>}
    </span>
  );
}

// The second line of a Needs action row: why it is here.
export function ReasonLine({ insight }: { insight?: Insight }) {
  if (!insight?.needsAction || !insight.reason) return null;
  const amount = insight.facts?.amount && insight.actionKind === "pay" && !insight.reason.includes("$") ? ` · ${formatMoney(insight.facts.amount, insight.facts.currency)}` : "";
  return (
    <span className="reason-line">
      {insight.reason}
      {amount}
    </span>
  );
}

export function GroupLabel({ view, prev, insight, thread }: { view: string; prev?: Insight; insight?: Insight; thread: MailThread }) {
  if (view !== "Needs action") return null;
  const now = attentionGroup(insight), before = prev ? attentionGroup(prev) : "";
  if (now === before) return null;
  return <div className={`group-label attention-group ${now === "Overdue" ? "alert" : now === "Today" ? "warn" : ""}`} data-for={thread.id}>{now}</div>;
}

// Reader: why this conversation needs you, the facts, and the next step.
export function ActionBar({ model, s, thread }: { model: MailController; s: Snapshot; thread: MailThread }) {
  const insight = s.insights[insightId(thread)];
  if (!insight) return null;
  const f = insight.facts || {};
  const facts: string[] = [];
  if (f.amount) facts.push(formatMoney(f.amount, f.currency));
  if (insight.due) facts.push(`${insight.urgency === "overdue" ? "Was due" : "Due"} ${relativeDay(insight.due)}`);
  if (f.renewsOn) facts.push(`Renews ${relativeDay(f.renewsOn)}`);
  if (f.trialEndsOn) facts.push(`Trial ends ${relativeDay(f.trialEndsOn)}`);
  if (f.priceChange) facts.push(`Price ${f.priceChange}`);
  if (f.trip?.from && f.trip?.to) facts.push(`${f.trip.from} → ${f.trip.to}${f.trip.departs ? ` · ${relativeDay(f.trip.departs)}` : ""}`);
  if (f.trip?.confirmation) facts.push(`Code ${f.trip.confirmation}`);
  if (f.package?.status) facts.push(f.package.status.replaceAll("_", " "));
  if (!insight.needsAction && !facts.length) return null;
  const run = (fn: () => unknown) => () => void model.run(fn);
  const primary =
    insight.actionKind === "reply" ? (
      <button className="primary small" onClick={run(() => model.reply())}>Reply <kbd>R</kbd></button>
    ) : insight.actionKind === "rsvp" || insight.actionKind === "schedule" ? (
      <button className="primary small" onClick={run(() => model.openCalendar(undefined, "day"))}>Open calendar</button>
    ) : null;
  return (
    <div className={`action-bar ${insight.needsAction ? insight.urgency || "" : "info"}`} role="note">
      <div className="action-bar-main">
        {insight.needsAction ? <WarningCircle weight="fill" /> : <CategoryIcon category={insight.category} />}
        <div>
          <strong>{insight.needsAction ? insight.reason || "Needs your action" : CATEGORY_NAME[insight.category as keyof typeof CATEGORY_NAME]}</strong>
          {facts.length > 0 && <span>{facts.join(" · ")}</span>}
        </div>
      </div>
      {insight.needsAction && (
        <div className="action-bar-actions">
          {primary}
          <button className="small" onClick={run(() => model.mutate("done"))}>Done <kbd>E</kbd></button>
          <button className="small ghost" onClick={run(() => model.notAction(thread))} title="Remove from Needs action">
            Not an action
          </button>
        </div>
      )}
    </div>
  );
}
