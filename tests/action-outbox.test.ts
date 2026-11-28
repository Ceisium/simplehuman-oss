import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  remember,
  intents,
  forget,
  discardAccount,
  reconcileIntents,
} from "../src/ui/mail/action-outbox";
let store: Map<string, string>;
const intent = (operationId = "op", owner = "alice", accountId = "a") => ({
  operationId,
  owner,
  accountId,
  createdAt: Date.now(),
  plans: [{ id: "thread", add: [], remove: ["INBOX"] }],
});
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) || null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    key: (i: number) => [...store.keys()][i] || null,
    get length() {
      return store.size;
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("keeps only identifier and label intents with no mail content", () => {
  const saved = intent();
  remember(saved);
  expect(intents("alice", "a")).toEqual([saved]);
  expect([...store.values()].join()).not.toMatch(
    /subject|body|token|attachments/,
  );
});
it("isolates users and mailboxes", () => {
  remember(intent());
  expect(intents("bob", "a")).toEqual([]);
  expect(intents("alice", "b")).toEqual([]);
});
it("removes acknowledged intents without dropping other pending work", () => {
  remember(intent());
  remember(intent("second"));
  forget("op");
  expect(intents("alice", "a").map((r) => r.operationId)).toEqual(["second"]);
});
it("disconnect removes pending work for that account", () => {
  remember(intent());
  remember(intent("b", "alice", "b"));
  discardAccount("a");
  expect(intents("alice", "a")).toEqual([]);
  expect(intents("alice", "b")).toHaveLength(1);
});
it("reconciles removed accounts without replaying another user's work", () => {
  remember(intent());
  remember(intent("bob", "bob", "b"));
  reconcileIntents("alice", []);
  expect(intents("alice", "a")).toEqual([]);
  expect(intents("bob", "b")).toHaveLength(1);
});
it("bounds retention and queue size", () => {
  vi.useFakeTimers();
  for (let i = 0; i < 50; i++) remember(intent(String(i)));
  expect(() => remember(intent("overflow"))).toThrow("too many");
  vi.advanceTimersByTime(86400001);
  expect(intents("alice", "a")).toEqual([]);
});
