// Quiet AI help. It appears only when the owner turned AI on, and only where
// it saves time: replies a person is waiting for, long threads, and drafts.
import { useEffect, useRef, useState } from "react";
import { Sparkle, ArrowClockwise, Check, X, CaretDown } from "@phosphor-icons/react";
import type { MailController, Snapshot } from "./controller";
import type { MailThread } from "./types";
import { insightId } from "./views";

export const aiReady = (s: Snapshot) => !!s.state?.platform.aiEnabled && !!s.state?.settings.ai?.enabled;
const cache = new Map<string, any>();

// Reader: a short summary for long threads and reply ideas when someone waits.
export function ThreadAssist({ model, s, thread }: { model: MailController; s: Snapshot; thread: MailThread }) {
  const insight = s.insights[insightId(thread)];
  const me = (s.state?.accounts.find((a) => a.id === thread.accountId)?.email || model.account?.email || "").toLowerCase();
  const lastFromMe = thread.messages.at(-1)?.from.email.toLowerCase() === me;
  const long = thread.messages.length >= 5 || thread.messages.reduce((n, m) => n + (m.text?.length || 0), 0) > 6000;
  // A person is waiting on you: offer short replies. Never for bulk mail.
  const wantsReply = !!insight?.needsAction && ["person", "work"].includes(insight.category) && !lastFromMe;
  const key = `${thread.accountId}:${thread.id}:${thread.messages.at(-1)?.id}`;
  const [summary, setSummary] = useState<{ points: string[]; ask: string } | null>(cache.get(`s:${key}`) || null);
  const [options, setOptions] = useState<{ label: string; body: string }[] | null>(cache.get(`r:${key}`) || null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const ready = aiReady(s);
  useEffect(() => {
    setSummary(cache.get(`s:${key}`) || null);
    setOptions(cache.get(`r:${key}`) || null);
    setError("");
    if (!ready) return;
    let live = true;
    const run = async (kind: "s" | "r", method: string) => {
      if (cache.has(`${kind}:${key}`)) return;
      setBusy((b) => b + kind);
      try {
        const value = await model.ai(method, { accountId: thread.accountId });
        cache.set(`${kind}:${key}`, kind === "s" ? value : value.options);
        if (live) kind === "s" ? setSummary(value) : setOptions(value.options);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "AI is not available.");
      } finally {
        if (live) setBusy((b) => b.replace(kind, ""));
      }
    };
    if (long) void run("s", "AI_SUMMARY");
    if (wantsReply) void run("r", "AI_SUGGEST");
    return () => {
      live = false;
    };
  }, [key, ready]);
  if (!ready || (!long && !wantsReply)) return null;
  return (
    <>
      {long && (
        <section className="ai-summary" aria-label="Summary" aria-busy={busy.includes("s")}>
          <Sparkle weight="fill" aria-hidden />
          {summary ? (
            <ul>
              {summary.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
              {summary.ask && <li className="ask">For you: {summary.ask}</li>}
            </ul>
          ) : (
            <span className="ai-wait">{busy.includes("s") ? "Summarizing…" : error || ""}</span>
          )}
        </section>
      )}
      {wantsReply && (
        <div className="ai-replies" aria-busy={busy.includes("r")}>
          {options?.map((o) => (
            <button
              key={o.label}
              className="ai-reply"
              title={o.body}
              onClick={() => void model.run(async () => {
                await model.reply();
                const d = model.getSnapshot().draft;
                if (d) model.edit({ body: o.body + (d.body ? `\n${d.body}` : ""), html: "" });
                window.dispatchEvent(new CustomEvent("simplehuman:draft-replaced"));
              })}
            >
              {o.label}
            </button>
          ))}
          {!options && busy.includes("r") && <span className="ai-wait">Finding replies…</span>}
        </div>
      )}
    </>
  );
}

// Word-level differences, for reviewing a rewrite before accepting it.
export function wordDiff(a: string, b: string) {
  const x = a.split(/(\s+)/), y = b.split(/(\s+)/);
  if (x.length * y.length > 400000) return [{ type: "add" as const, text: b }];
  const dp = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { type: "same" | "add" | "del"; text: string }[] = [];
  const push = (type: "same" | "add" | "del", text: string) => {
    const last = out.at(-1);
    if (last?.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { push("same", x[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) push("del", x[i++]);
    else push("add", y[j++]);
  }
  while (i < x.length) push("del", x[i++]);
  while (j < y.length) push("add", y[j++]);
  return out;
}

const STYLES = [
  ["fix", "Fix spelling and grammar"],
  ["shorter", "Make shorter"],
  ["clearer", "Make clearer"],
  ["friendlier", "Make friendlier"],
  ["formal", "Make more formal"],
] as const;

// Composer: ⌘J writes from an instruction; Polish rewrites with a review.
export function ComposeAssist({ model, s, onReplace }: { model: MailController; s: Snapshot; onReplace: (text: string) => void }) {
  const d = s.draft!;
  const [mode, setMode] = useState<"" | "prompt" | "menu">("");
  const [prompt, setPrompt] = useState("");
  const [result, setResult] = useState<{ text: string; from: string; again: () => Promise<void> } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ready = aiReady(s);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j" && ready) {
        e.preventDefault();
        setMode("prompt");
        setTimeout(() => input.current?.focus());
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [ready]);
  if (!ready) return null;
  const current = d.body || "";
  const run = async (fn: () => Promise<string>, from: string) => {
    setBusy(true);
    try {
      const text = await fn();
      setResult({ text, from, again: () => run(fn, from) });
    } catch (e) {
      model.toast(e instanceof Error ? e.message : "AI is not available.");
    } finally {
      setBusy(false);
    }
  };
  const write = () =>
    run(async () => (await model.ai("AI_DRAFT", { accountId: d.accountId, prompt, current, ...(d.threadId ? {} : { thread: null }) })).text, current);
  const polish = (style: string) =>
    run(async () => (await model.ai("AI_POLISH", { accountId: d.accountId, text: current, style, thread: null })).text, current);
  return (
    <div className="compose-ai">
      {result ? (
        <div className="ai-review" role="dialog" aria-label="Review AI text">
          <div className="ai-diff">
            {wordDiff(result.from, result.text).map((p, i) =>
              p.type === "same" ? <span key={i}>{p.text}</span> : p.type === "add" ? <ins key={i}>{p.text}</ins> : <del key={i}>{p.text}</del>,
            )}
          </div>
          <div className="ai-review-actions">
            <button type="button" className="primary small" onClick={() => { onReplace(result.text); setResult(null); setMode(""); setPrompt(""); }}>
              <Check /> Accept
            </button>
            <button type="button" className="small" disabled={busy} onClick={() => void result.again()}>
              <ArrowClockwise /> Try again
            </button>
            <button type="button" className="small ghost" onClick={() => setResult(null)}>
              <X /> Discard
            </button>
          </div>
        </div>
      ) : mode === "prompt" ? (
        <form
          className="ai-prompt"
          onSubmit={(e) => {
            e.preventDefault();
            if (prompt.trim()) void write();
          }}
        >
          <Sparkle weight="fill" aria-hidden />
          <input
            ref={input}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setMode(""))}
            placeholder={d.threadId ? "Say what the reply should say…" : "Say what the email should say…"}
            aria-label="Instruction for AI"
            disabled={busy}
          />
          <button type="submit" className="small primary" disabled={busy || !prompt.trim()}>
            {busy ? "Writing…" : "Write"}
          </button>
        </form>
      ) : (
        <div className="ai-buttons">
          <button type="button" className="small ghost" onClick={() => { setMode("prompt"); setTimeout(() => input.current?.focus()); }}>
            <Sparkle /> Write with AI <kbd>⌘J</kbd>
          </button>
          <div className="ai-menu-wrap">
            <button type="button" className="small ghost" disabled={!current.trim() || busy} onClick={() => setMode(mode === "menu" ? "" : "menu")} aria-expanded={mode === "menu"}>
              {busy ? "Polishing…" : "Polish"} <CaretDown />
            </button>
            {mode === "menu" && (
              <div className="ai-menu" role="menu">
                {STYLES.map(([id, name]) => (
                  <button key={id} type="button" role="menuitem" onClick={() => { setMode(""); void polish(id); }}>
                    {name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
