import { test, expect } from "@playwright/test";
import fs from "node:fs";
const base = "http://127.0.0.1:3000";
test("the Bcc shortcut moves both To and Cc without sending", async ({
  page,
}) => {
  await page.goto("/preview");
  await page.getByRole("button", { name: "Compose (C)", exact: true }).click();
  await page
    .getByRole("textbox", { name: "To", exact: true })
    .fill("to@example.com");
  // Cc and Bcc stay hidden until asked for.
  await page.getByRole("button", { name: "Cc Bcc", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Cc", exact: true })
    .fill("cc@example.com");
  await page
    .getByRole("textbox", { name: "Bcc", exact: true })
    .fill("existing@example.com");
  await page.keyboard.press("Meta+Shift+i");
  await expect(
    page.getByRole("textbox", { name: "To", exact: true }),
  ).toHaveValue("");
  await expect(
    page.getByRole("textbox", { name: "Cc", exact: true }),
  ).toHaveValue("");
  await expect(
    page.getByRole("textbox", { name: "Bcc", exact: true }),
  ).toHaveValue("existing@example.com, to@example.com, cc@example.com");
  await expect(page.locator("#compose-form")).toBeVisible();
});
test("React owns the preserved inbox and has no AI or hydration errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/preview");
  await expect(page.locator('[data-renderer="react"]')).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Compose (C)", exact: true }),
  ).toBeVisible();
  // AI is opt-in: with it off, no AI actions appear, only its settings switch.
  await expect(page.getByRole("button", { name: /Write with AI|Polish|Summar/ })).toHaveCount(0);
  await expect(page.locator(".side-ai")).toHaveText("AI off");
  await expect(page.locator('script[src*="workspace.js"]')).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.screenshot({ path: "evidence/react-mail-2026-10-17/inbox.png" });
});
test("inline reply preserves the conversation, rich text and durable draft", async ({
  page,
}) => {
  await page.goto("/preview");
  await page
    .getByRole("button", { name: /Maya Patel Q4 planning/ })
    .first()
    .click();
  await page.keyboard.press("r");
  await expect(page.locator(".inline-reply")).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Q4 planning — a few decisions",
      exact: true,
    }),
  ).toBeVisible();
  const body = page.getByRole("textbox", { name: "Message", exact: true });
  await body.fill("A clear reply from the React editor.");
  await body.press("Meta+a");
  await body.press("Meta+b");
  await expect(body.locator("strong")).toContainText("A clear reply");
  await page.screenshot({
    path: "evidence/react-mail-2026-10-17/reader-inline.png",
  });
  await page.keyboard.press("Meta+Shift+c");
  await expect(
    page.getByRole("textbox", { name: "Cc", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".inline-reply")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await page.getByRole("button", { name: /Re: Q4 planning/ }).click();
  await expect(body).toHaveText("A clear reply from the React editor.");
  await expect(body.locator("strong")).toContainText("A clear reply");
  await page.screenshot({ path: "evidence/react-mail-2026-10-17/compose.png" });
});
test("command search, folder sequences, selection and typing have separate key contexts", async ({
  page,
}) => {
  await page.goto("/preview");
  await expect(page.locator(".message-row")).not.toHaveCount(0);
  await page.keyboard.press("x");
  await page.keyboard.press("Shift+j");
  await expect(page.locator(".selection-bar")).toContainText("2 selected");
  await page.keyboard.press("Escape");
  await expect(page.locator(".selection-bar")).toHaveCount(0);
  await page.keyboard.press("Meta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("combobox").fill("Compose");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("textbox", { name: "To", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "To", exact: true })
    .fill("user@example.com");
  const body = page.getByRole("textbox", { name: "Message", exact: true });
  await body.fill("c e r j k x g d");
  await expect(body).toContainText("c e r j k x g d");
  await expect(page.locator("#compose-form")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#compose-form")).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(
    page.getByRole("heading", { name: "Starred", level: 1 }),
  ).toBeVisible();
});
test("the private reported thread collapses history and resizes on quote expansion", async ({
  page,
}) => {
  test.skip(
    process.env.SIMPLEHUMAN_PRIVATE_AUDIT !== "1",
    "Private local capture is opt-in.",
  );
  const capture = JSON.parse(
    fs.readFileSync(".local/mail-fixtures/capture.json", "utf8"),
  );
  const raw = capture.threads.reduce((a: any, b: any) =>
    a.messages.length > b.messages.length ? a : b,
  );
  const subject = raw.messages[0].payload.headers.find(
    (h: any) => h.name.toLowerCase() === "subject",
  ).value;
  const external: string[] = [];
  page.on("request", (r) => {
    const host = new URL(r.url()).hostname;
    if (host && host !== "127.0.0.1") external.push(host);
  });
  await page.goto("/audit");
  await page.getByRole("button").filter({ hasText: subject }).first().click();
  await expect(page.locator(".email-card")).toHaveCount(raw.messages.length);
  await expect(page.locator(".email-card.collapsed")).toHaveCount(
    raw.messages.length - 1,
  );
  const frame = page.locator(".html-email");
  await expect(frame).toHaveCount(1);
  await expect(frame).toBeInViewport({ ratio: 0.9 });
  const quote = page
    .frameLocator(".html-email")
    .getByText("Show quoted text", { exact: true });
  await expect(quote).toBeVisible();
  const before = await frame.evaluate((e) => e.getBoundingClientRect().height);
  await quote.click();
  await expect
    .poll(() => frame.evaluate((e) => e.getBoundingClientRect().height))
    .toBeGreaterThan(before + 100);
  await quote.click();
  await expect
    .poll(() => frame.evaluate((e) => e.getBoundingClientRect().height))
    .toBeLessThan(before + 20);
  expect(external).toEqual([]);
  await page.keyboard.press("p");
  const previous = page.locator(".email-card").nth(raw.messages.length - 2);
  await expect(previous).toBeInViewport({ ratio: 0.9 });
  await page.keyboard.press("o");
  await expect(previous).not.toHaveClass(/collapsed/);
  await page.keyboard.press("o");
  await expect(previous).toHaveClass(/collapsed/);
  await page.keyboard.press("r");
  await expect(page.locator(".inline-reply")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await page.screenshot({
    path: ".local/evidence/react-rebuild/reported-thread-browser-test.png",
  });
});

test("sender changes copy files to the chosen account and keep the original draft", async ({
  page,
}) => {
  await page.goto("/preview");
  await expect(
    page.getByRole("button", { name: "Compose (C)", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("c");
  await page
    .getByRole("textbox", { name: "Subject", exact: true })
    .fill("Sender isolation test");
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("A draft with a separate sender.");
  await page.locator("#file-picker").setInputFiles({
    name: "sender-test.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("test"),
  });
  await expect(page.getByRole("status")).toHaveText("Saved");
  await page.keyboard.press("Meta+Shift+f");
  await expect(page.getByRole("dialog")).toBeVisible();
  const { createDatabase } = await import("../src/core/demo.js");
  const second = createDatabase().accounts[1].email;
  await page.getByRole("button", { name: second, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".aside-account")).toHaveText(second);
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toHaveText("A draft with a separate sender.");
  await expect(page.locator(".file-chip")).toContainText("sender-test.txt");
  await page.keyboard.press("Escape");
  await expect(page.locator("#compose-form")).toHaveCount(0);
  await page.keyboard.press("Control+1");
  await expect(page.locator(".aside-account")).toHaveText(
    createDatabase().accounts[0].email,
  );
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await expect(
    page.getByRole("button", { name: /Sender isolation test/ }),
  ).toBeVisible();
});
test("pop-out drafts and emoji input keep data and do not send", async ({
  page,
  context,
}) => {
  await page.goto("/preview");
  await expect(
    page.getByRole("button", { name: "Compose (C)", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("c");
  await page
    .getByRole("textbox", { name: "Subject", exact: true })
    .fill("Pop-out verification");
  const body = page.getByRole("textbox", { name: "Message", exact: true });
  await body.fill("Hello ");
  await body.pressSequentially(":smile:");
  await expect(body).toContainText("😄");
  await expect(page.getByRole("status")).toHaveText("Saved");
  const pending = context.waitForEvent("page");
  await page.keyboard.press("Meta+Shift+p");
  const popup = await pending;
  await expect(
    popup.getByRole("textbox", { name: "Subject", exact: true }),
  ).toHaveValue("Pop-out verification");
  await expect(
    popup.getByRole("textbox", { name: "Message", exact: true }),
  ).toContainText("😄");
  await popup.close();
  await expect(page.locator("#compose-form")).toHaveCount(0);
});

test("shared-draft editing and comments require review before the owner draft changes", async ({
  page,
}) => {
  const { createDatabase } = await import("../src/core/demo.js");
  const db = createDatabase();
  const state: any = {
    accounts: db.accounts.map((a) => ({ ...a, demo: false })),
    activeAccountId: db.activeAccountId,
    settings: db.settings,
    splits: db.splits,
    snippets: [],
    jobs: [],
    drafts: [],
    recent: {},
    platform: { mode: "web", aiEnabled: false },
  };
  let shared: any = null;
  await page.route("**/api/rpc", async (route) => {
    const r = route.request().postDataJSON(),
      a = r.args;
    let data: any;
    if (r.method === "BOOT") data = state;
    else if (r.method === "LIST")
      data = {
        threads: db.mail["demo-work"].threads,
        labels: [],
        nextPageToken: "",
        estimate: 12,
      };
    else if (r.method === "SAVE_DRAFT") {
      data = { ...a.draft, version: 1 };
      state.drafts = [data];
    } else if (r.method === "TEAM_OVERVIEW")
      data = {
        user: "owner",
        teams: [
          {
            id: "test-team",
            name: "Test team",
            role: "owner",
            members: [
              { id: "member-1", user: "owner", name: "Owner", role: "owner" },
            ],
            shares: shared
              ? [
                  {
                    id: shared.id,
                    title: shared.title,
                    kind: "draft",
                    authorName: "Owner",
                    revision: shared.revision,
                    canRevoke: true,
                  },
                ]
              : [],
          },
        ],
      };
    else if (r.method === "TEAM_SHARE") {
      shared = {
        id: "shared-draft",
        teamId: "test-team",
        kind: "draft",
        title: a.title,
        sourceId: a.sourceId,
        revision: 1,
        content: {
          to: a.content.to,
          cc: a.content.cc,
          bcc: a.content.bcc,
          subject: a.content.subject,
          body: a.content.body,
          html: a.content.html || "",
        },
        comments: [],
        canRevoke: true,
      };
      data = shared.id;
    } else if (r.method === "TEAM_READ") data = shared;
    else if (r.method === "TEAM_UPDATE_DRAFT") {
      shared.content = a.content;
      shared.revision++;
      data = shared.revision;
    } else if (r.method === "TEAM_COMMENT") {
      shared.comments.push({
        id: "comment-1",
        authorName: "Teammate",
        body: a.body,
        createdAt: Date.now(),
      });
      data = "comment-1";
    } else
      return route.fulfill({
        status: 400,
        json: { ok: false, error: "No external actions in this test" },
      });
    await route.fulfill({ json: { ok: true, data } });
  });
  await page.goto("/preview?transport=server");
  await page.getByRole("button", { name: "Compose (C)", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Subject", exact: true })
    .fill("Team review test");
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("Original owner draft.");
  await page.getByRole("button", { name: "More draft actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Share draft", exact: true }).click();
  await page
    .getByRole("button", { name: "Share with Test team", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Shared message", exact: true })
    .fill("A revised shared draft.");
  await page
    .getByRole("button", { name: "Save shared draft", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Comment", exact: true })
    .fill("Please review this change.");
  await page.getByRole("button", { name: "Add comment", exact: true }).click();
  await expect(page.locator(".team-comments")).toContainText(
    "Please review this change.",
  );
  expect(state.drafts[0].body).toBe("Original owner draft.");
  await page.screenshot({
    path: "evidence/react-mail-2026-10-17/shared-draft.png",
  });
  await page
    .getByRole("button", { name: "Review in my draft", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toHaveText("A revised shared draft.");
});

test("Escape closes a command dialog without closing the draft under it", async ({
  page,
}) => {
  await page.goto("/preview");
  await page.getByRole("button", { name: "Compose (C)", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Subject", exact: true })
    .fill("Keep this draft open");
  await page.keyboard.press("Meta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Subject", exact: true }),
  ).toHaveValue("Keep this draft open");
});

test("a compose reminder persists without queuing mail and can be removed", async ({
  page,
}) => {
  await page.goto("/preview");
  await page.getByRole("button", { name: "Compose (C)", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Subject", exact: true })
    .fill("Conditional reminder fixture");
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("A reminder will start after sending.");
  await page.keyboard.press("Meta+Shift+h");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Reminder condition", exact: true }),
  ).toHaveValue("no_reply");
  await page
    .getByRole("combobox", { name: "Reminder condition", exact: true })
    .selectOption("always");
  await page.getByRole("button", { name: /^In one hour/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".compose-footer")).toContainText("Remind ");
  await page.keyboard.press("Escape");
  await expect(page.locator("#compose-form")).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await page
    .getByRole("button", { name: /Conditional reminder fixture/ })
    .click();
  await page
    .locator(".compose-footer button")
    .filter({ hasText: /^Remind / })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Reminder condition", exact: true }),
  ).toHaveValue("always");
  await page
    .getByRole("button", { name: "Remove reminder", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Remind me", exact: true }),
  ).toBeVisible();
});
