"use client";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  List,
  ArrowClockwise,
  PencilLine,
  MagnifyingGlass,
  X,
  Check,
  Clock,
  Tag,
  Trash,
  SquaresFour,
  CaretDown,
  CaretUp,
  ArrowLeft,
  GearSix,
  WarningCircle,
  CheckCircle,
  CheckSquare,
  Square,
  Paperclip,
  Star,
  EnvelopeSimple,
  DotsThree,
  ArrowBendUpLeft,
  ArrowBendDoubleUpLeft,
  ArrowBendUpRight,
  File,
  DownloadSimple,
  ArrowSquareOut,
  TextAlignLeft,
  CloudArrowUp,
  ArrowUpRight,
  Users,
  Command as CommandIcon,
  Keyboard,
  Tray,
  FileText,
  PaperPlaneTilt,
  Alarm,
  SpeakerSlash,
  Prohibit,
  Envelope,
  Plus,
  CaretRight,
  Columns,
  PlusCircle,
  UsersThree,
  Folder,
  Sparkle,
} from "@phosphor-icons/react";
const Icons = {
  Sparkle,
  List,
  ArrowClockwise,
  PencilLine,
  MagnifyingGlass,
  X,
  Check,
  Clock,
  Tag,
  Trash,
  SquaresFour,
  CaretDown,
  CaretUp,
  ArrowLeft,
  GearSix,
  WarningCircle,
  CheckCircle,
  CheckSquare,
  Square,
  Paperclip,
  Star,
  EnvelopeSimple,
  DotsThree,
  ArrowBendUpLeft,
  ArrowBendDoubleUpLeft,
  ArrowBendUpRight,
  File,
  DownloadSimple,
  ArrowSquareOut,
  TextAlignLeft,
  CloudArrowUp,
  ArrowUpRight,
  Users,
  Command: CommandIcon,
  Keyboard,
  Tray,
  FileText,
  PaperPlaneTilt,
  Alarm,
  SpeakerSlash,
  Prohibit,
  Envelope,
  Plus,
  CaretRight,
  Columns,
  PlusCircle,
  UsersThree,
  Folder,
};
import DOMPurify from "dompurify";
import { CalendarPanel, CalendarDeleteConfirm, dayKey } from "./calendar";
import { visibleLabel, labelName } from "./label-name";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogClose,
} from "@/components/ui/dialog";
import {
  Command,
  CommandInput,
  CommandList,
  CommandGroup,
  CommandItem,
  CommandEmpty,
  CommandShortcut,
} from "@/components/ui/command";
import {
  Sidebar,
  ListHeader,
  AttentionStrip,
  AccountMark,
  LabelPills,
  DueChip,
  ReasonLine,
  GroupLabel,
  ActionBar,
} from "./redesign";
import { insightId, isInsightView } from "./views";
import { InsightView, ViewPicker } from "./insight-views";
import type { ViewKind } from "./views";
import { ThreadAssist, ComposeAssist } from "./ai-assist";
import { ClassifierBuilder } from "./classifier-builder";
import { MailController, type Snapshot } from "./controller";
import { MessageBody } from "./message-body";
import { RichEditor } from "./rich-editor";
import { TeamPanel } from "./team-panel";
import { useMailShortcuts, shortcutGroups } from "./shortcuts";
import type { MailMessage, MailThread, MailBootstrap } from "./types";
type IconName = keyof typeof Icons;
function Icon({ name }: { name: IconName }) {
  const Glyph = Icons[name] as typeof Icons.List;
  return <Glyph aria-hidden="true" />;
}
function IconButton({
  icon,
  label,
  onClick,
  disabled = false,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon name={icon} />
    </button>
  );
}
const date = (n: number, full = false) =>
  new Intl.DateTimeFormat(
    undefined,
    full
      ? { dateStyle: "medium", timeStyle: "short" }
      : Date.now() - n < 86400000
        ? { hour: "numeric", minute: "2-digit" }
        : { month: "short", day: "numeric" },
  ).format(n);
const initials = (name = "") =>
  name
    .split(/[\s@]+/)
    .slice(0, 2)
    .map((x) => x[0] || "")
    .join("")
    .toUpperCase();
