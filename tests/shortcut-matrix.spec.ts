import { test, expect, type Page } from "@playwright/test";
import { createDatabase } from "../src/core/demo.js";
import { MailService } from "../src/core/service.js";
import { calendarEvent, eventInput } from "../src/core/calendar";
let db: any, calls: { method: string; args: any }[], events: any[];
const state = () => ({
  ...service.public(db),
  platform: { mode: "web", aiEnabled: false },
});
let service: any;
const row = (p: Page) => p.locator(".message-row.selected");
const body = (p: Page) =>
  p.getByRole("textbox", { name: "Message", exact: true });
async function key(p: Page, k: string) {
  await p.keyboard.press(k);
}
async function read(p: Page) {
  await key(p, "Enter");
  await expect(p.locator(".thread-scroll")).toBeVisible();
}
async function compose(p: Page) {
  await key(p, "c");
  await expect(body(p)).toBeVisible();
}
async function draft(p: Page) {
  await compose(p);
  await p
    .getByRole("textbox", { name: "To", exact: true })
    .fill("test@example.com");
  await p
    .getByRole("textbox", { name: "Subject", exact: true })
    .fill("Keyboard check");
  await body(p).fill("Local keyboard test.");
}
async function blur(p: Page) {
  await p.locator(".thread-header h1,.topbar").first().click();
}
async function folder(p: Page, k: string) {
  await key(p, "g");
  await key(p, k);
}
async function selectedSubject(p: Page) {
  return row(p).locator(".row-subject").textContent();
}
test.beforeEach(async ({ page, context }) => {
  db = createDatabase();
  calls = [];
  events = [];
  const seed = structuredClone(db.mail["demo-work"].threads[0]);
  db.accounts = Array.from({ length: 9 }, (_, i) => ({
    id: `test-${i + 1}`,
    name: `Account ${i + 1}`,
    email: `account${i + 1}@example.com`,
    demo: true,
  }));
  db.activeAccountId = "test-1";
  db.drafts = [];
  db.jobs = [];
  db.recent = {};
  db.snippets = [
    { id: "thanks", name: "Thanks", body: "Thank you for checking." },
  ];
  db.mail = {};
  for (const account of db.accounts) {
    db.mail[account.id] = {
      labels: [
        { id: "Projects", name: "Projects", type: "user" },
        { id: "Finance", name: "Finance", type: "user" },
        { id: "legacy", name: "[Superhuman]/Is Snoozed", type: "user" },
      ],
      threads: Array.from({ length: 45 }, (_, i) => {
        const labels = [
          "INBOX",
          "IMPORTANT",
          ...(i % 2 === 0 ? ["UNREAD"] : []),
          ...(i === 2 ? ["STARRED"] : []),
          ...(i === 1 ? ["SENT"] : []),
          "Projects",
          "legacy",
        ];
        return {
          ...structuredClone(seed),
          id: `t${i}`,
          subject: `Keyboard conversation ${String(i).padStart(2, "0")}`,
          snippet: "Local sample message.",
          date: Date.now() - i * 3600000,
          labels,
          messages: Array.from({ length: 3 }, (_, j) => ({
            ...structuredClone(seed.messages[0]),
            id: `m${i}-${j}`,
            from: {
              name: i === 1 ? "Me" : `Sender ${i}`,
              email: i === 1 ? account.email : `sender${i}@example.com`,
            },
            to: account.email,
            cc: "copy@example.com",
            subject: `Keyboard conversation ${String(i).padStart(2, "0")}`,
            date: Date.now() - 100000 + j * 1000,
            labels,
            unsubscribe: "https://example.com/unsubscribe",
            text: "Read the notes. Meet October 20, 2026 at 10am.",
            html: `<p>Read <a href="https://example.com/notes">the notes</a>.</p><p>Meet October 20, 2026 at 10am.</p><p>${"Local readable content. ".repeat(35)}</p>`,
            attachments: [
              {
                filename: "notes.txt",
                mimeType: "text/plain",
                size: 4,
                data: "dGVzdA==",
              },
            ],
          })),
        };
      }),
    };
  }
  service = new MailService({
    storage: {
      get: async () => structuredClone(db),
      set: async (next: any) => {
        db = structuredClone(next);
      },
    },
    auth: {
      token: async () => {
        throw Error("External token access forbidden");
      },
    },
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("**/api/rpc", async (route) => {
    const { method, args } = route.request().postDataJSON();
    calls.push({ method, args });
    let data: any;
    try {
      if (method === "CALENDAR_LIST")
        data = {
          connected: true,
          events: events.filter(
            (e) =>
              Date.parse(e.start.dateTime || e.start.date) <
                Date.parse(args.end) &&
              Date.parse(e.end.dateTime || e.end.date) > Date.parse(args.start),
          ),
        };
      else if (method === "CALENDAR_CREATE") {
        const event = calendarEvent(eventInput(args.event));
        data = events.find((e) => e.id === event.id) || event;
        if (!events.some((e) => e.id === event.id)) events.push(event);
      } else {
        data = await service.call(method, args);
        if (data?.accounts) data.platform = { mode: "web", aiEnabled: false };
      }
      await route.fulfill({ json: { ok: true, data } });
    } catch (e) {
      await route.fulfill({
        status: 400,
        json: { ok: false, error: (e as Error).message },
      });
    }
  });
  // Shortcuts inside one mailbox. The nine test accounts reuse thread ids,
  // which real Gmail accounts never do, so the combined inbox is not used.
  await page.goto("/preview?transport=server&account=test-1");
  await expect(row(page)).toBeVisible();
});
test.afterEach(async ({ page }) => {
  expect(calls.some((c) => c.method === "AI")).toBe(false);
});

test("⌘K — command menu is centered, aligned and executes a command", async ({
  page,
}) => {
  await key(page, "Meta+k");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const layout = await dialog.evaluate((e) => {
    const b = e.getBoundingClientRect();
    return {
      x: b.x,
      y: b.y,
      w: b.width,
      h: b.height,
      vw: innerWidth,
      vh: innerHeight,
    };
  });
  expect(Math.abs(layout.x + layout.w / 2 - layout.vw / 2)).toBeLessThan(2);
  expect(layout.y).toBeGreaterThan(20);
  expect(layout.y + layout.h).toBeLessThan(layout.vh);
  const positions = await page
    .locator('[data-slot="command-item"]')
    .evaluateAll((rows) =>
      rows.slice(0, 8).map((e) => ({
        height: e.getBoundingClientRect().height,
        label: e.children[1].getBoundingClientRect().left,
        shortcut: e
          .querySelector('[data-slot="command-shortcut"]')!
          .getBoundingClientRect().right,
      })),
    );
  expect(new Set(positions.map((x) => Math.round(x.label))).size).toBe(1);
  expect(positions.every((x) => x.height >= 35 && x.height <= 43)).toBe(true);
  expect(new Set(positions.map((x) => Math.round(x.shortcut))).size).toBe(1);
  await page.getByRole("combobox").fill("Compose");
  await key(page, "Enter");
  await expect(body(page)).toBeVisible();
  await page.screenshot({ path: "evidence/shortcuts-2026-10-17/compose.png" });
});
test("/ — opens search and returns matching conversations", async ({
  page,
}) => {
  await key(page, "/");
  await page
    .getByRole("textbox", { name: "Search mail" })
    .fill('"Keyboard conversation 04"');
  await key(page, "Enter");
  await expect(page.locator(".message-row")).toHaveCount(1);
  await expect(row(page)).toContainText("conversation 04");
});
test("Z — reverses the prior archive", async ({ page }) => {
  await key(page, "e");
  await expect
    .poll(() => db.mail["test-1"].threads[0].labels.includes("INBOX"))
    .toBe(false);
  await key(page, "z");
  await expect
    .poll(() => db.mail["test-1"].threads[0].labels.includes("INBOX"))
    .toBe(true);
  await expect(page.locator(".message-row").first()).toContainText(
    "conversation 00",
  );
});
test("X — selects and clears the current conversation", async ({ page }) => {
  await key(page, "x");
  await expect(row(page).locator(".select-box")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await key(page, "x");
  await expect(row(page).locator(".select-box")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});
for (const k of ["Shift+j", "Shift+k"])
  test(`${k} — extends selection`, async ({ page }) => {
    if (k === "Shift+k") await key(page, "j");
    await key(page, k);
    await expect(page.locator(".selection-bar")).toContainText("2 selected");
  });
test("Esc — clears a selection", async ({ page }) => {
  await key(page, "x");
  await key(page, "Escape");
  await expect(page.locator(".selection-bar")).toHaveCount(0);
});
for (const [k, count] of [
  ["Meta+a", 38],
  ["Meta+Shift+a", 40],
] as const)
  test(`${k} — selects the required range`, async ({ page }) => {
    await key(page, "j");
    await key(page, "j");
    await key(page, k);
    await expect(page.locator(".selection-bar")).toContainText(
      `${count} selected`,
    );
  });
for (const [k, add, remove] of [
  ["e", "", "INBOX"],
  ["Shift+e", "INBOX", ""],
  ["s", "STARRED", ""],
  ["u", "", "UNREAD"],
  ["#", "TRASH", "INBOX"],
  ["!", "SPAM", "INBOX"],
  ["Shift+m", "MUTED", "INBOX"],
] as const)
  test(`${k} — updates the selected conversation`, async ({ page }) => {
    await key(page, k);
    await expect
      .poll(() => {
        const t = db.mail["test-1"].threads.find((t: any) => t.id === "t0");
        return (
          (!add || t.labels.includes(add)) &&
          (!remove || !t.labels.includes(remove))
        );
      })
      .toBe(true);
  });
test("H — sets a durable reminder", async ({ page }) => {
  await key(page, "h");
  await expect(page.getByRole("dialog")).toContainText("Remind");
  await page.getByRole("button", { name: /In one hour/ }).click();
  await expect.poll(() => db.jobs.length).toBe(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("⌘U — opens sender unsubscribe links for review", async ({ page }) => {
  await read(page);
  await key(page, "Meta+u");
  await expect(page.getByRole("dialog")).toContainText("Unsubscribe");
  await expect(
    page.getByRole("link", { name: /example.com\/unsubscribe/ }),
  ).toBeVisible();
});
for (const [k, title] of [
  ["l", "Label as…"],
  ["v", "Move to…"],
] as const)
  test(`${k} — opens and applies a label`, async ({ page }) => {
    await key(page, k);
    await expect(page.getByRole("dialog")).toContainText(title);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Finance", exact: true })
      .click();
    await expect
      .poll(() => db.mail["test-1"].threads[0].labels.includes("Finance"))
      .toBe(true);
    if (k === "v")
      expect(db.mail["test-1"].threads[0].labels).not.toContain("INBOX");
  });
async function labelView(p: Page) {
  await folder(p, "l");
  await p
    .getByRole("dialog")
    .getByRole("button", { name: "Projects", exact: true })
    .click();
  await expect(row(p)).toBeVisible();
}
for (const [k, next] of [
  ["y", 0],
  ["[", 1],
  ["]", 0],
] as const)
  test(`${k} — removes the current label and keeps the intended position`, async ({
    page,
  }) => {
    await labelView(page);
    if (k === "]") await key(page, "j");
    await key(page, k);
    const removed = k === "]" ? 1 : 0;
    await expect
      .poll(() =>
        db.mail["test-1"].threads[removed].labels.includes("Projects"),
      )
      .toBe(false);
    if (k !== "y")
      await expect(row(page)).toContainText(`conversation 0${next}`);
  });
test("Shift+Y — removes user labels", async ({ page }) => {
  await key(page, "Shift+y");
  await expect
    .poll(() => db.mail["test-1"].threads[0].labels.includes("Projects"))
    .toBe(false);
});
for (const [k, view] of [
  ["i", "Inbox"],
  ["o", "Other"],
  ["s", "Starred"],
  ["d", "Drafts"],
  ["t", "Sent"],
  ["e", "Done"],
  ["h", "Reminders"],
  ["m", "Muted"],
  [";", "Snippets"],
  ["!", "Spam"],
  ["#", "Trash"],
  ["a", "All"],
  ["l", "Go to label"],
] as const)
  test(`G ${k} — opens ${view}`, async ({ page }) => {
    await folder(page, k);
    if (k === "l") await expect(page.getByRole("dialog")).toContainText(view);
    // Inbox tabs show as a selected tab; folders show as the page title.
    else if (["Inbox", "Other"].includes(view))
      await expect(page.getByRole("tab", { name: new RegExp(`^${view === "Inbox" ? "All" : view}`) })).toHaveAttribute("aria-selected", "true");
    else
      await expect(
        page.getByRole("heading", { level: 1, name: view === "All" ? "All mail" : view }),
      ).toBeVisible();
  });
for (const [k, query] of [
  ["Shift+u", "is:unread"],
  ["Shift+s", "is:starred"],
  ["Shift+i", "is:important"],
] as const)
  test(`${k} — applies ${query}`, async ({ page }) => {
    await key(page, k);
    await expect(
      page.getByRole("textbox", { name: "Search mail" }),
    ).toHaveValue(query);
    await expect
      .poll(() =>
        calls.some((c) => c.method === "LIST" && c.args.query === query),
      )
      .toBe(true);
  });
test("Shift+R — shows only sent conversations waiting for a reply", async ({
  page,
}) => {
  await key(page, "Shift+r");
  await expect(
    page.getByRole("heading", { level: 1, name: "No Reply" }),
  ).toBeVisible();
  await expect(page.locator(".message-row")).toHaveCount(1);
  await expect(row(page)).toContainText("conversation 01");
});
for (const [k, index] of [
  ["j", 1],
  ["k", 0],
] as const)
  test(`${k} — moves between conversations`, async ({ page }) => {
    if (k === "k") await key(page, "j");
    await key(page, k);
    await expect(row(page)).toContainText(`conversation 0${index}`);
  });
for (const k of ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"])
  test(`${k} — moves focus in the appropriate area`, async ({ page }) => {
    if (k === "ArrowUp") await key(page, "j");
    if (k === "ArrowRight") {
      await key(page, "ArrowLeft");
      await expect(
        page.getByRole("complementary", { name: "Mailboxes", exact: true }),
      ).toBeVisible();
    }
    await key(page, k);
    if (k === "ArrowDown")
      await expect(row(page)).toContainText("conversation 01");
    if (k === "ArrowUp")
      await expect(row(page)).toContainText("conversation 00");
    if (k === "ArrowLeft")
      await expect(page.locator(".sidebar .side-item.active")).toBeFocused();
    if (k === "ArrowRight") {
      // The sidebar stays on wide screens; focus returns to the mail list.
      expect(
        await page
          .locator(".main-pane")
          .evaluate((e) => e.contains(document.activeElement)),
      ).toBe(true);
    }
  });
// Tabs run: All, Needs action, Important, Other, Calendar.
for (const [k, name] of [
  ["Tab", "Needs action"],
  ["Shift+Tab", "Calendar"],
] as const)
  test(`${k} — cycles inbox splits`, async ({ page }) => {
    await key(page, k);
    await expect(page.getByRole("tab", { name: new RegExp(`^${name}`) })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
test("Enter — opens the selected conversation", async ({ page }) => {
  await read(page);
  await expect(
    page.getByRole("heading", {
      name: "Keyboard conversation 00",
      exact: true,
    }),
  ).toBeVisible();
});
for (const [k, id] of [
  ["n", "m0-2"],
  ["p", "m0-1"],
] as const)
  test(`${k} — moves between messages`, async ({ page }) => {
    await read(page);
    if (k === "n") await key(page, "p");
    await key(page, k);
    await expect(page.locator(`[data-message-id="${id}"]`)).toBeInViewport();
  });
for (const [k, count] of [
  ["o", 3],
  ["Shift+o", 0],
] as const)
  test(`${k} — expands or collapses messages`, async ({ page }) => {
    await read(page);
    await key(page, k);
    await expect(page.locator(".email-card.collapsed")).toHaveCount(count);
  });
test("⌘O — opens links and attachments", async ({ page }) => {
  await read(page);
  await key(page, "Meta+o");
  await expect(page.getByRole("dialog")).toContainText("Links");
  await expect(page.getByRole("dialog")).toContainText("notes.txt");
});
test("Tab / Shift Tab — cycle real links, detected dates and attachments", async ({
  page,
}) => {
  await read(page);
  const frame = page.frameLocator(".html-email");
  await expect(frame.locator("[data-mail-date]")).toHaveCount(1);
  await key(page, "Tab");
  await expect(
    frame.getByRole("link", { name: "the notes", exact: true }),
  ).toBeFocused();
  await key(page, "Tab");
  await expect(frame.locator("[data-mail-date]")).toBeFocused();
  await key(page, "Shift+Tab");
  await expect(
    frame.getByRole("link", { name: "the notes", exact: true }),
  ).toBeFocused();
  await key(page, "Tab");
  await key(page, "Enter");
  await expect(page.locator(".calendar-panel h2")).toContainText(
    "Oct 20, 2026",
  );
});
for (const [k, pre] of [
  ["Space", false],
  ["Shift+Space", true],
  ["Meta+ArrowDown", false],
  ["Meta+ArrowUp", true],
] as const)
  test(`${k} — scrolls the mail list`, async ({ page }) => {
    const list = page.locator(".message-list");
    if (pre) {
      await key(page, "Meta+ArrowDown");
      await expect
        .poll(() => list.evaluate((e) => e.scrollTop))
        .toBeGreaterThan(100);
    }
    await key(page, k);
    if (pre)
      await expect
        .poll(() => list.evaluate((e) => e.scrollTop))
        .toBeLessThan(100);
    else
      await expect
        .poll(() => list.evaluate((e) => e.scrollTop))
        .toBeGreaterThan(100);
  });
for (let i = 1; i <= 9; i++)
  test(`Ctrl ${i} — switches to account ${i}`, async ({ page }) => {
    await key(page, `Control+${i}`);
    await expect.poll(() => db.activeAccountId).toBe(`test-${i}`);
    await expect(page.locator(".aside-account")).toContainText(
      `account${i}@example.com`,
    );
  });
test("Ctrl / — copies the current page link", async ({ page }) => {
  await key(page, "Control+/");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("/preview?transport=server");
});
for (const [k, mode] of [
  ["c", "compose"],
  ["r", "reply"],
  ["Enter", "all"],
  ["f", "forward"],
] as const)
  test(`${k} — opens ${mode}`, async ({ page }) => {
    if (k !== "c") await read(page);
    await key(page, k);
    await expect(body(page)).toBeVisible();
    if (k === "r")
      await expect(
        page.getByRole("textbox", { name: "To", exact: true }),
      ).toHaveValue("sender0@example.com");
    if (k === "Enter")
      await expect(
        page.getByRole("textbox", { name: "Cc", exact: true }),
      ).toHaveValue("copy@example.com");
    if (k === "f")
      await expect(
        page.getByRole("textbox", { name: "Subject", exact: true }),
      ).toHaveValue(/^Fwd:/);
  });
for (const [k, field] of [
  ["o", "To"],
  ["c", "Cc"],
  ["b", "Bcc"],
  ["s", "Subject"],
  ["m", "Message"],
] as const)
  test(`⌘Shift ${k.toUpperCase()} — focuses ${field}`, async ({ page }) => {
    await compose(page);
    await key(page, `Meta+Shift+${k}`);
    await expect(
      page.getByRole("textbox", { name: field, exact: true }),
    ).toBeFocused();
  });
test("⌘Shift F — selects another sender and keeps the old draft", async ({
  page,
}) => {
  await draft(page);
  await key(page, "Meta+Shift+f");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /account2@example.com/ })
    .click();
  await expect(page.locator("#compose-from option:checked, .compose-from").first()).toContainText(
    "account2@example.com",
  );
  await expect
    .poll(() => db.drafts.filter((d: any) => d.accountId === "test-1").length)
    .toBe(1);
});
test("⌘Shift A — attaches a selected local file", async ({ page }) => {
  await compose(page);
  const chooser = page.waitForEvent("filechooser");
  await key(page, "Meta+Shift+a");
  await (
    await chooser
  ).setFiles({
    name: "keyboard.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Local attachment"),
  });
  await expect(page.locator(".compose-attachments")).toContainText(
    "keyboard.txt",
  );
});
test("⌘Shift , — confirms and discards the draft", async ({ page }) => {
  await draft(page);
  await key(page, "Meta+Shift+,");
  await expect(page.getByRole("dialog")).toContainText("Discard this draft?");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(page.locator("#compose-form")).toHaveCount(0);
  await expect.poll(() => db.drafts.length).toBe(0);
});
test("⌘Shift I — moves To and Cc to Bcc", async ({ page }) => {
  await draft(page);
  await page.getByRole("button", { name: "Cc Bcc", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Cc", exact: true })
    .fill("cc@example.com");
  await key(page, "Meta+Shift+i");
  await expect(
    page.getByRole("textbox", { name: "To", exact: true }),
  ).toHaveValue("");
  await expect(
    page.getByRole("textbox", { name: "Cc", exact: true }),
  ).toHaveValue("");
  await expect(
    page.getByRole("textbox", { name: "Bcc", exact: true }),
  ).toHaveValue("test@example.com, cc@example.com");
});
for (const [k, title] of [
  ["h", "Remind"],
  ["l", "Send later"],
] as const)
  test(`⌘Shift ${k.toUpperCase()} — opens ${title}`, async ({ page }) => {
    await draft(page);
    await key(page, `Meta+Shift+${k}`);
    await expect(page.getByRole("dialog")).toContainText(title);
    if (k === "h") {
      await page.getByRole("button", { name: /In one hour/ }).click();
      await expect(page.locator(".compose-footer")).toContainText("Remind");
    } else {
      await page.getByRole("button", { name: /In one hour/ }).click();
      await expect.poll(() => db.jobs.length).toBe(1);
      expect(db.jobs[0].when).toBeGreaterThan(Date.now() + 3500000);
    }
  });
for (const k of [";", "Meta+;"])
  test(`${k} — inserts a snippet`, async ({ page }) => {
    await compose(page);
    await body(page).focus();
    await key(page, k);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Thanks/ })
      .click();
    await expect(body(page)).toContainText("Thank you for checking.");
  });
test(":smile: — inserts a Unicode emoji", async ({ page }) => {
  await compose(page);
  await body(page).pressSequentially(":smile:");
  await expect(body(page)).toContainText("😄");
});
for (const k of ["Meta+Enter", "Meta+Shift+Enter", "Meta+Shift+z"])
  test(`${k} — queues the correct send variant with local test data`, async ({
    page,
  }) => {
    if (k === "Meta+Shift+Enter") {
      await read(page);
      await key(page, "r");
      await body(page).fill("Local test reply.");
    } else await draft(page);
    await key(page, k);
    await expect(page.locator("#compose-form")).toHaveCount(0);
    await expect
      .poll(() => calls.filter((c) => c.method === "QUEUE_SEND").length)
      .toBe(1);
    const send = calls.find((c) => c.method === "QUEUE_SEND")!;
    expect(send.args.instant === true).toBe(k === "Meta+Shift+z");
    if (k === "Meta+Shift+Enter")
      expect(
        calls.some(
          (c) => c.method === "QUEUE_MODIFY" && c.args.plans.some((p: any) => p.remove.includes("INBOX")),
        ),
      ).toBe(true);
  });
for (const [k, pre] of [
  ["Shift+c", false],
  ["Shift+r", true],
  ["Shift+Enter", true],
  ["Shift+f", true],
  ["Meta+Shift+p", false],
  ["Meta+/", false],
] as const)
  test(`${k} — opens a separate draft window`, async ({ page, context }) => {
    if (pre) await read(page);
    if (k.startsWith("Meta")) await draft(page);
    const next = context.waitForEvent("page");
    await key(page, k);
    const popup = await next;
    await expect(body(popup)).toBeVisible();
    await expect(page.locator("#compose-form")).toHaveCount(0);
    if (k === "Meta+/")
      await expect(
        page.getByRole("textbox", { name: "Search mail" }),
      ).toBeVisible();
    if (k === "Meta+Shift+p") {
      await key(popup, "Meta+Shift+p");
      await expect(body(page)).toContainText("Local keyboard test.");
    } else await popup.close();
  });
test("⌘D — switches away from and back to the saved draft", async ({
  page,
}) => {
  await draft(page);
  await key(page, "Meta+d");
  await expect(body(page)).toHaveCount(0);
  await key(page, "Meta+d");
  await expect(body(page)).toContainText("Local keyboard test.");
});
for (const [k, tag] of [
  ["Meta+b", "strong"],
  ["Meta+i", "em"],
  ["Meta+u", "u"],
  ["Meta+Shift+x", "s"],
  ["Meta+Shift+7", "ol"],
  ["Meta+Shift+8", "ul"],
  ["Meta+Shift+9", "blockquote"],
] as const)
  test(`${k} — formats draft text`, async ({ page }) => {
    await compose(page);
    await body(page).fill("Format this");
    await key(page, "Meta+a");
    await key(page, k);
    await expect(body(page).locator(tag)).toContainText("Format this");
  });
test("⌘K in draft text — creates a hyperlink", async ({ page }) => {
  await compose(page);
  await body(page).fill("Read notes");
  await key(page, "Meta+a");
  await key(page, "Meta+k");
  await page
    .getByRole("textbox", { name: "Link URL", exact: true })
    .fill("https://example.com");
  await page.getByRole("button", { name: "Apply link" }).click();
  await expect(body(page).getByRole("link")).toHaveAttribute(
    "href",
    "https://example.com",
  );
});
test("⌘O in draft text — opens text color", async ({ page }) => {
  await compose(page);
  await body(page).fill("Color this");
  await key(page, "Meta+a");
  const color = page.getByLabel("Text color", { exact: true });
  await color.evaluate((e) =>
    e.addEventListener("click", () => e.setAttribute("data-opened", "true")),
  );
  await key(page, "Meta+o");
  await expect(color).toHaveAttribute("data-opened", "true");
  await color.fill("#905132");
  await expect(body(page).locator('[style*="color"]')).toContainText(
    "Color this",
  );
});
for (const [indent, outdent] of [
  ["Tab", "Shift+Tab"],
  ["Meta+]", "Meta+["],
] as const)
  test(`${indent} / ${outdent} — indent and outdent a list`, async ({
    page,
  }) => {
    await compose(page);
    await body(page).fill("First");
    await key(page, "Meta+Shift+8");
    await key(page, "End");
    await key(page, "Enter");
    await page.keyboard.type("Second");
    await key(page, indent);
    await expect(body(page).locator("li li")).toContainText("Second");
    await key(page, outdent);
    await expect(body(page).locator("li li")).toHaveCount(0);
  });
test("Esc — returns from reader to the inbox", async ({ page }) => {
  await read(page);
  await key(page, "Escape");
  await expect(page.locator(".thread-scroll")).toHaveCount(0);
  await expect(row(page)).toBeVisible();
});
test("0 — opens calendar day without changing the inbox", async ({ page }) => {
  await key(page, "0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
  await expect(row(page)).toContainText("conversation 00");
  await page.screenshot({
    path: "evidence/shortcuts-2026-10-17/calendar-day.png",
  });
});
test("0 0 — opens calendar week", async ({ page }) => {
  await key(page, "0");
  await key(page, "0");
  await expect(page.locator(".calendar-day")).toHaveCount(7);
  await page.screenshot({
    path: "evidence/shortcuts-2026-10-17/calendar-week.png",
  });
});
for (const k of ["p", "-", "n", "="])
  test(`${k} — moves the calendar day and week`, async ({ page }) => {
    await key(page, "0");
    await expect(page.locator(".calendar-day")).toHaveCount(1);
    const first = await page
      .locator(".calendar-day")
      .getAttribute("aria-label");
    await key(page, k);
    await expect
      .poll(() => page.locator(".calendar-day").getAttribute("aria-label"))
      .not.toBe(first);
    const d = Date.parse(first!);
    expect(
      Date.parse(
        (await page.locator(".calendar-day").getAttribute("aria-label"))!,
      ) - d,
    ).toBe((k === "p" || k === "-" ? -1 : 1) * 86400000);
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(page.locator(".calendar-day")).toHaveCount(7);
    const week = await page
      .locator(".calendar-day")
      .first()
      .getAttribute("aria-label");
    await key(page, k);
    await expect
      .poll(() =>
        page.locator(".calendar-day").first().getAttribute("aria-label"),
      )
      .not.toBe(week);
    expect(
      Date.parse(
        (await page
          .locator(".calendar-day")
          .first()
          .getAttribute("aria-label"))!,
      ) - Date.parse(week!),
    ).toBe((k === "p" || k === "-" ? -7 : 7) * 86400000);
  });
test("T — returns to today", async ({ page }) => {
  await key(page, "0");
  await key(page, "n");
  await key(page, "t");
  await expect(page.locator(".calendar-panel h2")).toContainText(
    new Date().toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
  );
});
test("B — creates an event and reads it after closing and reopening calendar", async ({
  page,
}) => {
  await key(page, "0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
  await key(page, "b");
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Local calendar verification");
  await page.getByRole("button", { name: "Save event", exact: true }).click();
  await expect(page.locator(".calendar-event")).toContainText(
    "Local calendar verification",
  );
  await key(page, "Escape");
  await key(page, "0");
  await expect(page.locator(".calendar-event")).toContainText(
    "Local calendar verification",
  );
  expect(events).toHaveLength(1);
  expect(events[0]).not.toHaveProperty("attendees");
});
test("calendar keys do not run while typing an event title", async ({
  page,
}) => {
  await key(page, "0");
  await key(page, "b");
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("t p n b 0");
  await expect(
    page.getByRole("textbox", { name: "Title", exact: true }),
  ).toHaveValue("t p n b 0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
});
test("G T keeps its folder meaning while calendar is open", async ({
  page,
}) => {
  await key(page, "0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
  await folder(page, "t");
  await expect(row(page)).toContainText("conversation 01");
  await expect(page.locator(".message-row")).toHaveCount(1);
});
test("B from a message opens an empty manual event with no guests", async ({
  page,
}) => {
  await read(page);
  await key(page, "b");
  await expect(page.getByRole("form", { name: "Create event" })).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Title", exact: true }),
  ).toHaveValue("");
  await expect(page.locator(".calendar-form")).toContainText(
    "No guests or invitations",
  );
  expect(calls.some((c) => c.method === "CALENDAR_CREATE")).toBe(false);
});
test("T opens today from the inbox", async ({ page }) => {
  await key(page, "t");
  await expect(page.locator(".calendar-panel h2")).toContainText(
    new Date().toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
  );
  await expect(row(page)).toContainText("conversation 00");
});
test("calendar and reader keep separate navigation focus", async ({ page }) => {
  await read(page);
  await key(page, "0");
  const date = await page.locator(".calendar-day").getAttribute("aria-label");
  await page.locator(".calendar-panel h2").focus();
  await key(page, "Tab");
  await expect(
    page.getByRole("button", { name: "Previous calendar period" }),
  ).toBeFocused();
  await page.locator(".message-expand").last().focus();
  await key(page, "p");
  await expect(page.locator(".message-expand").nth(1)).toBeFocused();
  await key(page, "n");
  await expect(page.locator(".message-expand").last()).toBeFocused();
  await expect(page.locator(".calendar-day")).toHaveAttribute(
    "aria-label",
    date!,
  );
});
test("plain mail cycles links, dates and attachments and Enter activates them", async ({
  page,
}) => {
  const message = db.mail["test-1"].threads[0].messages[2];
  message.html = "";
  delete message.visibleText;
  message.text =
    "Read https://example.com/notes. Meet October 20, 2026 at 10am.";
  await read(page);
  const link = page.locator('.plain-body a[href="https://example.com/notes"]');
  const date = page.locator(".plain-body [data-mail-date]");
  await expect(date).toHaveCount(1);
  await key(page, "Tab");
  await expect(link).toBeFocused();
  await key(page, "Tab");
  await expect(date).toBeFocused();
  await key(page, "Tab");
  await expect(page.locator(".attachments button")).toBeFocused();
  const download = page.waitForEvent("download");
  await key(page, "Enter");
  expect((await download).suggestedFilename()).toBe("notes.txt");
  await key(page, "Shift+Tab");
  await expect(date).toBeFocused();
  await key(page, "Enter");
  await expect(page.locator(".calendar-panel h2")).toContainText(
    "Oct 20, 2026",
  );
  await expect(body(page)).toHaveCount(0);
});
test("O expands the message selected with an arrow key", async ({ page }) => {
  await read(page);
  await page.locator(".message-expand").last().focus();
  await key(page, "ArrowUp");
  const header = page.locator(".message-expand").nth(1);
  await expect(header).toBeFocused();
  await key(page, "o");
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await key(page, "p");
  await expect(page.locator(".message-expand").first()).toBeFocused();
  await key(page, "o");
  await expect(page.locator(".message-expand").first()).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});
test("mail surfaces hide legacy bookkeeping labels and keep the inbox unchanged", async ({
  page,
}) => {
  await key(page, "ArrowLeft");
  await expect(page.locator(".sidebar")).not.toContainText(/superhuman/i);
  await key(page, "Escape");
  await key(page, "l");
  await expect(page.getByRole("dialog")).not.toContainText(/superhuman/i);
  await key(page, "Escape");
  await read(page);
  await expect(page.locator(".thread-labels")).not.toContainText(/superhuman/i);
  const frame = page.frameLocator(".html-email");
  const padding = await frame
    .locator("html")
    .evaluate((e) => getComputedStyle(e).paddingLeft);
  expect(parseInt(padding)).toBeGreaterThanOrEqual(20);
  expect(
    await page
      .locator(".html-email")
      .evaluate((e) => parseFloat(getComputedStyle(e).borderRadius)),
  ).toBeGreaterThanOrEqual(8);
  await page.screenshot({ path: "evidence/shortcuts-2026-10-17/reader.png" });
});

for (const chord of [
  "Meta+n",
  "Meta+t",
  "Meta+Shift+]",
  "Meta+Shift+[",
  ...Array.from({ length: 9 }, (_, i) => `Meta+${i + 1}`),
  "Meta+w",
  "Meta+=",
  "Meta+-",
  "Meta+0",
])
  test(`${chord} — leaves the browser control available`, async ({ page }) => {
    // These controls belong to the browser, not the page. Confirm that mail's
    // key handler does not consume them. Browser chrome itself is not emulated.
    await page.evaluate(() =>
      document.addEventListener(
        "keydown",
        (event) =>
          queueMicrotask(
            () =>
              (document.documentElement.dataset.browserControlPrevented =
                String(event.defaultPrevented)),
          ),
        { once: true },
      ),
    );
    await key(page, chord);
    await expect(page.locator("html")).toHaveAttribute(
      "data-browser-control-prevented",
      "false",
    );
  });
test("four-arrow focus also works inside navigation and across the right pane", async ({
  page,
}) => {
  await key(page, "ArrowLeft");
  const active = page.locator(".sidebar .side-item.active");
  await expect(active).toBeFocused();
  await key(page, "ArrowDown");
  await expect(page.locator(".sidebar .side-item.active + .side-item")).toBeFocused();
  await key(page, "ArrowUp");
  await expect(active).toBeFocused();
  await key(page, "ArrowRight");
  await key(page, "ArrowRight");
  expect(
    await page
      .locator(".context-pane")
      .evaluate((e) => e.contains(document.activeElement)),
  ).toBe(true);
  await key(page, "ArrowLeft");
  await expect(row(page).locator(".row-open")).toBeFocused();
});
test("calendar state clears when switching mailboxes", async ({ page }) => {
  await key(page, "0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
  await key(page, "Control+2");
  await expect(page.locator(".calendar-panel")).toHaveCount(0);
  await key(page, "0");
  await expect
    .poll(
      () =>
        calls.filter((c) => c.method === "CALENDAR_LIST").at(-1)?.args
          .accountId,
    )
    .toBe("test-2");
});
test("? opens shortcut help with no AI controls", async ({ page }) => {
  await key(page, "?");
  await expect(page.getByRole("dialog")).toContainText("Calendar");
  await expect(page.getByRole("dialog")).not.toContainText(
    /Superhuman|Ask AI|Claude|Anthropic/,
  );
});
test("the command menu fits a small viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await key(page, "Meta+k");
  await expect
    .poll(async () =>
      page.getByRole("dialog").evaluate((e) => {
        const r = e.getBoundingClientRect();
        return (
          r.left >= 0 &&
          r.right <= innerWidth &&
          r.top >= 0 &&
          r.bottom <= innerHeight
        );
      }),
    )
    .toBe(true);
});

test("calendar panes fit the viewport and all-day events stay above timed slots", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1120, height: 800 });
  await key(page, "0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
  expect(
    await page
      .locator(".calendar-panel")
      .evaluate((e) => e.getBoundingClientRect().right <= innerWidth),
  ).toBe(true);
  await key(page, "b");
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("All-day test");
  await page.getByLabel("All day", { exact: true }).check();
  await page.getByRole("button", { name: "Save event", exact: true }).click();
  await expect(page.locator(".calendar-all-day-events")).toContainText(
    "All-day test",
  );
  await expect(page.locator(".calendar-event")).toHaveCount(0);
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.locator(".calendar-day")).toHaveCount(7);
  expect(
    await page
      .locator(".calendar-panel")
      .evaluate((e) => e.getBoundingClientRect().right <= innerWidth),
  ).toBe(true);
});
