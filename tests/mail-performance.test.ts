// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { MailController } from "../src/ui/mail/controller";
import { createDatabase } from "../src/core/demo.js";
import { MailService } from "../src/core/service.js";
vi.mock("../src/ui/mail/draft-journal", () => ({
  journal: { reconcile: vi.fn(), list: vi.fn(async () => []) },
}));
beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, String(v)),
    removeItem: (k: string) => data.delete(k),
    clear: () => data.clear(),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function setup() {
  const db = createDatabase();
  const service = new MailService({
    storage: {
      get: async () => structuredClone(db),
      set: async (next: any) => Object.assign(db, structuredClone(next)),
    },
    auth: {
      token: async () => {
        throw Error("No Google calls in this test");
      },
    },
  });
  const state = { ...(await service.call("BOOT")), ownerId: "test-owner" };
  const rpc = vi.fn((method: string, args: any = {}) =>
    service.call(method, args),
  );
  const model = new MailController(rpc);
  model.patch({ state, loading: false });
  return { model, rpc, state, db };
}
it("reads: coalesces identical list reads and keeps only a short memory copy", async () => {
  const { model, rpc } = await setup();
  await Promise.all([
    model.call("LIST", { view: "Inbox" }),
    model.call("LIST", { view: "Inbox" }),
  ]);
  await model.call("LIST", { view: "Inbox" });
  expect(rpc).toHaveBeenCalledTimes(1);
});
it("reads: expires Calendar reuse and never caches availability checks", async () => {
  vi.useFakeTimers();
  const { model, rpc } = await setup();
  rpc.mockResolvedValue({ connected: true, events: [] });
  await model.call("CALENDAR_LIST", { start: "start", end: "end" });
  await model.call("CALENDAR_LIST", { start: "start", end: "end" });
  expect(rpc).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 16000);
  await model.call("CALENDAR_LIST", { start: "start", end: "end" });
  await model.call("CALENDAR_AVAILABILITY", {});
  await model.call("CALENDAR_AVAILABILITY", {});
  expect(rpc).toHaveBeenCalledTimes(4);
});
it("reads: does not reuse a prior owner's response", async () => {
  const { model, rpc, state } = await setup();
  await model.call("LIST", { view: "Inbox" });
  model.patch({ state: { ...state, ownerId: "another-owner" } });
  await model.call("LIST", { view: "Inbox" });
  expect(rpc).toHaveBeenCalledTimes(2);
});
it("reads: invalidates metadata after label writes and Calendar edits", async () => {
  const { model, rpc } = await setup();
  rpc.mockResolvedValue({});
  await model.call("LIST", { view: "Inbox" });
  await model.call("QUEUE_MODIFY", {});
  await model.call("LIST", { view: "Inbox" });
  await model.call("CALENDAR_LIST", { start: "start", end: "end" });
  await model.call("CALENDAR_UPDATE", {});
  await model.call("CALENDAR_LIST", { start: "start", end: "end" });
  expect(rpc).toHaveBeenCalledTimes(6);
});
it("reads: does not cache a quota error or replay a write", async () => {
  const { model, rpc } = await setup();
  rpc
    .mockRejectedValueOnce(
      Object.assign(Error("Gmail is busy"), { retryAt: Date.now() + 60000 }),
    )
    .mockResolvedValue({});
  await expect(model.call("LIST", { view: "Inbox" })).rejects.toThrow(
    "Gmail is busy",
  );
  await model.call("LIST", { view: "Inbox" });
  await model.call("QUEUE_SEND", {});
  await model.call("QUEUE_SEND", {});
  expect(rpc).toHaveBeenCalledTimes(4);
});
it("flows: shows a fetched body without waiting for another BOOT", async () => {
  const { model, rpc, db, state } = await setup();
  const thread = db.mail[state.activeAccountId].threads[0];
  model.patch({ threads: [thread] });
  let release!: (v: any) => void;
  rpc.mockImplementation((method: string) =>
    method === "THREAD"
      ? Promise.resolve(thread)
      : new Promise((r) => {
          release = r;
        }),
  );
  const pending = model.open(thread.id);
  try {
    await vi.waitFor(() => expect(model.snapshot.thread?.id).toBe(thread.id), {
      timeout: 100,
      interval: 5,
    });
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["THREAD"]);
  } finally {
    release?.(state);
    await pending;
  }
});
it("flows: uses server bootstrap and applies pending labels before the first list", async () => {
  const { rpc, state, db } = await setup();
  const thread = db.mail[state.activeAccountId].threads[0];
  const model = new MailController(rpc, {
    state,
    actions: [
      {
        id: "pending",
        status: "queued",
        cursor: 0,
        total: 1,
        nextAt: 0,
        plans: [{ id: thread.id, add: [], remove: ["INBOX"] }],
      },
    ],
  });
  await model.boot();
  // One combined list call for every account; insights may follow it.
  expect(rpc.mock.calls.map((c) => c[0]).filter((m) => m.startsWith("LIST"))).toEqual(["LIST_ALL"]);
  expect(model.snapshot.threads.some((t) => t.id === thread.id)).toBe(false);
});
it("races: does not repopulate a cache with a read that started before a write", async () => {
  const { model, rpc } = await setup();
  let resolve!: (value: any) => void;
  rpc
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    )
    .mockResolvedValue({});
  const old = model.call("LIST", { view: "Inbox" });
  await model.call("QUEUE_MODIFY", {});
  resolve({ threads: [] });
  await old;
  await model.call("LIST", { view: "Inbox" });
  expect(rpc).toHaveBeenCalledTimes(3);
});
it("races: explicit refresh bypasses reuse without changing the selected row", async () => {
  const { model, rpc } = await setup();
  await model.load();
  model.patch({ selected: 2 });
  await model.refresh();
  expect(rpc.mock.calls.filter((c) => c[0] === "LIST_ALL")).toHaveLength(2);
  expect(model.snapshot.selected).toBe(2);
});
it("races: bounds memory to five views and does not mutate its stored values", async () => {
  const { model, rpc } = await setup();
  rpc.mockResolvedValue({ threads: [{ id: "sample" }] });
  const one = await model.call("LIST", { query: "first" });
  one.threads[0].id = "changed";
  expect((await model.call("LIST", { query: "first" })).threads[0].id).toBe(
    "sample",
  );
  for (let i = 0; i < 5; i++) await model.call("LIST", { query: String(i) });
  await model.call("LIST", { query: "first" });
  expect(rpc).toHaveBeenCalledTimes(7);
});
it.each([
  { status: "queued", cursor: 1 },
  { status: "done", cursor: 2 },
  { status: "failed", cursor: 0 },
])(
  "queue: refreshes cached views when saved work changes to $status at $cursor",
  async (next) => {
    const { rpc, state, db } = await setup();
    const thread = db.mail[state.activeAccountId].threads[0];
    const queued = {
      id: "pending",
      status: "queued",
      cursor: 0,
      total: 2,
      nextAt: 0,
      plans: [{ id: thread.id, add: [], remove: ["INBOX"] }],
    };
    const model = new MailController(rpc, { state, actions: [queued] });
    await model.boot();
    await model.call("LIST", { view: "Important", query: "", pageToken: "" });
    const before = rpc.mock.calls.filter((c) => c[0] === "LIST").length;
    const original = rpc.getMockImplementation()!;
    rpc.mockImplementation((method, args) =>
      method === "ACTIONS_STATUS"
        ? Promise.resolve([{ ...queued, ...next, error: "test failure" }])
        : original(method, args),
    );
    await (model as any).readActions(false);
    await model.call("LIST", { view: "Important", query: "", pageToken: "" });
    expect(rpc.mock.calls.filter((c) => c[0] === "LIST")).toHaveLength(
      before + 1,
    );
  },
);
