import type { BrowserContext } from "@playwright/test";
import { createDatabase } from "../../src/core/demo.js";
import { MailService } from "../../src/core/service.js";
import { calendarEvent, eventInput } from "../../src/core/calendar";
import { availableSlots } from "../../src/core/availability";
// One account by default, like a new install. Tests about several accounts
// pass { accounts: 2 } and get a second, small mailbox.
export async function mailFixture(context: BrowserContext, latency = 0, opts: { accounts?: number } = {}) {
  const db = createDatabase(),
    calls: { method: string; args: any }[] = [],
    events: any[] = [],
    links: any[] = [];
  const options = {
      realUi: false,
      queue: false,
      queuePaused: true,
      queueFailAfter: -1,
      loseQueueReply: false,
      rateList: false,
      fail: new Set<string>(),
      loseBookingReply: false,
    },
    confirmed = new Map<string, any>(),
    actions: any[] = [];
  const account = db.accounts[0],
    original = structuredClone(db.mail[account.id].threads[0]);
  db.accounts = db.accounts.slice(0, opts.accounts || 1);
  for (const id of Object.keys(db.mail)) if (!db.accounts.some((a: any) => a.id === id)) delete db.mail[id];
  if (db.accounts[1]) db.mail[db.accounts[1].id].threads = db.mail[db.accounts[1].id].threads.filter((t: any) => t.labels.includes("INBOX")).slice(0, 4);
  db.activeAccountId = account.id;
  db.drafts = [];
  db.jobs = [];
  db.recent = {};
  db.mail[account.id].labels = [
    { id: "Projects", name: "Projects", type: "user" },
  ];
  db.mail[account.id].threads = Array.from({ length: 30 }, (_, i) => ({
    ...structuredClone(original),
    id: `ux-${i}`,
    subject: `Project update ${String(i + 1).padStart(2, "0")}`,
    snippet: "Sample mail for a local interface check.",
    date: Date.now() - i * 60000,
    labels: ["INBOX", "IMPORTANT", "Projects"],
    messages: original.messages.slice(0, 1).map((m) => ({
      ...m,
      id: `ux-message-${i}`,
      text: "This is sample mail for a local interface check.",
      html: "<p>This is sample mail for a local interface check.</p>",
      attachments: [],
    })),
  }));
  const service = new MailService({
    storage: {
      get: async () => structuredClone(db),
      set: async (next: any) => Object.assign(db, structuredClone(next)),
    },
    auth: {
      token: async () => {
        throw Error("External mail is disabled in this test");
      },
    },
  });
  await context.route("**/api/booking/**", async (route) => {
    const link = links.find((l) => l.active);
    if (!link)
      return route.fulfill({
        status: 400,
        json: { error: "This booking link is no longer available." },
      });
    if (route.request().method() === "POST") {
      const args = route.request().postDataJSON();
      calls.push({ method: "PUBLIC_BOOK", args });
      if (!confirmed.has(args.requestId)) {
        confirmed.set(args.requestId, {
          confirmed: true,
          title: link.title,
          start: args.start,
          end: args.end,
          timeZone: link.rules.timeZone,
          location: "",
        });
        events.push(
          calendarEvent({
            ...eventInput({
              id: args.requestId,
              summary: link.title,
              start: args.start,
              end: args.end,
            }),
            etag: '"v1"',
            attendees: [{ email: args.email }],
          }),
        );
        if (options.loseBookingReply) {
          options.loseBookingReply = false;
          return route.fulfill({
            status: 400,
            json: {
              error:
                "Booking could not finish. Try again with the same details.",
            },
          });
        }
      }
      return route.fulfill({ json: confirmed.get(args.requestId) });
    }
    const date = new URL(route.request().url()).searchParams.get("date");
    return route.fulfill({
      json: date
        ? {
            slots: availableSlots(date, link.rules, events),
            timeZone: link.rules.timeZone,
          }
        : { title: link.title, host: link.host, rules: link.rules },
    });
  });
  await context.route("**/api/rpc", async (route) => {
    const { method, args = {} } = route.request().postDataJSON();
    calls.push({ method, args });
    if (method === "LIST" && options.rateList)
      return route.fulfill({
        status: 429,
        json: {
          ok: false,
          error: "Gmail is busy. Please wait.",
          code: "PROVIDER_RATE_LIMIT",
          provider: "gmail",
          retryAt: Date.now() + 120000,
        },
      });
    if (method === "QUEUE_MODIFY" && options.loseQueueReply)
      return route.abort("failed");
    if (latency) await new Promise((resolve) => setTimeout(resolve, latency));
    try {
      if (
        options.fail.has(method) ||
        (method === "QUEUE_MODIFY" && options.fail.has("MODIFY"))
      )
        throw Error("Test request failed. Try again.");
      let data: any;
      if (options.queue && method === "QUEUE_MODIFY") {
        let op = actions.find((o) => o.operationId === args.operationId);
        if (!op) {
          op = {
            id: args.operationId,
            operationId: args.operationId,
            status: "queued",
            cursor: 0,
            total: args.plans.length,
            nextAt: options.queuePaused ? Date.now() + 60000 : 0,
            plans: args.plans,
          };
          actions.push(op);
        }
        data = { queued: true, id: op.id };
      } else if (options.queue && method === "ACTIONS_STATUS") {
        if (!options.queuePaused)
          for (const op of actions.filter((o) => o.status === "queued")) {
            for (const plan of op.plans.slice(op.cursor)) {
              if (
                options.queueFailAfter >= 0 &&
                op.cursor >= options.queueFailAfter
              ) {
                op.status = "failed";
                op.error = "Some mail actions did not sync.";
                break;
              }
              await service.call("MODIFY", {
                accountId: args.accountId,
                threadId: plan.id,
                add: plan.add,
                remove: plan.remove,
              });
              op.cursor++;
            }
            if (op.cursor === op.total) op.status = "done";
          }
        data = structuredClone(actions);
      } else if (method === "CALENDAR_LIST") data = { connected: true, events };
      else if (method === "CALENDAR_CREATE" || method === "CALENDAR_BOOK") {
        data = calendarEvent({ ...eventInput(args.event), etag: '"v1"' });
        events.push(data);
      } else if (method === "CALENDAR_UPDATE") {
        const index = events.findIndex((e) => e.id === args.event.id);
        data = calendarEvent({
          ...events[index],
          ...eventInput(args.event, true),
          etag: '"v2"',
        });
        events[index] = data;
      } else if (method === "CALENDAR_DELETE") {
        const index = events.findIndex((e) => e.id === args.id);
        if (index >= 0) events.splice(index, 1);
        data = { deleted: true };
      } else if (method === "CALENDAR_AVAILABILITY")
        data = {
          slots: availableSlots(args.date, args.rules, events),
          timeZone: args.rules.timeZone,
        };
      else if (method === "BOOKING_CREATE") {
        const link = {
          ...args,
          id: crypto.randomUUID(),
          active: true,
          createdAt: Date.now(),
          expiresAt: Date.now() + 30 * 86400000,
        };
        links.push(link);
        data = {
          id: link.id,
          url: "http://127.0.0.1:3000/book/" + "p".repeat(43),
        };
      } else if (method === "BOOKING_LIST") data = links;
      else if (method === "BOOKING_REVOKE") {
        links.find((l) => l.id === args.id).active = false;
        data = {};
      } else data = await service.call(method, args);
      if (data?.accounts) {
        data.platform = { mode: "web", aiEnabled: false };
        data.ownerId = "test-owner";
        if (options.realUi)
          data.accounts = data.accounts.map((a: any) => ({
            ...a,
            demo: false,
          }));
      }
      await route.fulfill({ json: { ok: true, data } });
    } catch (error) {
      await route.fulfill({
        status: 400,
        json: { ok: false, error: (error as Error).message },
      });
    }
  });
  return { db, account, calls, events, links, options, actions };
}
