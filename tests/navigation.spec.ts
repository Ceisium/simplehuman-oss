import { test, expect } from "@playwright/test";
import { mailFixture } from "./helpers/mail-fixture";
async function start(
  page: any,
  context: any,
  url = "/preview?transport=server",
) {
  const f = await mailFixture(context, 60);
  f.options.realUi = true;
  await page.goto(url);
  await expect(page.locator(".message-row")).toHaveCount(30);
  return f;
}
test("browser Back and Forward restore a message and inbox without a document reload", async ({
  page,
  context,
}) => {
  await start(page, context);
  let reloads = 0;
  page.on("request", (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) reloads++;
  });
  await page.keyboard.press("Enter");
  await expect(page.locator(".thread-header h1")).toHaveText(
    "Project update 01",
  );
  await expect(page).toHaveURL(/thread=ux-0/);
  await page.goBack();
  await expect(page.locator(".thread-scroll")).toHaveCount(0);
  await expect(page.locator(".message-row")).toHaveCount(30);
  await page.goForward();
  await expect(page.locator(".thread-header h1")).toHaveText(
    "Project update 01",
  );
  expect(reloads).toBe(0);
  await page.screenshot({
    path: "evidence/rendering-navigation-2026-10-18/mail-after.png",
  });
});
test("folders and searches have restorable URLs", async ({ page, context }) => {
  await start(page, context);
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(
    page.getByRole("heading", { name: "Starred", level: 1 }),
  ).toBeVisible();
  await expect(page).toHaveURL(/view=Starred/);
  await page.keyboard.press("/");
  const search = page.locator("#search-form input");
  await search.fill("Project update 01");
  await search.press("Enter");
  await expect(page.locator(".message-row")).toHaveCount(1);
  await expect(page).toHaveURL(/q=Project/);
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Starred", level: 1 }),
  ).toBeVisible();
  await page.goForward();
  await expect(page.locator(".message-row")).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".message-row")).toHaveCount(1);
  await expect(search).toHaveValue("Project update 01");
});
test("Calendar mode and date survive history and reload", async ({
  page,
  context,
}) => {
  await start(
    page,
    context,
    "/preview?transport=server&calendar=week&date=2026-10-20",
  );
  await expect(page.locator(".calendar-mode-week")).toBeVisible();
  await expect(page.locator(".calendar-panel h2")).toContainText("Oct 20");
  await page
    .getByRole("button", { name: "Next calendar period", exact: true })
    .click();
  await expect(page).toHaveURL(/date=2026-10-27/);
  await page.goBack();
  await expect(page.locator(".calendar-panel h2")).toContainText("Oct 20");
  await page.reload();
  await expect(page.locator(".calendar-mode-week")).toBeVisible();
  await expect(page.locator(".calendar-panel h2")).toContainText("Oct 20");
  await page
    .getByRole("button", { name: "Close calendar", exact: true })
    .click();
  await expect(page).not.toHaveURL(/calendar=/);
  await page.goBack();
  await expect(page.locator(".calendar-mode-week")).toBeVisible();
});
test("a copied message URL opens the requested account and conversation", async ({
  page,
  context,
}) => {
  const f = await mailFixture(context, 60);
  f.options.realUi = true;
  await page.goto(
    "/preview?transport=server&account=" +
      encodeURIComponent(f.account.id) +
      "&view=Important&thread=ux-3",
  );
  await expect(page.locator(".thread-header h1")).toHaveText(
    "Project update 04",
  );
  await page.reload();
  await expect(page.locator(".thread-header h1")).toHaveText(
    "Project update 04",
  );
});

