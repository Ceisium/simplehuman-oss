"use client";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { MailController, type Snapshot } from "./controller";
import type { MailDraft, MailMessage } from "./types";
import { MessageBody } from "./message-body";
type Team = {
  id: string;
  name: string;
  role: string;
  members: { id: string; name: string; user: string; role: string }[];
  shares: {
    id: string;
    title: string;
    kind: string;
    authorName: string;
    revision: number;
    canRevoke: boolean;
  }[];
};
type Item = {
  id: string;
  teamId: string;
  kind: string;
  title: string;
  sourceId?: string;
  revision: number;
  canRevoke: boolean;
  content: any;
  comments: {
    id: string;
    authorName: string;
    body: string;
    createdAt: number;
  }[];
};
export function TeamPanel({
  model,
  s,
  standalone = false,
}: {
  model: MailController;
  s: Snapshot;
  standalone?: boolean;
}) {
  const [teams, setTeams] = useState<Team[]>([]),
    [teamId, setTeamId] = useState(""),
    [selected, setSelected] = useState(""),
    [item, setItem] = useState<Item | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [invite, setInvite] = useState(""),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [comment, setComment] = useState("");
  const dirtyRef = useRef(false),
    sequence = useRef(0);
  const local = model.account?.demo || s.state?.platform.fixture;
  const mode = standalone ? "team" : s.modal?.type || "team",
    team = teams.find((t) => t.id === teamId);
  async function overview() {
    const data = await model.call("TEAM_OVERVIEW");
    setTeams(data.teams);
    setTeamId((old) => old || data.teams[0]?.id || "");
  }
  async function read(id: string) {
    const ticket = ++sequence.current;
    try {
      const data = await model.call("TEAM_READ", { shareId: id });
      if (ticket !== sequence.current) return;
      setItem((old) =>
        dirtyRef.current && old?.id === id
          ? { ...old, comments: data.comments }
          : data,
      );
    } catch (e) {
      if (e instanceof Error && /not available/.test(e.message)) {
        setItem(null);
        setSelected("");
        setError(e.message);
      }
      throw e;
    }
  }
  async function action(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "This action failed.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (local) {
      setLoading(false);
      return;
    }
    void action(async () => {
      await overview();
      setLoading(false);
    });
  }, [model, local]);
  useEffect(() => {
    if (!selected) return;
    setItem(null);
    dirtyRef.current = false;
    setDirty(false);
    void action(() => read(selected));
    const timer = setInterval(() => void read(selected).catch(() => {}), 5000);
    return () => {
      clearInterval(timer);
      sequence.current++;
    };
  }, [selected]);
  useEffect(() => {
    if (local || selected) return;
    const timer = setInterval(() => void overview().catch(() => {}), 5000);
    return () => clearInterval(timer);
  }, [local, selected]);
  function submit(fn: (data: Record<string, string>) => Promise<unknown>) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<
        string,
        string
      >;
      void action(() => fn(d));
    };
  }
  if (local)
    return (
      <div className="form-stack">
        <p>
          Team work uses your signed-in workspace. The local mail copy stays
          private on this device.
        </p>
        <a className="text-button" href="/team">
          Open team workspace
        </a>
      </div>
    );
  if (loading)
    return (
      <div className="form-stack">
        <p role="status">Loading team…</p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  const edit = (key: string, value: string) => {
    dirtyRef.current = true;
    setDirty(true);
    setItem((old) =>
      old
        ? {
            ...old,
            content: {
              ...old.content,
              [key]: value,
              ...(key === "body" ? { html: "" } : {}),
            },
          }
        : old,
    );
  };
  return (
    <div className="team-panel form-stack">
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {selected && item ? (
        <>
          <button
            className="text-button"
            onClick={() => {
              setSelected("");
              setItem(null);
            }}
          >
            ← Team
          </button>
          <h3>{item.title || "(no subject)"}</h3>
          {item.kind === "draft" ? (
            <>
              <p className="muted">
                Shared text only. The mailbox owner reviews and sends the
                message.
              </p>
              <form
                className="form-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action(async () => {
                    const revision = await model.call("TEAM_UPDATE_DRAFT", {
                      shareId: item.id,
                      revision: item.revision,
                      content: item.content,
                    });
                    dirtyRef.current = false;
                    setDirty(false);
                    setItem({ ...item, revision });
                    await overview();
                  });
                }}
              >
                {["to", "cc", "bcc", "subject"].map((k) => (
                  <label key={k}>
                    {k === "to"
                      ? "To"
                      : k === "cc"
                        ? "Cc"
                        : k === "bcc"
                          ? "Bcc"
                          : "Subject"}
                    <input
                      name={k}
                      aria-label={`Shared ${k}`}
                      value={item.content[k] || ""}
                      onChange={(e) => edit(k, e.target.value)}
                    />
                  </label>
                ))}
                <label>
                  Message
                  <textarea
                    aria-label="Shared message"
                    rows={8}
                    value={item.content.body || ""}
                    onChange={(e) => edit("body", e.target.value)}
                  />
                </label>
                <div className="form-actions">
                  <button className="primary" disabled={busy || !dirty}>
                    Save shared draft
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      dirtyRef.current = false;
                      setDirty(false);
                      void action(() => read(item.id));
                    }}
                  >
                    Reload draft
                  </button>
                </div>
              </form>
              {item.sourceId && (
                <button
                  className="text-button"
                  disabled={dirty}
                  onClick={() =>
                    void action(async () => {
                      const original =
                        s.draft?.id === item.sourceId
                          ? s.draft
                          : s.state?.drafts.find((d) => d.id === item.sourceId);
                      if (!original)
                        throw new Error(
                          "Open the original draft before using these changes.",
                        );
                      if (s.draft) await model.closeDraft();
                      model.compose({
                        ...original,
                        ...item.content,
                        id: original.id,
                        accountId: original.accountId,
                        attachments: original.attachments,
                      });
                      model.modal(null);
                    })
                  }
                >
                  Review in my draft
                </button>
              )}
            </>
          ) : (
            <div className="team-conversation">
              {(item.content.messages as MailMessage[]).map((m) => (
                <article className="team-message" key={m.id}>
                  <strong>{m.from.name || m.from.email}</strong>
                  <div className="email-body">
                    <MessageBody message={m} rpc={model.call} />
                  </div>
                </article>
              ))}
            </div>
          )}
          <div className="team-comments">
            <h3>Comments</h3>
            {item.comments.map((c) => (
              <div className="team-comment" key={c.id}>
                <strong>{c.authorName}</strong>
                <time>
                  {new Date(c.createdAt).toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </time>
                <p>{c.body}</p>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void action(async () => {
                  await model.call("TEAM_COMMENT", {
                    shareId: item.id,
                    body: comment,
                  });
                  setComment("");
                  await read(item.id);
                });
              }}
            >
              <label>
                Comment
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  required
                  maxLength={10000}
                  rows={2}
                />
              </label>
              <button className="primary" disabled={busy}>
                Add comment
              </button>
            </form>
          </div>
          {item.canRevoke && (
            <button
              className="text-button"
              onClick={() =>
                void action(async () => {
                  await model.call("TEAM_REVOKE", { shareId: item.id });
                  setSelected("");
                  setItem(null);
                  await overview();
                })
              }
            >
              Stop sharing
            </button>
          )}
        </>
      ) : (
        <>
          {!!teams.length && (
            <label>
              Team
              <select
                aria-label="Team"
                value={teamId}
                onChange={(e) => {
                  setTeamId(e.target.value);
                  setInvite("");
                }}
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === "share" || mode === "share-draft" ? (
            <>
              <p>
                Share {mode === "share" ? "this conversation" : "draft text"}{" "}
                with the members of this team. Attachments stay private.
              </p>
              {team && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      const draft = s.draft;
                      if (mode === "share-draft" && !draft)
                        throw new Error("Open a draft first.");
                      if (mode === "share" && !s.thread)
                        throw new Error("Open a conversation first.");
                      if (draft) await model.save();
                      const id = await model.call("TEAM_SHARE", {
                        teamId,
                        kind: mode === "share" ? "conversation" : "draft",
                        sourceId: mode === "share" ? s.thread!.id : draft!.id,
                        title:
                          mode === "share" ? s.thread!.subject : draft!.subject,
                        content: mode === "share" ? s.thread : draft,
                      });
                      await overview();
                      setSelected(id);
                    })
                  }
                >
                  Share with {team.name}
                </button>
              )}
            </>
          ) : (
            team && (
              <>
                <h3>Shared with the team</h3>
                {!team.shares.length && (
                  <p className="muted">No shared conversations or drafts.</p>
                )}
                <div className="menu-list">
                  {team.shares.map((i) => (
                    <button key={i.id} onClick={() => setSelected(i.id)}>
                      <span>
                        <strong>{i.title || "(no subject)"}</strong>
                        <small>
                          {i.kind === "draft" ? "Shared draft" : "Conversation"}{" "}
                          · {i.authorName}
                        </small>
                      </span>
                    </button>
                  ))}
                </div>
                <h3>Members</h3>
                {team.members.map((m) => (
                  <div className="team-member" key={m.id}>
                    <span>{m.name}</span>
                    <small>{m.role}</small>
                    {team.role === "owner" && m.role !== "owner" && (
                      <button
                        className="text-button"
                        onClick={() =>
                          void action(async () => {
                            await model.call("TEAM_REMOVE_MEMBER", {
                              teamId,
                              memberId: m.id,
                            });
                            await overview();
                          })
                        }
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                {team.role === "owner" && (
                  <>
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() =>
                        void action(async () => {
                          const r = await model.call("TEAM_INVITE", { teamId });
                          setInvite(`${location.origin}/team?invite=${r.code}`);
                        })
                      }
                    >
                      Create a one-use invite link
                    </button>
                    {invite && (
                      <div className="team-invite">
                        <input
                          aria-label="Invite link"
                          readOnly
                          value={invite}
                        />
                        <button
                          onClick={() =>
                            void navigator.clipboard.writeText(invite)
                          }
                        >
                          Copy link
                        </button>
                        <p className="muted">
                          Expires in seven days. Send it only to the person you
                          want to add.
                        </p>
                      </div>
                    )}
                    <button
                      className="text-button"
                      onClick={() =>
                        void action(async () => {
                          await model.call("TEAM_REVOKE_INVITES", { teamId });
                          setInvite("");
                        })
                      }
                    >
                      Cancel unused invite links
                    </button>
                  </>
                )}
              </>
            )
          )}
          <form
            onSubmit={submit(async (d) => {
              const id = await model.call("TEAM_CREATE", { name: d.name });
              setTeamId(id);
              await overview();
            })}
          >
            <label>
              New team
              <input
                name="name"
                placeholder="Team name"
                required
                maxLength={80}
              />
            </label>
            <button className="primary" disabled={busy}>
              Create team
            </button>
          </form>
          <form
            onSubmit={submit(async (d) => {
              let code = d.code.trim();
              try {
                code = new URL(code).searchParams.get("invite") || code;
              } catch {}
              const id = await model.call("TEAM_JOIN", { code });
              setTeamId(id);
              await overview();
            })}
          >
            <label>
              Join a team
              <input
                name="code"
                placeholder="Invite link or code"
                required
                defaultValue={
                  typeof window !== "undefined"
                    ? new URLSearchParams(location.search).get("invite") || ""
                    : ""
                }
              />
            </label>
            <button className="primary" disabled={busy}>
              Join team
            </button>
          </form>
        </>
      )}
    </div>
  );
}
export function TeamWorkspace() {
  const [model] = useState(() => new MailController());
  const s = useTeamSnapshot(model);
  return (
    <>
      <link
        rel="stylesheet"
        href="/mail-assets/styles.css"
        precedence="mail-base"
      />
      <link
        rel="stylesheet"
        href="/mail-assets/theme.css"
        precedence="mail-theme"
      />
      <link
        rel="stylesheet"
        href="/mail-assets/react-mail.css"
        precedence="mail-react"
      />
      <main className="standalone-team">
        <header>
          <a href="/mail">← Mail</a>
          <h1>Team</h1>
        </header>
        {s.state ? (
          <TeamPanel model={model} s={s} standalone />
        ) : (
          <p>{s.error || "Opening team…"}</p>
        )}
      </main>
    </>
  );
}
// Kept below as separate named hooks to avoid starting inbox queries on the team route.
function useTeamSnapshot(model: MailController) {
  const s = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );
  useEffect(() => {
    void model
      .call("BOOT")
      .then((state) => model.patch({ state }))
      .catch(() =>
        model.patch({
          error: "Could not open your team. Reload this page to try again.",
        }),
      );
  }, [model]);
  return s;
}
