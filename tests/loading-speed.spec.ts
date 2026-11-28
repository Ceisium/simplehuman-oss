import { test, expect } from "@playwright/test";
import { mailFixture } from "./helpers/mail-fixture";
async function boot(page: any, context: any) {
  const f = await mailFixture(context, 200);
  f.options.realUi = true;
  await page.goto("/preview?transport=server");
  await expect(page.locator(".message-row")).toHaveCount(30);
  return f;
}
test("repeat searches reuse a short metadata view and explicit refresh stays fresh", async ({
  page,
  context,
}) => {
  const f = await boot(page, context);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("/");
    await page
      .getByRole("textbox", { name: "Search mail", exact: true })
      .fill('subject:"Project update 17"');
    await page.keyboard.press("Enter");
    await expect(page.locator(".message-row")).toHaveCount(1);
    if (i < 2) {
      await page.keyboard.press("Escape");
      await expect(page.locator(".message-row")).toHaveCount(30);
    }
  }
  const searches = () =>
    f.calls.filter(
      (c) =>
        c.method === "LIST" && c.args.query === 'subject:"Project update 17"',
    );
  expect(searches()).toHaveLength(1);
  await page
    .getByRole("button", { name: "Refresh inbox", exact: true })
    .click();
  await expect.poll(() => searches().length).toBe(2);
  await expect(page.locator(".message-row")).toHaveCount(1);
});
test("reopening a Calendar day reuses its short memory view", async ({
  page,
  context,
}) => {
  const f = await boot(page, context);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("0");
    await expect(
      page.getByText("Loading calendar…", { exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".calendar-day")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Close calendar", exact: true })
      .click();
    await expect(page.locator(".calendar-panel")).toHaveCount(0);
    // Keep successive 0 presses outside the separate 00 week shortcut.
    await page.waitForTimeout(1300);
  }
  expect(f.calls.filter((c) => c.method === "CALENDAR_LIST")).toHaveLength(1);
});
test("reader display and recent history do not depend on another BOOT request", async ({
  page,
  context,
}) => {
  const f = await boot(page, context),
    boots = f.calls.filter((c) => c.method === "BOOT").length;
  f.options.fail.add("BOOT");
  await page.keyboard.press("Enter");
  await expect(page.frameLocator(".html-email").locator("body")).toContainText(
    "sample mail",
  );
  await expect(page.locator(".thread-header h1")).toHaveText(
    "Project update 01",
  );
  expect(f.calls.filter((c) => c.method === "BOOT")).toHaveLength(boots);
  await expect(page.locator("#toasts")).not.toContainText(
    "Test request failed",
  );
});
test("closing Calendar starts a new day shortcut while 00 still opens week", async ({
  page,
  context,
}) => {
  await boot(page, context);
  await page.keyboard.press("0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Close calendar", exact: true })
    .click();
  await page.keyboard.press("0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
  await page.keyboard.press("0");
  await expect(page.locator(".calendar-day")).toHaveCount(7);
});