function group(n: number) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.floor((+today - n) / 86400000);
  return days < 0
    ? "Today"
    : days === 0
      ? "Yesterday"
      : days < 6
        ? "Last 7 days"
        : days < 30
          ? "Earlier this month"
          : new Intl.DateTimeFormat(undefined, {
              month: "long",
              year: "numeric",
            }).format(n);
}
export function MailWorkspace({ initial }: { initial?: MailBootstrap }) {
  const [model] = useState(() => new MailController(undefined, initial)),
    s = useSyncExternalStore(
      model.subscribe,
      model.getSnapshot,
      model.getSnapshot,
    );
  useEffect(() => {
    model.start();
    return () => model.stop();
  }, [model]);
  useEffect(() => {
    if (s.state) {
      document.documentElement.dataset.theme = s.state.settings.theme;
      document.documentElement.classList.toggle(
        "dark",
        s.state.settings.theme === "dark",
      );
    }
  }, [s.state?.settings.theme]);
  useMailShortcuts(model);
  useEffect(() => {
    document
      .querySelector(".message-row.selected")
      ?.scrollIntoView({ block: "nearest" });
  }, [s.selected, s.thread?.id, s.view]);
  const run = (f: () => unknown) => () => void model.run(f),
    account = model.account;
  if (!s.state)
    return (
      <div id="app">
        <div className="boot">
          {s.error || "Opening Simplehuman…"}
          {s.error && (
            <button onClick={run(() => model.boot())}>Try again</button>
          )}
        </div>
      </div>
    );
  if (!account)
    return (
      <div id="app">
        <div className="boot">
          <p>No Gmail account connected.</p>
          <a href="/api/gmail/connect">Add Gmail account</a>
          {!!s.state.cleanupPending && <p>Removing saved account data…</p>}
        </div>
      </div>
    );
  return (
    <>
      <div id="app" aria-busy={s.loading} data-renderer="react">
        <main
          className={`shell ${s.thread || s.draft ? "focused" : ""} ${s.nav ? "nav-open" : ""} ${(s.view.startsWith("v:") || s.view === "Views") && !s.thread && !s.draft ? "wide" : ""}`}
        >
          <Sidebar model={model} s={s} />
          <section className="main-pane" data-focus-zone="mail">
            {s.draft && !s.inline ? (
              <Composer model={model} s={s} />
            ) : s.thread ? (
              <Reader model={model} s={s} />
            ) : s.view.startsWith("v:") ? (
              <InsightView model={model} s={s} kind={s.view.slice(2) as ViewKind} />
            ) : s.view === "Views" ? (
              <ViewPicker model={model} s={s} />
            ) : (
              <Inbox model={model} s={s} />
            )}
          </section>
          {s.calendar ? (
            <CalendarPanel model={model} s={s} />
          ) : (s.view.startsWith("v:") || s.view === "Views") && !s.thread && !s.draft ? null : (
            <Context model={model} s={s} />
          )}
        </main>
        {s.nav && (
          <button
            className="nav-scrim"
            aria-label="Close navigation"
            onClick={() => model.patch({ nav: false })}
          />
        )}
        {s.recovery.length > 0 && !s.draft && (
          <div className="recovery-banner" role="status">
            <span>An unsaved draft is stored on this device.</span>
            <button onClick={run(() => model.recover(s.recovery[0]))}>
              Recover draft
            </button>
            <button onClick={() => model.patch({ recovery: [] })}>Later</button>
          </div>
        )}
        {s.state.platform.fixture && (
          <div className="local-audit-badge">
            Private local copy · Gmail is not connected
          </div>
        )}
      </div>
      <MailModal model={model} s={s} />
      <div id="toasts" aria-live="polite">
        {s.syncStatus && (
          <div className="mail-sync-status" role="status">
            {s.syncStatus}
          </div>
        )}
        {s.notice.map((n) => (
          <div className="toast" key={n.id}>
            <span>{n.text}</span>
            {n.undo && (
              <button
                onClick={run(async () => {
                  await n.undo!();
                  model.dismiss(n.id);
                })}
              >
                UNDO
              </button>
            )}
            <button
              aria-label="Dismiss notification"
              onClick={() => model.dismiss(n.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
function Inbox({ model, s }: { model: MailController; s: Snapshot }) {
  const run = (f: () => unknown) => () => void model.run(f),
    state = s.state!,
    special = !state.splits.some((x) => x.id === s.view);
  let last = "";
  return (
    <>
      <ListHeader
        model={model}
        s={s}
        actions={
          <>
            {s.loading ? (
              <span className="spinner" aria-label="Loading" />
            ) : (
              <IconButton
                icon="ArrowClockwise"
                label="Refresh inbox"
                onClick={run(() => model.refresh())}
              />
            )}
            <IconButton
              icon="PencilLine"
              label="Compose (C)"
              onClick={() => model.compose()}
            />
          </>
        }
      />
      {s.view === "Search" && (
        <form
          className="search-bar"
          id="search-form"
          onSubmit={(e) => {
            e.preventDefault();
            void model.run(() => model.search(s.query));
          }}
        >
          <Icon name="MagnifyingGlass" />
          <input
            id="search-input"
            autoFocus
            aria-label="Search mail"
            placeholder="Search mail — from:, subject:, is:unread…"
            value={s.query}
            onChange={(e) => model.patch({ query: e.target.value }, false)}
          />
          <button>Search</button>
          <IconButton
            icon="X"
            label="Close search"
            onClick={run(() => model.back())}
          />
        </form>
      )}
      {s.selection.size > 0 && (
        <div className="selection-bar">
          <span>{s.selection.size} selected</span>
          <IconButton
            icon="Check"
            label="Mark selected done"
            onClick={run(() => model.mutate("done"))}
          />
          <IconButton
            icon="Clock"
            label="Remind selected"
            onClick={() =>
              model.modal({ type: "time", mode: "snooze", ids: model.ids() })
            }
          />
          <IconButton
            icon="Tag"
            label="Label selected"
            onClick={() => model.modal({ type: "labels" })}
          />
          <IconButton
            icon="Trash"
            label="Move selected to trash"
            onClick={run(() => model.mutate("trash"))}
          />
          <button onClick={() => model.patch({ selection: new Set() })}>
            Clear
          </button>
        </div>
      )}
      <div className="message-list" role="list" aria-label="Conversations">
        <AttentionStrip model={model} s={s} />
        {s.error ? (
          <div className="error-state">
            <Icon name="WarningCircle" />
            <h2>Couldn’t load mail</h2>
            <p>{s.error}</p>
            <button className="primary" onClick={run(() => model.load())}>
              Try again
            </button>
            <button onClick={() => model.modal({ type: "accounts" })}>
              Manage accounts
            </button>
          </div>
        ) : s.view === "Drafts" ? (
          <>
            <div className="list-caption">
              Drafts in your workspace and in Gmail
            </div>
            {s.drafts.map((d) => (
              <button
                className="draft-row"
                key={d.id}
                onClick={() => model.compose(d)}
              >
                <span className="draft-tag">Draft</span>
                <strong>{d.to || "No recipient"}</strong>
                <span>{d.subject || "(no subject)"}</span>
                <small>{d.gmailDraftId ? "Gmail" : "Workspace"}</small>
                <time>{date(d.updated || Date.now())}</time>
              </button>
            ))}
            {!s.drafts.length && (
              <Empty loading={s.loading} title="No unfinished thoughts." />
            )}
          </>
        ) : ["Scheduled", "Reminders"].includes(s.view) ? (
          <>
            <p className="list-caption">
              Scheduled actions run on the server, even when this app is closed.
            </p>
            {state.jobs
              .filter(
                (j) =>
                  j.accountId === model.account?.id &&
                  j.type === (s.view === "Scheduled" ? "send" : "snooze") &&
                  (!["done", "sent", "cancelled"].includes(j.status) ||
                    j.reminderRetry),
              )
              .map((j) => (
                <div className="job-row" key={j.id}>
                  <div>
                    <Icon name="Clock" />
                    <strong>{j.subject}</strong>
                    <small>{j.to}</small>
                    {j.condition && (
                      <small>
                        {j.condition === "no_reply"
                          ? "If no reply"
                          : "Regardless"}
                      </small>
                    )}
                  </div>
                  <span>{j.error || date(j.when, true)}</span>
                  <button
                    onClick={run(async () => {
                      if (j.reminderRetry)
                        await model.call("RETRY_REMINDER", { jobId: j.id });
                      else
                        model.patch({
                          state: await model.call("CANCEL_JOB", {
                            jobId: j.id,
                          }),
                        });
                      await model.load(false, true);
                    })}
                  >
                    {j.reminderRetry
                      ? "Retry reminder"
                      : j.type === "send"
                        ? "Cancel & edit"
                        : "Return to inbox"}
                  </button>
                </div>
              ))}
          </>
        ) : s.view === "Snippets" ? (
          <>
            <div className="list-caption">
              Private snippets
              <button
                className="text-button"
                onClick={() => model.modal({ type: "snippet-edit" })}
              >
                New private snippet
              </button>
            </div>
            {state.snippets.map((n) => (
              <div className="snippet-row" key={n.id}>
                <button
                  onClick={() =>
                    model.modal({ type: "snippet-edit", value: n })
                  }
                >
                  <strong>{n.name}</strong>
                  <span>{n.body}</span>
                </button>
                <IconButton
                  icon="Trash"
                  label="Delete snippet"
                  onClick={run(async () =>
                    model.patch({
                      state: await model.call("SNIPPET_DELETE", { id: n.id }),
                    }),
                  )}
                />
              </div>
            ))}
          </>
        ) : s.threads.length ? (
          s.threads.map((t, i) => {
            const day = group(t.date),
              heading = s.view !== "Needs action" && day !== last && day !== "Today";
            last = day;
            return (
              <div key={`${t.accountId}:${t.id}`}>
                {heading && <div className="group-label">{day}</div>}
                <GroupLabel
                  view={s.view}
                  thread={t}
                  insight={s.insights[insightId(t)]}
                  prev={i ? s.insights[insightId(s.threads[i - 1])] : undefined}
                />
                <ThreadRow model={model} s={s} thread={t} index={i} />
              </div>
            );
          })
        ) : (
          <Empty
            loading={s.loading || (s.refining && isInsightView(s.view))}
            title={
              s.view === "Search"
                ? "No conversations found"
                : s.view === "Needs action"
                  ? "Nothing needs you right now."
                  : s.filters.length
                    ? "Nothing matches these filters."
                    : "A little room to breathe."
            }
          />
        )}
        {s.nextPage && (
          <button className="load-more" onClick={run(() => model.load(true))}>
            Load more conversations
          </button>
        )}
      </div>
      <footer className="inbox-footer">
        <span className="footer-count">
          {s.threads.length
            ? `${s.threads.length}${s.nextPage ? "+" : ""} conversation${s.threads.length === 1 ? "" : "s"}`
            : ""}
        </span>
      </footer>
    </>
  );
}
function Empty({ loading, title }: { loading: boolean; title: string }) {
  return (
    <div className="empty">
      {loading ? (
        <>
          <span className="spinner" />
          <p>Getting and sorting your conversations…</p>
        </>
      ) : (
        <>
          <Icon name="CheckCircle" />
          <h1>{title}</h1>
          <p>
            {title === "No conversations found"
              ? "Try a different search or another account."
              : "You’re all done here. Enjoy the quiet."}
          </p>
        </>
      )}
    </div>
  );
}
function ThreadRow({
  model,
  s,
  thread: t,
  index: i,
}: {
  model: MailController;
  s: Snapshot;
  thread: MailThread;
  index: number;
}) {
  const m = t.messages.at(-1),
    run = (f: () => unknown) => () => void model.run(f),
    insight = s.insights[insightId(t)],
    attention = s.view === "Needs action",
    showAccount = s.scope === "all" && (s.state?.accounts.length || 0) > 1,
    // Visual weight follows importance: what matters is taller and stronger,
    // bulk mail that needs nothing is compact and quiet.
    tier = attention
      ? ""
      : insight?.needsAction || (insight?.important && ["person", "work", "security"].includes(insight.category))
        ? "tier-high"
        : insight && ["promotion", "newsletter", "social", "notification"].includes(insight.category)
          ? "tier-low"
          : "",
    code = insight?.facts?.code && Date.now() - t.date < 86400000 ? insight.facts.code : "";
  return (
    <div
      className={`message-row ${i === s.selected ? "selected" : ""} ${t.labels.includes("UNREAD") ? "unread" : ""} ${attention ? "two-line" : ""} ${tier}`}
      role="listitem"
      data-thread={t.id}
      onMouseMove={() => model.patch({ selected: i })}
    >
      <button
        className={`select-box ${s.selection.has(t.id) ? "checked" : ""}`}
        aria-label={`Select ${t.subject}`}
        aria-pressed={s.selection.has(t.id)}
        onClick={() => model.select(t.id)}
      >
        <Icon name={s.selection.has(t.id) ? "CheckSquare" : "Square"} />
      </button>
      <button
        className="row-open"
        data-id={t.id}
        onClick={run(() => model.open(t.id))}
      >
        <span className="sender">
          <span
            className={`unread-dot ${t.labels.includes("UNREAD") ? "on" : ""}`}
          />
          {showAccount && <AccountMark s={s} id={t.accountId} />}
          <span className="sender-name">{m?.from.name || m?.from.email}</span>
          {t.messages.length > 1 && <small>{t.messages.length}</small>}
        </span>
        <span className="message-copy">
          <span className="copy-line">
            <strong>{t.subject || "(no subject)"}</strong>
            {!attention && <span>{t.snippet}</span>}
          </span>
          {attention && <ReasonLine insight={insight} />}
        </span>
        {code && (
          <span
            role="button"
            tabIndex={0}
            className="code-chip row-code"
            title="Copy code"
            onClick={(e) => {
              e.stopPropagation();
              void navigator.clipboard?.writeText(code).then(() => model.toast("Code copied"));
            }}
          >
            {code}
          </span>
        )}
        <LabelPills s={s} insight={insight} />
        {(attention || insight?.urgency === "overdue" || insight?.urgency === "today") && (
          <DueChip insight={insight} />
        )}
        <span className="row-meta">
          {t.messages.some((m) => m.attachments.length > 0) && (
            <Icon name="Paperclip" />
          )}
          {t.labels.includes("STARRED") && <Icon name="Star" />}
          <time>{date(t.date)}</time>
        </span>
      </button>
      <div className="row-actions">
        <IconButton
          icon="Check"
          label="Mark done (E)"
          onClick={run(() => model.mutate("done", t.id))}
        />
        <IconButton
          icon="Clock"
          label="Remind me (H)"
          onClick={() =>
            model.modal({ type: "time", mode: "snooze", ids: [t.id] })
          }
        />
        <IconButton
          icon="Star"
          label="Star (S)"
          onClick={run(() => model.mutate("star", t.id))}
        />
      </div>
    </div>
  );
}
function Reader({ model, s }: { model: MailController; s: Snapshot }) {
  const t = s.thread!,
    scroll = useRef<HTMLDivElement>(null),
    run = (f: () => unknown) => () => void model.run(f);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const pane = scroll.current;
      const latest = pane?.querySelector<HTMLElement>(
        ".email-card:last-of-type",
      );
      if (pane && latest && t.messages.length > 1)
        pane.scrollTop +=
          latest.getBoundingClientRect().top -
          pane.getBoundingClientRect().top -
          16;
    });
    return () => cancelAnimationFrame(frame);
  }, [t.id]);
  return (
    <>
      <header className="thread-header conversation-header">
        <div className="thread-nav">
          <IconButton
            icon="ArrowLeft"
            label="Back (Esc)"
            onClick={run(() => model.back())}
          />
          <IconButton
            icon="CaretUp"
            label="Previous (K)"
            disabled={!s.threads.length}
            onClick={run(() => model.move(-1))}
          />
          <IconButton
            icon="CaretDown"
            label="Next (J)"
            disabled={!s.threads.length}
            onClick={run(() => model.move(1))}
          />
        </div>
        <h1>
          {(s.state?.accounts.length || 0) > 1 && (
            <AccountMark s={s} id={t.accountId} size="md" decorative />
          )}
          {t.subject || "(no subject)"}
        </h1>
        <div className="thread-toolbar">
          <button
            className="text-button"
            onClick={() => model.modal({ type: "share" })}
          >
            Share
          </button>
          <IconButton
            icon="EnvelopeSimple"
            label="Toggle unread (U)"
            onClick={run(() => model.mutate("unread"))}
          />
          <IconButton
            icon="Check"
            label="Mark done (E)"
            onClick={run(() => model.mutate("done"))}
          />
          <IconButton
            icon="Clock"
            label="Remind me (H)"
            onClick={() =>
              model.modal({ type: "time", mode: "snooze", ids: [t.id] })
            }
          />
          <IconButton
            icon="Tag"
            label="Label (L)"
            onClick={() => model.modal({ type: "labels" })}
          />
          <IconButton
            icon="Star"
            label="Star (S)"
            onClick={run(() => model.mutate("star"))}
          />
          <IconButton
            icon="DotsThree"
            label="More actions"
            onClick={() => model.modal({ type: "thread-menu" })}
          />
        </div>
      </header>
      <ActionBar model={model} s={s} thread={t} />
      <div className="thread-scroll" ref={scroll}>
        <ThreadAssist model={model} s={s} thread={t} />
        {t.messages.map((m, i) => (
          <Message
            key={m.id}
            message={m}
            model={model}
            last={i === t.messages.length - 1}
          />
        ))}
        {s.inline && s.draft ? (
          <Composer model={model} s={s} inline />
        ) : (
          <div className="reply-choices">
            <button onClick={run(() => model.reply())}>
              <Icon name="ArrowBendUpLeft" /> Reply <kbd>R</kbd>
            </button>
            <button onClick={run(() => model.reply("all"))}>
              <Icon name="ArrowBendDoubleUpLeft" /> Reply all <kbd>Enter</kbd>
            </button>
            <button onClick={run(() => model.reply("forward"))}>
              <Icon name="ArrowBendUpRight" /> Forward <kbd>F</kbd>
            </button>
          </div>
        )}
        <div className="thread-collaboration">
          <button onClick={() => model.modal({ type: "share" })}>
            @mention anyone and share conversation
          </button>
        </div>
      </div>

    </>
  );
}
function Message({
  message: m,
  model,
  last,
}: {
  message: MailMessage;
  model: MailController;
  last: boolean;
}) {
  const [expanded, setExpanded] = useState(last);
  return (
    <article
      className={`email-card ${expanded ? "" : "collapsed"}`}
      data-message-id={m.id}
    >
      <header>
        <button
          className="message-expand"
          aria-label={expanded ? "Collapse message" : "Expand message"}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <strong>{m.from.name || m.from.email}</strong>
          <span className="mail-to"> to {m.to}</span>
        </button>
        <time>{date(m.date, true)}</time>
      </header>
      {expanded ? (
        <>
          <details className="email-details">
            <summary>Details</summary>
            <div>From: {m.from.email}</div>
            <div>To: {m.to}</div>
            {m.cc && <div>Cc: {m.cc}</div>}
            <div>Date: {date(m.date, true)}</div>
          </details>
          <div className="email-body">
            <MessageBody
              message={m}
              rpc={model.call}
              onDate={(stamp) =>
                void model.run(() =>
                  model.openCalendar(dayKey(new Date(stamp)), "day"),
                )
              }
            />
          </div>
          <div className="attachments">
            {m.attachments
              .filter((f) => !f.inline)
              .map((f, i) => (
                <button
                  key={i}
                  className="attachment"
                  onClick={() => void model.run(() => model.download(m.id, f))}
                >
                  <Icon name="File" />
                  <span>
                    {f.filename}
                    <small>{Math.max(1, Math.round(f.size / 1024))} KB</small>
                  </span>
                  <Icon name="DownloadSimple" />
                </button>
              ))}
          </div>
        </>
      ) : (
        <div className="collapsed-preview">
          {m.text.slice(0, 160) || "Formatted message"}
        </div>
      )}
    </article>
  );
}
function Composer({
  model,
  s,
  inline = false,
}: {
  model: MailController;
  s: Snapshot;
  inline?: boolean;
}) {
  const d = s.draft!,
    picker = useRef<HTMLInputElement>(null),
    [revision, setRevision] = useState(0),
    [expanded, setExpanded] = useState(!inline),
    // Cc and Bcc stay out of the way until they are asked for or have addresses.
    [copies, setCopies] = useState(!!(d.cc || d.bcc)),
    [more, setMore] = useState(false),
    [focusField, setFocusField] = useState(""),
    run = (f: () => unknown) => () => void model.run(f);
  useEffect(() => {
    const field = document.getElementById(d.to ? "compose-body" : "compose-to");
    field?.focus();
  }, [d.id]);
  useEffect(() => {
    const focus = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; field: string }>)
        .detail;
      if (detail?.id !== d.id) return;
      setExpanded(true);
      setCopies(true);
      setFocusField(detail.field);
    };
    window.addEventListener("simplehuman:compose-focus", focus);
    return () => window.removeEventListener("simplehuman:compose-focus", focus);
  }, [d.id]);
  useEffect(() => {
    const replaced = () => setRevision((r) => r + 1);
    window.addEventListener("simplehuman:draft-replaced", replaced);
    return () => window.removeEventListener("simplehuman:draft-replaced", replaced);
  }, []);
  useEffect(() => {
    if (!focusField) return;
    document.getElementById(focusField)?.focus();
    setFocusField("");
  }, [expanded, focusField]);
  const form = (
    <>
      <form
        id="compose-form"
        className={`compose-card ${inline ? "inline-reply" : ""}`}
        onSubmit={(e) => {
          e.preventDefault();
          void model.run(() => model.send());
        }}
      >
        {inline && (
          <header className="inline-reply-header">
            <span>Me to {d.to}</span>
            <span className="draft-status">{s.status}</span>
            <IconButton
              icon="ArrowSquareOut"
              label="Expand reply (⌘ Shift P)"
              onClick={() => model.patch({ inline: false })}
            />
          </header>
        )}
        {!inline && (s.state?.accounts.length || 0) > 1 && (
          <div className="compose-field">
            <label htmlFor="compose-from">From</label>
            {!d.threadId && !d.gmailDraftId ? (
              <select
                id="compose-from"
                value={d.accountId}
                onChange={(e) => void model.run(() => model.setFrom(e.target.value))}
                aria-label="Send from"
              >
                {s.state!.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.email}
                  </option>
                ))}
              </select>
            ) : (
              <span className="compose-from">
                {s.state?.accounts.find((a) => a.id === d.accountId)?.email || model.account?.email}
              </span>
            )}
          </div>
        )}
        {(["to", "cc", "bcc"] as const)
          .filter((k) => k === "to" || d[k] || (inline ? expanded : copies))
          .map((field) => (
            <div className="compose-field" key={field}>
              <label htmlFor={`compose-${field}`}>
                {field === "to" ? "To" : field === "cc" ? "Cc" : "Bcc"}
              </label>
              <input
                id={`compose-${field}`}
                name={field}
                aria-label={
                  field === "to" ? "To" : field === "cc" ? "Cc" : "Bcc"
                }
                value={d[field]}
                onChange={(e) => model.edit({ [field]: e.target.value })}
                autoComplete="off"
              />
              {field === "to" && inline && (
                <button
                  type="button"
                  aria-label="Show Cc and Bcc"
                  onClick={() => setExpanded(!expanded)}
                >
                  <Icon name="CaretDown" />
                </button>
              )}
              {field === "to" && !inline && !copies && !d.cc && !d.bcc && (
                <button
                  type="button"
                  className="copies-button"
                  onClick={() => {
                    setCopies(true);
                    setFocusField("compose-cc");
                  }}
                >
                  Cc Bcc
                </button>
              )}
            </div>
          ))}
        {(!inline || expanded) && (
          <input
            id="compose-subject"
            className="compose-subject"
            aria-label="Subject"
            placeholder="Subject"
            value={d.subject}
            onChange={(e) => model.edit({ subject: e.target.value })}
          />
        )}
        <RichEditor
          key={`${d.id}:${revision}`}
          draft={d}
          onChange={(v) => model.edit(v)}
        />
        <ComposeAssist
          model={model}
          s={s}
          onReplace={(text) => {
            model.edit({ body: text, html: "" });
            setRevision((r) => r + 1);
          }}
        />
        <div className="compose-attachments">
          {d.attachments.map((f, i) => (
            <span className="file-chip" key={i}>
              <Icon name="Paperclip" />
              {f.filename}
              <button
                type="button"
                aria-label={`Remove ${f.filename}`}
                onClick={() =>
                  model.edit({
                    attachments: d.attachments.filter((_, j) => j !== i),
                  })
                }
              >
                <Icon name="X" />
              </button>
            </span>
          ))}
        </div>
        <footer className="compose-footer">
          <button className="send-button" type="submit" disabled={s.busy}>
            {model.account?.demo ? "Send in demo" : "Send"}
          </button>
          <button
            type="button"
            className="small ghost"
            onClick={() => model.modal({ type: "time", mode: "send" })}
          >
            Send later
          </button>
          <button
            type="button"
            className="small ghost"
            onClick={() =>
              model.modal({
                type: "time",
                mode: "followup",
                condition: d.remindCondition || "no_reply",
              })
            }
          >
            {d.remindAt ? `Remind ${date(d.remindAt)}` : "Remind me"}
          </button>
          <div className="compose-tools">
            <IconButton
              icon="Paperclip"
              label="Attach files"
              onClick={() => picker.current?.click()}
            />
            <IconButton
              icon="TextAlignLeft"
              label="Use snippet (⌘ ;)"
              onClick={() => model.modal({ type: "snippet-picker" })}
            />
            <div className="ai-menu-wrap">
              <button
                type="button"
                className="icon-button"
                aria-label="More draft actions"
                title="More draft actions"
                aria-expanded={more}
                onClick={() => setMore(!more)}
                onBlur={(e) => {
                  if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) setMore(false);
                }}
              >
                <Icon name="DotsThree" />
              </button>
              {more && (
                <div className="ai-menu up-right" role="menu">
                  {/* On phones the footer keeps only Send; the timing actions move here. */}
                  <button
                    type="button"
                    role="menuitem"
                    className="phone-only"
                    onClick={() => {
                      setMore(false);
                      model.modal({ type: "time", mode: "send" });
                    }}
                  >
                    Send later
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="phone-only"
                    onClick={() => {
                      setMore(false);
                      model.modal({ type: "time", mode: "followup", condition: d.remindCondition || "no_reply" });
                    }}
                  >
                    {d.remindAt ? `Remind ${date(d.remindAt)}` : "Remind me"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMore(false);
                      model.modal({ type: "share-draft" });
                    }}
                  >
                    Share draft
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMore(false);
                      void model.run(async () => {
                        await model.save();
                        model.patch({
                          draft: await model.call("SYNC_DRAFT", { draftId: d.id }),
                          status: "Saved to Gmail",
                        });
                      });
                    }}
                  >
                    Save draft to Gmail
                  </button>
                </div>
              )}
            </div>
            <IconButton
              icon="Trash"
              label="Discard draft"
              onClick={() =>
                model.modal({
                  type: "confirm",
                  title: "Discard this draft?",
                  run: () => model.discard(),
                })
              }
            />
            {inline && (
              <IconButton
                icon="X"
                label="Save and close reply"
                onClick={run(() => model.closeDraft())}
              />
            )}
          </div>
        </footer>
        <input
          type="file"
          id="file-picker"
          ref={picker}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files)
              void model.run(() => model.files(e.target.files!));
            e.target.value = "";
          }}
        />
      </form>
    </>
  );
  return inline ? (
    form
  ) : (
    <>
      <header className="thread-header">
        <h1>{d.forward ? "Forward" : d.threadId ? "Reply" : "New message"}</h1>
        <div className="thread-toolbar">
          <span className="draft-status" role="status">
            {s.status}
          </span>
          <IconButton
            icon="X"
            label="Save and close"
            onClick={run(() => model.back())}
          />
        </div>
      </header>
      <div className="compose-scroll">
        {form}
      </div>
    </>
  );
}
function Context({ model, s }: { model: MailController; s: Snapshot }) {
  const from = s.thread?.messages.at(-1)?.from;
  return (
    <aside className="context-pane" data-focus-zone="context">
      {from ? (
        <>
          <div className="contact-head">
            <div className="contact-avatar">
              {initials(from.name || from.email)}
            </div>
            <h2 className="contact-name">{from.name || from.email}</h2>
          </div>
          <a className="contact-address" href={`mailto:${from.email}`}>
            {from.email}
          </a>
          <div className="aside-section">
            <Icon name="EnvelopeSimple" /> Mail
          </div>
          {s.threads
            .filter((t) => t.messages.some((m) => m.from.email === from.email))
            .slice(0, 5)
            .map((t) => (
              <button
                className="recent-item"
                key={t.id}
                onClick={() => void model.run(() => model.open(t.id))}
              >
                {t.subject}
              </button>
            ))}
          <div className="aside-section">Labels</div>
          <div className="thread-labels">
            {s
              .thread!.labels.filter(
                (l) =>
                  !["UNREAD", "INBOX", "SENT", "DRAFT"].includes(l) &&
                  visibleLabel({
                    name: s.labels.find((x) => x.id === l)?.name || l,
                  }),
              )
              .map((l) => (
                <span className="pill" key={l}>
                  {labelName(
                    s.labels.find((x) => x.id === l)?.name || l.toLowerCase(),
                  )}
                </span>
              ))}
          </div>
        </>
      ) : s.draft ? (
        <>
          <h2>Writing</h2>
          <div className="aside-section">Shortcuts</div>
          <dl className="tips">
            <dt>Send</dt>
            <dd>⌘ Enter</dd>
            <dt>Snippets</dt>
            <dd>⌘ ;</dd>
            <dt>Save & close</dt>
            <dd>Esc</dd>
          </dl>
          <div className="aside-section">Sending from</div>
          <p className="aside-copy">
            {s.state?.accounts.find((a) => a.id === s.draft?.accountId)?.email || model.account?.email}
          </p>
        </>
      ) : (
        <>
          <h2>Recent conversations</h2>
          {s.state!.settings.recent &&
            (s.state!.recent[model.account!.id] || []).map((r) => (
              <button
                className="recent-item"
                key={r.id}
                onClick={() => void model.run(() => model.open(r.id))}
              >
                <span>{r.sender}</span>
                <small>{r.subject}</small>
              </button>
            ))}
          {!(s.state!.recent[model.account!.id] || []).length && (
            <p className="aside-copy">
              Conversations you open will appear here.
            </p>
          )}
          {model.account?.demo && !s.state!.platform.fixture && (
            <div className="demo-note">
              <span className="pill">Demo workspace</span>
              <p>
                Make yourself at home.
                <br />
                Connect Gmail when you’re ready.
              </p>
              <button
                className="text-button"
                onClick={() => location.assign("/")}
              >
                Connect Gmail <Icon name="ArrowUpRight" />
              </button>
            </div>
          )}
        </>
      )}
      <footer className="aside-footer">
        <button
          className="aside-account"
          onClick={() => model.modal({ type: "accounts" })}
        >
          {model.account?.email}
        </button>
        <IconButton
          icon="Users"
          label="Team"
          onClick={() => model.modal({ type: "team" })}
        />
        <IconButton
          icon="Command"
          label="Commands (⌘K)"
          onClick={() => model.modal({ type: "palette" })}
        />
        <IconButton
          icon="Keyboard"
          label="Keyboard shortcuts"
          onClick={() => model.modal({ type: "shortcuts" })}
        />
        <IconButton
          icon="GearSix"
          label="Settings"
          onClick={() => model.modal({ type: "settings" })}
        />
      </footer>
    </aside>
  );
}
const folders: [IconName, string, string][] = [
  ["Tray", "Inbox", "G I"],
  ["Star", "Starred", "G S"],
  ["FileText", "Drafts", "G D"],
  ["PaperPlaneTilt", "Sent", "G T"],
  ["Check", "Done", "G E"],
  ["Clock", "Scheduled", ""],
  ["Alarm", "Reminders", "G H"],
  ["TextAlignLeft", "Snippets", "G ;"],
  ["SpeakerSlash", "Muted", "G M"],
  ["Prohibit", "Spam", "G !"],
  ["Trash", "Trash", "G #"],
  ["Envelope", "All", "G A"],
];
function Navigation({ model, s }: { model: MailController; s: Snapshot }) {
  return (
    <aside
      className="navigation"
      data-focus-zone="navigation"
      aria-label="Navigation"
    >
      <button
        className="nav-account"
        onClick={() => model.modal({ type: "accounts" })}
      >
        <span className="avatar">{initials(model.account?.name)}</span>
        <span>
          {model.account?.email}
          <small>Google account</small>
        </span>
        <Icon name="CaretRight" />
      </button>
      <button className="nav-compose" onClick={() => model.compose()}>
        <Icon name="PencilLine" /> Compose <kbd>C</kbd>
      </button>
      <nav>
        {folders.map(([icon, name, key]) => (
          <button
            className={`nav-item ${s.view === name || (name === "Inbox" && s.view === "Important") ? "active" : ""}`}
            key={name}
            onClick={() => void model.run(() => model.view(name))}
          >
            <Icon name={icon} />
            <span>{name === "All" ? "All mail" : name}</span>
            <kbd>{key}</kbd>
          </button>
        ))}
      </nav>
      <div className="nav-section">
        <span>Labels</span>
        <button
          aria-label="Create label"
          onClick={() => model.modal({ type: "label-new" })}
        >
          <Icon name="Plus" />
        </button>
      </div>
      {s.labels
        .filter((l) => l.type === "user" && visibleLabel(l))
        .map((l) => (
          <button
            className="nav-item"
            key={l.id}
            onClick={() => void model.run(() => model.view(`label:${l.name}`))}
          >
            <Icon name="Tag" />
            <span>{labelName(l.name)}</span>
          </button>
        ))}
      <div className="nav-bottom">
        <button
          className="nav-item"
          onClick={() => model.modal({ type: "splits" })}
        >
          <Icon name="Columns" />
          <span>Split inbox</span>
        </button>
        <button
          className="nav-item"
          onClick={() => model.modal({ type: "settings" })}
        >
          <Icon name="GearSix" />
          <span>Settings</span>
        </button>
        <button
          className="nav-item"
          onClick={() => model.modal({ type: "shortcuts" })}
        >
          <Icon name="Keyboard" />
          <span>Shortcuts</span>
          <kbd>?</kbd>
        </button>
      </div>
    </aside>
  );
}
const commandRows: (
  model: MailController,
) => { name: string; icon: IconName; key: string; run: () => unknown }[] = (
  m,
) => [
  { name: "Compose", icon: "PencilLine", key: "C", run: () => m.compose() },
  {
    name: "Go to Needs action",
    icon: "WarningCircle",
    key: "G N",
    run: () => m.view("Needs action"),
  },
  { name: "Go to Views", icon: "SquaresFour", key: "G V", run: () => m.view("Views") },
  ...(m.snapshot.state?.settings.views?.enabled || []).map((v) => ({
    name: `Open ${v[0].toUpperCase()}${v.slice(1)}`,
    icon: "SquaresFour" as IconName,
    key: "",
    run: () => m.view(`v:${v}`),
  })),
  { name: "All inboxes", icon: "Tray", key: "", run: () => m.setScope("all") },
  { name: "New label", icon: "Tag", key: "", run: () => m.modal({ type: "classifier" }) },
  {
    name: "Not an action",
    icon: "Check",
    key: "",
    run: () => {
      const t = m.snapshot.thread || m.snapshot.threads[m.snapshot.selected];
      if (t) return m.notAction(t);
    },
  },
  {
    name: m.snapshot.state?.settings.ai?.enabled ? "Turn AI off" : "Turn AI on",
    icon: "Sparkle",
    key: "",
    run: () => m.setAI(!m.snapshot.state?.settings.ai?.enabled),
  },
  { name: "Search", icon: "MagnifyingGlass", key: "/", run: () => m.search() },
  {
    name: "Open calendar day",
    icon: "Clock",
    key: "0",
    run: () => m.openCalendar(undefined, "day"),
  },
  {
    name: "Open calendar week",
    icon: "Clock",
    key: "0 0",
    run: () => m.openCalendar(undefined, "week"),
  },
  {
    name: "Mark as done",
    icon: "Check",
    key: "E",
    run: () => m.mutate("done"),
  },
  {
    name: "Remind me",
    icon: "Clock",
    key: "H",
    run: () => m.modal({ type: "time", mode: "snooze", ids: m.ids() }),
  },
  { name: "Star", icon: "Star", key: "S", run: () => m.mutate("star") },
  {
    name: "Move",
    icon: "Folder",
    key: "V",
    run: () => m.modal({ type: "move" }),
  },
  {
    name: "Label",
    icon: "Tag",
    key: "L",
    run: () => m.modal({ type: "labels" }),
  },
  {
    name: "Toggle unread",
    icon: "EnvelopeSimple",
    key: "U",
    run: () => m.mutate("unread"),
  },
  { name: "Reply", icon: "ArrowBendUpLeft", key: "R", run: () => m.reply() },
  {
    name: "Reply all",
    icon: "ArrowBendDoubleUpLeft",
    key: "Enter",
    run: () => m.reply("all"),
  },
  {
    name: "Forward",
    icon: "ArrowBendUpRight",
    key: "F",
    run: () => m.reply("forward"),
  },
  {
    name: "Switch account",
    icon: "Users",
    key: "Ctrl 1–9",
    run: () => m.modal({ type: "accounts" }),
  },
  {
    name: "Team",
    icon: "UsersThree",
    key: "",
    run: () => m.modal({ type: "team" }),
  },
  {
    name: "Settings",
    icon: "GearSix",
    key: "",
    run: () => m.modal({ type: "settings" }),
  },
  {
    name: "Split inbox",
    icon: "Columns",
    key: "",
    run: () => m.modal({ type: "splits" }),
  },
  {
    name: "Keyboard shortcuts",
    icon: "Keyboard",
    key: "?",
    run: () => m.modal({ type: "shortcuts" }),
  },
  ...folders.map(([icon, name, key]) => ({
    name: `Go to ${name === "All" ? "All mail" : name}`,
    icon,
    key,
    run: () => m.view(name),
  })),
];
function MailModal({ model, s }: { model: MailController; s: Snapshot }) {
  const modal = s.modal,
    state = s.state!,
    run = (f: () => unknown) => () => void model.run(f);
  if (!modal) return null;
  const form =
    (fn: (d: Record<string, string>) => Promise<unknown> | unknown) =>
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<
        string,
        string
      >;
      void model.run(() => fn(data));
    };
  let title = "",
    body: ReactNode = null,
    cls = "";
  switch (modal.type) {
    case "calendar-detail":
      title = modal.value.summary;
      body = (
        <div className="calendar-detail">
          <p>
            {modal.value.start.date ||
              new Date(modal.value.start.dateTime).toLocaleString()}{" "}
            —{" "}
            {modal.value.end.date ||
              new Date(modal.value.end.dateTime).toLocaleString()}
          </p>
          {modal.value.location && <p>{modal.value.location}</p>}
          {modal.value.editable !== false && (
            <div className="form-actions">
              <button onClick={() => model.calendarEdit(modal.value)}>
                Edit event
              </button>
              <button
                onClick={() =>
                  model.modal({ type: "calendar-delete", value: modal.value })
                }
              >
                Delete event
              </button>
            </div>
          )}
          {modal.value.recurringEventId && (
            <p>Changes apply to this occurrence.</p>
          )}
          {modal.value.description && (
            <div
              dangerouslySetInnerHTML={{
                __html: DOMPurify.sanitize(modal.value.description, {
                  ALLOWED_TAGS: [
                    "p",
                    "br",
                    "b",
                    "strong",
                    "em",
                    "i",
                    "ul",
                    "ol",
                    "li",
                  ],
                  ALLOWED_ATTR: [],
                }),
              }}
            />
          )}
        </div>
      );
      break;
    case "calendar-delete":
      title = "Delete event";
      body = <CalendarDeleteConfirm model={model} event={modal.value} />;
      break;
    case "calendar-discard":
      title = "Discard event changes?";
      body = (
        <div className="form-stack">
          <p>Your unsaved Calendar changes will be removed.</p>
          <div className="form-actions">
            <button onClick={() => model.modal(null)}>Keep editing</button>
            <button
              className="primary"
              onClick={run(async () => {
                await modal.run?.();
                model.modal(null);
              })}
            >
              Discard changes
            </button>
          </div>
        </div>
      );
      break;
    case "palette":
      title = "Commands";
      cls = "palette dark-dialog";
      body = (
        <Command>
          <CommandInput
            placeholder="Search commands"
            aria-label="Search commands"
          />
          <CommandList>
            <CommandEmpty>No commands found.</CommandEmpty>
            <CommandGroup>
              {commandRows(model).map((c) => (
                <CommandItem
                  key={c.name}
                  onSelect={() => {
                    model.modal(null);
                    void model.run(c.run);
                  }}
                >
                  <Icon name={c.icon} />
                  <span>{c.name}</span>
                  <CommandShortcut>{c.key}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          <footer className="palette-footer">
            ↑ ↓ navigate <span>Enter select</span> Esc close
          </footer>
        </Command>
      );
      break;
    case "accounts":
      title = "Accounts";
      cls = "dark-dialog";
      body = (
        <div className="account-list">
          {!!state.cleanupPending && (
            <p role="status">Removing saved account data…</p>
          )}
          {state.accounts.map((a) => (
            <div className="account-option" key={a.id}>
              <button
                data-action="switch"
                data-id={a.id}
                onClick={run(() => model.switch(a.id))}
              >
                <span className="avatar">{initials(a.name)}</span>
                <span>
                  {a.email}
                  <small>
                    {a.demo
                      ? "Demo workspace"
                      : a.status === "auth_required"
                        ? "Reconnect required"
                        : "Connected with Google"}
                  </small>
                </span>
                {a.id === model.account?.id && <Icon name="Check" />}
              </button>
              {!a.demo && (
                <button
                  className="text-button"
                  onClick={() => location.assign("/api/gmail/connect")}
                >
                  Reconnect
                </button>
              )}
              {!a.demo && (
                <button
                  className="text-button"
                  onClick={() => model.modal({ type: "disconnect", value: a })}
                >
                  Disconnect
                </button>
              )}
            </div>
          ))}
          {!state.platform.fixture && (
            <button
              className="add-account"
              onClick={() =>
                location.assign(
                  model.account?.demo ? "/" : "/api/gmail/connect",
                )
              }
            >
              <Icon name="PlusCircle" /> Add Gmail account
            </button>
          )}
          {!model.account?.demo && (
            <button
              className="text-button"
              onClick={run(async () => {
                await model.closeDraft();
                await model.call("SIGN_OUT");
              })}
            >
              Sign out of Simplehuman
            </button>
          )}
        </div>
      );
      break;
    case "disconnect":
      title = `Disconnect ${modal.value.email}?`;
      body = (
        <div className="form-stack">
          <p>
            This removes its saved drafts, files, history and shared copies from
            Simplehuman, and cancels queued work. Gmail mail, Gmail drafts and
            Calendar events stay as they are.
          </p>
          <div className="form-actions">
            <button
              disabled={s.busy}
              onClick={() => model.modal({ type: "accounts" })}
            >
              Cancel
            </button>
            <button
              className="primary"
              disabled={s.busy}
              onClick={run(() => model.disconnect(modal.value.id))}
            >
              {s.busy ? "Disconnecting…" : "Disconnect"}
            </button>
          </div>
        </div>
      );
      break;
    case "shortcuts":
      title = "Keyboard shortcuts";
      body = (
        <div className="shortcut-reference">
          {shortcutGroups.map((g) => (
            <section key={g.name}>
              <h3>{g.name}</h3>
              <div className="shortcut-grid">
                {g.rows.map(([name, key]) => (
                  <div className="shortcut-reference-row" key={name}>
                    <span>{name}</span>
                    <kbd>{key}</kbd>
                  </div>
                ))}
              </div>
            </section>
          ))}
          <p className="muted">
            Browser tab, window and zoom keys stay with your browser. AI is off.
          </p>
        </div>
      );
      break;
    case "thread-menu":
      title = "Conversation actions";
      cls = "dark-dialog";
      body = (
        <div className="menu-list">
          {(
            ["move", "unread", "spam", "trash", "mute", "important"] as const
          ).map((action) => (
            <button
              key={action}
              onClick={
                action === "move"
                  ? () => model.modal({ type: "move" })
                  : run(() => model.mutate(action))
              }
            >
              {
                {
                  move: "Move to…",
                  unread: "Toggle unread",
                  spam: "Move to spam",
                  trash: "Move to trash",
                  mute: "Mute",
                  important: "Toggle important",
                }[action]
              }
            </button>
          ))}
          <button
            onClick={() => {
              if (s.thread && !model.account?.demo)
                window.open(
                  `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(model.account!.email)}#all/${encodeURIComponent(s.thread.id)}`,
                  "_blank",
                  "noopener,noreferrer",
                );
            }}
          >
            Open in Gmail
          </button>
        </div>
      );
      break;
    case "labels":
    case "move":
    case "goto-label":
      title =
        modal.type === "move"
          ? "Move to…"
          : modal.type === "goto-label"
            ? "Go to label"
            : "Label as…";
      cls = "dark-dialog";
      body = (
        <div className="menu-list">
          {modal.type === "move" &&
            [
              ["INBOX", "Inbox"],
              ["__done", "Done"],
              ["SPAM", "Spam"],
              ["TRASH", "Trash"],
            ].map(([id, name]) => (
              <button
                key={id}
                onClick={run(() =>
                  model.mutate(
                    {
                      INBOX: "inbox",
                      __done: "done",
                      SPAM: "spam",
                      TRASH: "trash",
                    }[id]!,
                  ),
                )}
              >
                {name}
              </button>
            ))}
          {s.labels
            .filter((l) => l.type === "user" && visibleLabel(l))
            .map((l) => (
              <button
                key={l.id}
                onClick={run(() =>
                  modal.type === "goto-label"
                    ? model.view(`label:${l.name}`)
                    : model.label(l.id, modal.type === "move"),
                )}
              >
                <Icon name="Tag" />
                <span>{labelName(l.name)}</span>
                {s.thread?.labels.includes(l.id) && <Icon name="Check" />}
              </button>
            ))}
          <button onClick={() => model.modal({ type: "label-new" })}>
            <Icon name="Plus" /> Create label
          </button>
        </div>
      );
      break;
    case "label-new":
      title = "Create label";
      body = (
        <form
          className="form-stack"
          onSubmit={form(async (d) => {
            await model.call("LABEL_CREATE", { name: d.name });
            model.modal(null);
            await model.load(false, true);
          })}
        >
          <label>
            Name
            <input autoFocus name="name" required maxLength={100} />
          </label>
          <button className="primary">Create label</button>
        </form>
      );
      break;
    case "time": {
      title = modal.mode === "send" ? "Send later" : "Remind me";
      cls = "dark-dialog";
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(9, 0, 0, 0);
      const local = (d: Date) =>
        new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      body = (
        <>
          {modal.mode !== "send" && (
            <div className="form-stack reminder-condition">
              <label>
                Return to inbox
                <select
                  aria-label="Reminder condition"
                  value={
                    modal.condition || s.draft?.remindCondition || "no_reply"
                  }
                  onChange={(e) =>
                    model.modal({
                      ...modal,
                      condition: e.target.value as "no_reply" | "always",
                    })
                  }
                >
                  <option value="no_reply">If no reply</option>
                  <option value="always">Regardless</option>
                </select>
              </label>
              {modal.mode === "followup" && (
                <p className="muted">
                  The reminder starts after this message is sent.
                </p>
              )}
            </div>
          )}
          <div className="menu-list">
            {[
              ["In one hour", Date.now() + 3600000],
              ["Tomorrow morning", +tomorrow],
            ].map(([label, n]) => (
              <button key={label} onClick={run(() => model.time(Number(n)))}>
                {label}
                <small>{date(Number(n), true)}</small>
              </button>
            ))}
          </div>
          <form
            className="form-stack"
            onSubmit={form((d) => model.time(+new Date(d.when)))}
          >
            <label>
              Pick a date and time
              <input
                autoFocus
                type="datetime-local"
                name="when"
                required
                min={local(new Date(Date.now() + 60000))}
                defaultValue={local(tomorrow)}
              />
            </label>
            <button className="primary">
              {modal.mode === "send" ? "Schedule message" : "Set reminder"}
            </button>
            {modal.mode === "followup" && s.draft?.remindAt && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  model.edit({
                    remindAt: undefined,
                    remindCondition: undefined,
                  });
                  model.modal(null);
                }}
              >
                Remove reminder
              </button>
            )}
            <p className="muted">
              Scheduled actions run on the server, even when this app is closed.
            </p>
          </form>
        </>
      );
      break;
    }
    case "confirm":
      title = modal.title || "Confirm";
      body = (
        <div className="form-stack">
          <p>
            This removes the draft from this workspace and Gmail if it was
            synced.
          </p>
          <div className="form-actions">
            <button onClick={() => model.modal(null)}>Cancel</button>
            <button
              className="primary"
              onClick={run(async () => {
                await modal.run?.();
                model.modal(null);
              })}
            >
              Discard
            </button>
          </div>
        </div>
      );
      break;
    case "settings":
      title = "Settings";
      body = (
        <div className="settings-body">
          <div className="settings-heading">My account</div>
          <button
            className="setting-link"
            onClick={() => model.modal({ type: "accounts" })}
          >
            Email accounts <Icon name="CaretRight" />
          </button>
          <button
            className="setting-link"
            onClick={() => model.modal({ type: "team" })}
          >
            Team <Icon name="CaretRight" />
          </button>
          <div className="settings-heading" id="settings-ai">
            Smart features
          </div>
          <div className="setting-block">
            <label className="setting-row">
              <span>
                AI help
                <small>
                  {state.platform.aiEnabled
                    ? "Sorts mail, finds what needs you, summarizes long threads and helps you write. When on, the sender, subject and short text of your emails go to OpenAI (gpt-6-luna). Nothing goes out when off."
                    : "Not set up on this server. Add an OPENAI_API_KEY secret to your Worker to use AI. Built-in rules still sort your mail."}
                </small>
              </span>
              <input
                type="checkbox"
                disabled={!state.platform.aiEnabled}
                checked={!!state.settings.ai?.enabled}
                onChange={(e) => void model.run(() => model.setAI(e.target.checked))}
              />
            </label>
            <div className="setting-row labels-row">
              <span>
                Views
                <small>
                  {(state.settings.views?.enabled || []).length
                    ? `Kept: ${(state.settings.views?.enabled || []).join(", ")}`
                    : "Pages for subscriptions, spending, travel and more. None kept yet."}
                </small>
              </span>
              <button onClick={() => void model.run(async () => { model.modal(null); await model.view("Views"); })}>Choose views</button>
            </div>
            <div className="setting-row labels-row">
              <span>
                Labels
                <small>
                  {(state.classifiers || []).length
                    ? (state.classifiers || []).map((c) => c.name).join(", ")
                    : "None yet."}
                </small>
              </span>
              <button onClick={() => model.modal({ type: "classifier" })}>New label</button>
            </div>
          </div>
          <div className="settings-heading">Your workspace</div>
          <label className="setting-row">
            Theme
            <select
              aria-label="Theme"
              value={state.settings.theme}
              onChange={(e) =>
                void model.run(() => model.settings({ theme: e.target.value }))
              }
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <label className="setting-row">
            Recent conversations
            <input
              type="checkbox"
              checked={state.settings.recent}
              onChange={(e) =>
                void model.run(() =>
                  model.settings({ recent: e.target.checked }),
                )
              }
            />
          </label>
          <label className="setting-row">
            Auto advance after marking done
            <input
              type="checkbox"
              checked={state.settings.autoAdvance}
              onChange={(e) =>
                void model.run(() =>
                  model.settings({ autoAdvance: e.target.checked }),
                )
              }
            />
          </label>
          <label className="setting-row">
            Undo send window
            <select
              value={state.settings.undoSeconds}
              onChange={(e) =>
                void model.run(() =>
                  model.settings({ undoSeconds: Number(e.target.value) }),
                )
              }
            >
              {[0, 5, 8, 15, 30].map((n) => (
                <option key={n} value={n}>
                  {n} seconds
                </option>
              ))}
            </select>
          </label>
          <button
            className="setting-link"
            onClick={() => model.modal({ type: "splits" })}
          >
            Split inbox <Icon name="CaretRight" />
          </button>
          <button
            className="setting-link"
            onClick={run(() => model.view("Snippets"))}
          >
            Snippets <Icon name="CaretRight" />
          </button>
          <form
            onSubmit={form((d) => model.settings({ signature: d.signature }))}
          >
            <label className="signature-label">
              Signature
              <textarea
                name="signature"
                rows={3}
                defaultValue={state.settings.signature}
              />
            </label>
            <button className="text-button">Save signature</button>
          </form>
          <button
            className="setting-link"
            onClick={() => model.modal({ type: "shortcuts" })}
          >
            Keyboard shortcuts <Icon name="CaretRight" />
          </button>
          {state.platform.mode === "web" && !state.platform.fixture && <VersionRow />}
        </div>
      );
      break;
    case "snippet-picker":
      title = "Insert a snippet";
      cls = "dark-dialog";
      body = (
        <div className="menu-list">
          {state.snippets.map((n) => (
            <button
              key={n.id}
              onClick={() => {
                if (s.draft)
                  window.dispatchEvent(
                    new CustomEvent("simplehuman:snippet", {
                      detail: { id: s.draft.id, text: n.body },
                    }),
                  );
                model.modal(null);
              }}
            >
              <span>
                <strong>{n.name}</strong>
                <small>{n.body}</small>
              </span>
            </button>
          ))}
        </div>
      );
      break;
    case "sender":
      title = "Send from";
      body = (
        <div className="menu-list">
          {state.accounts.map((a) => (
            <button
              key={a.id}
              disabled={s.busy}
              onClick={run(() => model.changeSender(a.id))}
            >
              {a.email}
              {a.id === s.draft?.accountId && <Icon name="Check" />}
            </button>
          ))}
        </div>
      );
      break;
    case "links":
    case "unsubscribe": {
      title = modal.type === "links" ? "Links and attachments" : "Unsubscribe";
      const links = new Set<string>();
      for (const m of s.thread?.messages || []) {
        if (modal.type === "unsubscribe") {
          for (const url of m.unsubscribe?.match(
            /(?:https?:\/\/|mailto:)[^<>\s,]+/gi,
          ) || [])
            links.add(url);
        } else {
          const clean = DOMPurify.sanitize(m.html, {
            ALLOWED_TAGS: ["a"],
            ALLOWED_ATTR: ["href"],
            KEEP_CONTENT: false,
          });
          const doc = new DOMParser().parseFromString(clean, "text/html");
          for (const a of doc.querySelectorAll("a[href]"))
            if (/^(https?:|mailto:)/i.test(a.getAttribute("href") || ""))
              links.add(a.getAttribute("href")!);
          for (const url of m.text.match(/https?:\/\/[^\s<>]+/gi) || [])
            links.add(url);
        }
      }
      body = (
        <div className="form-stack">
          {modal.type === "unsubscribe" && (
            <p>
              Open the sender’s unsubscribe page to review and confirm. No
              request is sent until you open it.
            </p>
          )}
          {!links.size && (
            <p>
              {modal.type === "unsubscribe"
                ? "This message has no unsubscribe link."
                : "No links found."}
            </p>
          )}
          <div className="menu-list">
            {[...links].map((href) => (
              <a
                key={href}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {href}
              </a>
            ))}
          </div>
          {modal.type === "links" &&
            s.thread?.messages.flatMap((m) =>
              m.attachments
                .filter((f) => !f.inline)
                .map((f, i) => (
                  <button
                    key={`${m.id}-${i}`}
                    className="attachment"
                    onClick={run(() => model.download(m.id, f))}
                  >
                    <Icon name="File" />
                    {f.filename}
                    <Icon name="DownloadSimple" />
                  </button>
                )),
            )}
        </div>
      );
      break;
    }
    case "snippet-edit":
      title = modal.value?.id ? "Edit snippet" : "New private snippet";
      body = (
        <form
          className="form-stack"
          onSubmit={form(async (d) => {
            model.patch({
              state: await model.call("SNIPPET_SAVE", {
                snippet: { ...d, id: modal.value?.id },
              }),
            });
            model.modal(null);
          })}
        >
          <label>
            Name
            <input
              name="name"
              autoFocus
              required
              defaultValue={modal.value?.name || ""}
            />
          </label>
          <label>
            Content
            <textarea
              name="body"
              rows={7}
              required
              defaultValue={modal.value?.body || ""}
            />
          </label>
          <button className="primary">Save snippet</button>
        </form>
      );
      break;
    case "splits":
      title = "Split inbox";
      body = (
        <div className="form-stack">
          {state.splits.map((n) => (
            <div className="split-setting" key={n.id}>
              <button
                onClick={() => model.modal({ type: "split-edit", value: n })}
              >
                <strong>{n.name}</strong>
                <small>{n.query}</small>
              </button>
              <IconButton
                icon="Trash"
                label="Delete split"
                onClick={run(async () => {
                  model.patch({
                    state: await model.call("SPLIT_DELETE", { id: n.id }),
                  });
                })}
              />
            </div>
          ))}
          <button
            className="primary"
            onClick={() => model.modal({ type: "split-edit" })}
          >
            Create split inbox
          </button>
        </div>
      );
      break;
    case "split-edit":
      title = modal.value?.id ? "Edit split inbox" : "New split inbox";
      body = (
        <form
          className="form-stack"
          onSubmit={form(async (d) => {
            model.patch({
              state: await model.call("SPLIT_SAVE", {
                split: { ...d, id: modal.value?.id },
              }),
            });
            model.modal(null);
            await model.load(false, true);
          })}
        >
          <label>
            Name
            <input
              name="name"
              autoFocus
              required
              defaultValue={modal.value?.name || ""}
            />
          </label>
          <label>
            Definition
            <input
              name="query"
              required
              defaultValue={modal.value?.query || ""}
              placeholder="in:inbox from:team@example.com"
            />
          </label>
          <button className="primary">Save split inbox</button>
        </form>
      );
      break;
    case "classifier":
      title = modal.value ? "Edit label" : "New label";
      cls = "wide-dialog";
      body = <ClassifierBuilder model={model} s={s} value={modal.value} />;
      break;
    case "team":
    case "share":
    case "share-draft":
      title =
        modal.type === "team"
          ? "Team"
          : modal.type === "share"
            ? "Share conversation"
            : "Share draft";
      body = <TeamPanel model={model} s={s} />;
      break;
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) model.modal(null);
      }}
    >
      <DialogContent
        positioned={false}
        className={`mail-dialog dialog ${cls}`}
        showCloseButton={false}
      >
        <header>
          <DialogTitle>{title}</DialogTitle>
          <DialogClose className="icon-button" aria-label="Close dialog">
            <Icon name="X" />
          </DialogClose>
        </header>
        {body}
      </DialogContent>
    </Dialog>
  );
}

type VersionInfo = { version: string; latest: { version: string; url: string; newer: boolean } | null };

// The running version, and a notice when a newer release exists.
function VersionRow() {
  const [info, setInfo] = useState<VersionInfo | null>(null);
  useEffect(() => {
    let live = true;
    const failed = { version: "", latest: null };
    fetch("/api/version", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : failed))
      .then((v) => live && setInfo(v || failed))
      .catch(() => live && setInfo(failed));
    return () => {
      live = false;
    };
  }, []);
  if (!info) return null;
  const update = info.latest?.newer ? info.latest : null;
  return (
    <div className="setting-row version-row">
      <span>
        {info.version ? `Version ${info.version}` : "Version"}
        <small>
          {update
            ? `Version ${update.version} is available. Merge the update pull request in your copy on GitHub, or follow the update guide.`
            : info.latest
              ? "Up to date."
              : "Could not check for updates."}
        </small>
      </span>
      {update && (
        <a
          className="button"
          href="https://github.com/Ceisium/simplehuman-oss/blob/main/docs/self-hosting.md#updates"
          target="_blank"
          rel="noreferrer"
        >
          Update guide
        </a>
      )}
    </div>
  );
}
