// Make an email filter that sorts mail by itself. Describe it in plain words (AI),
// or match senders and words (no AI). Test it on real mail before saving.
import { useMemo, useState } from "react";
import { Sparkle, MagnifyingGlass, CaretRight } from "@phosphor-icons/react";
import type { MailController, Snapshot } from "./controller";
import type { Classifier, MailThread } from "./types";
import { ruleMatches } from "../../core/insights.js";
import { aiReady } from "./ai-assist";
import { AccountMark } from "./redesign";

export const LABEL_COLORS = ["gray", "red", "orange", "amber", "green", "teal", "blue", "indigo", "violet", "pink"];
const SUGGESTIONS = [
  { name: "Receipts", color: "green", description: "Receipts, order confirmations and invoices for things I bought or paid for.", words: "receipt, order, invoice" },
  { name: "Clients", color: "blue", description: "Email from clients or customers about projects, requests or feedback. Not newsletters.", words: "" },
  { name: "Travel plans", color: "teal", description: "Bookings, itineraries, check-in and changes for flights, trains, hotels and car rentals.", words: "itinerary, booking, flight, hotel" },
  { name: "To read", color: "amber", description: "Long-form newsletters and articles worth reading later, not promotions or alerts.", words: "" },
];

export function ClassifierBuilder({ model, s, value }: { model: MailController; s: Snapshot; value?: Classifier }) {
  const state = s.state!;
  const ai = aiReady(s);
  const [c, setC] = useState<Classifier>(
    value
      ? { ...value, actions: value.actions || { gmailLabel: true, skipInbox: false, markRead: false, star: false } }
      : { id: "", name: "", color: "blue", description: "", rule: { from: "", words: "" }, accounts: [], enabled: true, actions: { gmailLabel: true, skipInbox: false, markRead: false, star: false } },
  );
  const [applyNow, setApplyNow] = useState(true);
  const act = c.actions!;
  const setAct = (patch: Partial<typeof act>) => setC({ ...c, actions: { ...act, ...patch } });
  const [preview, setPreview] = useState<{ hits: MailThread[]; checked: number; ai: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const pool = useMemo(() => {
    const seen = new Set<string>();
    return [...s.threads, ...s.viewThreads].filter((t) => {
      const k = `${t.accountId}:${t.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [s.threads]);
  const hasRule = !!(c.rule.from.trim() || c.rule.words.trim());
  const canTest = c.name.trim() && (hasRule || (ai && c.description.trim()));
  const test = async () => {
    setBusy(true);
    try {
      const scope = pool.filter((t) => !c.accounts.length || c.accounts.includes(t.accountId || ""));
      const byRule = hasRule ? scope.filter((t) => ruleMatches(c, t)) : [];
      let byAI: MailThread[] = [];
      if (ai && c.description.trim()) {
        const sample = scope.slice(0, 30);
        const answers = await model.call("AI_LABEL_PREVIEW", {
          classifier: { name: c.name, description: c.description },
          items: sample.map((t) => ({ accountId: t.accountId, thread: { ...t, messages: t.messages.slice(-2).map((m) => ({ ...m, html: "", text: (m.text || "").slice(0, 2000) })) } })),
        });
        byAI = sample.filter((t) => answers[`${t.accountId}:${t.id}`]);
      }
      const hits = [...new Map([...byRule, ...byAI].map((t) => [`${t.accountId}:${t.id}`, t])).values()];
      setPreview({ hits, checked: ai && c.description.trim() ? Math.min(30, scope.length) : scope.length, ai: !!byAI.length || (ai && !!c.description.trim()) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="classifier-builder"
      onSubmit={(e) => {
        e.preventDefault();
        void model.run(async () => {
          const saved = await model.saveClassifier({ ...c, id: c.id || undefined });
          if (saved && applyNow && preview?.hits.length) await model.applyFilters(preview.hits, saved.id, true);
          if (saved && !value) await model.view(`lbl:${saved.id}`);
        });
      }}
    >
      <div className="builder-body">
      <div className="builder-form">
        {!value && !c.name && (
          <div className="suggestions">
            <span className="field-label">Start from an idea</span>
            <div className="suggestion-chips">
              {SUGGESTIONS.map((x) => (
                <button type="button" key={x.name} className="chip" onClick={() => { setC({ ...c, name: x.name, color: x.color, description: x.description, rule: { from: "", words: ai ? "" : x.words } }); setPreview(null); }}>
                  {x.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <label>
          Name
          <input value={c.name} maxLength={32} required autoFocus onChange={(e) => setC({ ...c, name: e.target.value })} placeholder="Clients" />
        </label>
        <div className="color-row" role="radiogroup" aria-label="Color">
          {LABEL_COLORS.map((color) => (
            <button type="button" key={color} role="radio" aria-checked={c.color === color} aria-label={color} className={`label-dot big c-${color} ${c.color === color ? "on" : ""}`} onClick={() => setC({ ...c, color })} />
          ))}
        </div>
        <label>
          <span className="label-head">
            <Sparkle weight="fill" /> What belongs here?
            {!ai && <em>AI is off. Add a sender or words below.</em>}
          </span>
          <textarea
            value={c.description}
            maxLength={500}
            rows={3}
            onChange={(e) => { setC({ ...c, description: e.target.value }); setPreview(null); }}
            placeholder="Email from clients about their projects, including feedback and requests. Not invoices or newsletters."
          />
        </label>
        <details open={!ai || hasRule}>
          <summary><CaretRight aria-hidden /> Match senders or words {ai ? "(optional)" : ""}</summary>
          <label>
            From (commas between)
            <input value={c.rule.from} onChange={(e) => { setC({ ...c, rule: { ...c.rule, from: e.target.value } }); setPreview(null); }} placeholder="@harborpine.example, maya@" />
          </label>
          <label>
            Words in subject or text
            <input value={c.rule.words} onChange={(e) => { setC({ ...c, rule: { ...c.rule, words: e.target.value } }); setPreview(null); }} placeholder="invoice, receipt" />
          </label>
        </details>
        <fieldset className="filter-actions">
          <legend>Then, for matching mail</legend>
          <div className="seg-choice" role="radiogroup" aria-label="Inbox">
            <button type="button" role="radio" aria-checked={!act.skipInbox} className={`seg ${!act.skipInbox ? "active" : ""}`} onClick={() => setAct({ skipInbox: false })}>Keep in inbox</button>
            <button type="button" role="radio" aria-checked={act.skipInbox} className={`seg ${act.skipInbox ? "active" : ""}`} onClick={() => setAct({ skipInbox: true })}>Skip the inbox</button>
          </div>
          <label><input type="checkbox" checked={act.gmailLabel} onChange={(e) => setAct({ gmailLabel: e.target.checked })} /> Add the label in Gmail too</label>
          <label><input type="checkbox" checked={act.markRead} onChange={(e) => setAct({ markRead: e.target.checked })} /> Mark as read</label>
          <label><input type="checkbox" checked={act.star} onChange={(e) => setAct({ star: e.target.checked })} /> Star it</label>
          {act.skipInbox && <small className="muted-note">Matching mail goes straight to the label, not the inbox. You still see it under Labels.</small>}
        </fieldset>
        {state.accounts.length > 1 && (
          <fieldset className="account-scope">
            <legend>Accounts</legend>
            {state.accounts.map((a) => (
              <label key={a.id}>
                <input
                  type="checkbox"
                  checked={!c.accounts.length || c.accounts.includes(a.id)}
                  onChange={(e) => {
                    const all = c.accounts.length ? c.accounts : state.accounts.map((x) => x.id);
                    const next = e.target.checked ? [...all, a.id] : all.filter((x) => x !== a.id);
                    setC({ ...c, accounts: next.length === state.accounts.length ? [] : next });
                  }}
                />
                <AccountMark s={s} id={a.id} /> {a.email}
              </label>
            ))}
          </fieldset>
        )}
      </div>
      <div className="builder-preview" aria-live="polite">
        <div className="preview-head">
          <strong>Preview</strong>
          <button type="button" className="small" disabled={!canTest || busy} onClick={() => void model.run(test)}>
            <MagnifyingGlass /> {busy ? "Checking…" : "Test on recent mail"}
          </button>
        </div>
        {!preview ? (
          <p className="muted-note">{canTest ? "Test the label to see which recent emails it would catch." : ai ? "Add a name and a description." : "Add a name and a sender or words."}</p>
        ) : preview.hits.length ? (
          <>
            <p className="muted-note">
              {preview.hits.length} of {preview.checked} recent emails match{preview.ai ? " (AI checked the newest 30)" : ""}.
            </p>
            <ul className="preview-list">
              {preview.hits.slice(0, 10).map((t) => (
                <li key={`${t.accountId}:${t.id}`}>
                  {state.accounts.length > 1 && <AccountMark s={s} id={t.accountId} />}
                  <span className={`label-pill c-${c.color}`}>{c.name || "Label"}</span>
                  <strong>{t.messages.at(-1)?.from.name}</strong>
                  <span>{t.subject}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted-note">No recent email matches. Try a broader description or other words.</p>
        )}
        {!value && preview && preview.hits.length > 0 && (
          <label className="apply-now">
            <input type="checkbox" checked={applyNow} onChange={(e) => setApplyNow(e.target.checked)} />
            Also apply to the {preview.hits.length} matching conversation{preview.hits.length === 1 ? "" : "s"} now
          </label>
        )}
      </div>
      </div>
      <footer className="dialog-footer">
        {value && (
          <button type="button" className="small ghost danger" onClick={() => void model.run(() => model.deleteClassifier(value.id))}>
            Delete label
          </button>
        )}
        <button type="button" className="small" onClick={() => model.modal(null)}>
          Cancel
        </button>
        <button className="small primary" disabled={!c.name.trim() || (!c.description.trim() && !hasRule)}>
          {value ? "Save label" : "Create label"}
        </button>
      </footer>
    </form>
  );
}