test("browser Back saves a draft and Forward restores it without sending", async ({
  page,
  context,
}) => {
  const f = await start(page, context);
  await page.keyboard.press("c");
  const body = page.getByRole("textbox", { name: "Message", exact: true });
  await body.fill("A local draft kept through browser history.");
  await expect(page).toHaveURL(/draft=/);
  await page.goBack();
  await expect(page.locator("#compose-form")).toHaveCount(0);
  await page.goForward();
  await expect(body).toHaveText("A local draft kept through browser history.");
  expect(
    f.calls.some((c) =>
      ["QUEUE_SEND", "SEND", "SYNC_DRAFT"].includes(c.method),
    ),
  ).toBe(false);
});
test("history cannot switch to an account outside this workspace", async ({
  page,
  context,
}) => {
  const f = await mailFixture(context);
  f.options.realUi = true;
  await page.goto("/preview?transport=server&account=not-owned&thread=ux-0");
  await expect(page.locator(".error-state")).toContainText(
    "This account is not connected",
  );
  expect(
    f.calls.some((c) => c.method === "SWITCH" || c.method === "THREAD"),
  ).toBe(false);
});
test("Back keeps a Calendar edit until the user confirms discard", async ({
  page,
  context,
}) => {
  await start(page, context);
  await page.keyboard.press("0");
  await expect(page.locator(".calendar-panel")).toBeVisible();
  await page.getByRole("button", { name: "Event", exact: true }).click();
  await page.locator("[name=summary]").fill("Unsaved local event");
  await page.goBack();
  await expect(page.getByRole("dialog")).toContainText("Discard");
  await expect(page.locator("[name=summary]")).toHaveValue(
    "Unsaved local event",
  );
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await page.goBack();
  await expect(page.getByRole("dialog")).toContainText("Discard");
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expect(page.locator(".calendar-panel")).toHaveCount(0);
});
test("Back restores a lower inbox row and its scroll position", async ({
  page,
  context,
}) => {
  await start(page, context);
  await page.locator(".message-row").nth(24).locator(".row-open").click();
  await expect(page.locator(".thread-header h1")).toHaveText(
    "Project update 25",
  );
  await page.goBack();
  await expect(page.locator(".message-row.selected")).toBeInViewport();
  await expect(page.locator(".message-row.selected")).toContainText(
    "Project update 25",
  );
});

test("Back keeps a draft visible when its save fails", async ({
  page,
  context,
}) => {
  const f = await start(page, context);
  await page.keyboard.press("c");
  const body = page.getByRole("textbox", { name: "Message", exact: true });
  await body.fill("Keep this unsaved local draft.");
  f.options.fail.add("SAVE_DRAFT");
  await page.goBack();
  await expect(body).toHaveText("Keep this unsaved local draft.");
  await expect(page).toHaveURL(/draft=/);
  await expect(
    page.getByText("Not saved — local recovery kept", { exact: true }),
  ).toBeVisible();
});

test("account switching follows browser history and keeps mailboxes separate", async ({
  page,
  context,
}) => {
  const f = await mailFixture(context, 60, { accounts: 2 });
  f.options.realUi = true;
  await page.goto("/preview?transport=server&account=" + f.account.id);
  await expect(page.locator(".message-row")).toHaveCount(30);
  const other = f.db.accounts[1];
  await page.keyboard.press("Control+2");
  await expect(page.locator(".aside-account")).toContainText(other.email);
  await expect(page).toHaveURL(new RegExp("account=" + other.id));
  await page.goBack();
  await expect(page.locator(".aside-account")).toContainText(f.account.email);
  await expect(page.locator(".message-row")).toHaveCount(30);
  await page.goForward();
  await expect(page.locator(".aside-account")).toContainText(other.email);
  await expect(
    page
      .locator(".message-row .row-subject")
      .filter({ hasText: "Project update" }),
  ).toHaveCount(0);
});
test("Back cancels a message read that is still in flight", async ({
  page,
  context,
}) => {
  await start(page, context);
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(
    page.getByRole("heading", { name: "Starred", level: 1 }),
  ).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(page.locator(".message-row")).toHaveCount(30);
  let release!: () => void;
  await page.route("**/api/rpc", async (route) => {
    if (route.request().postDataJSON().method === "THREAD")
      await new Promise<void>((r) => (release = r));
    await route.fallback();
  });
  await page.locator(".message-row .row-open").first().click();
  await expect.poll(() => !!release).toBe(true);
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Starred", level: 1 }),
  ).toBeVisible();
  release();
  await page.waitForTimeout(200);
  await expect(page.locator(".thread-scroll")).toHaveCount(0);
  await expect(page).toHaveURL(/view=Starred/);
});
