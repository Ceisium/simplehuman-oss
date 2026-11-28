import { test, expect } from "@playwright/test";
import { mailFixture } from "./helpers/mail-fixture";
async function boot(page: any, context: any) {
  const f = await mailFixture(context, 100);
  f.options.realUi = true;
  f.options.queue = true;
  await page.goto("/preview?transport=server");
  await expect(page.locator(".message-row")).toHaveCount(30);
  return f;
}
test("bulk archive is immediate and uses one durable intent", async ({
  page,
  context,
}) => {
  const f = await boot(page, context);
  await expect(page.getByRole("tab", { name: /^All/ }).locator("small")).toHaveText("30");
  await page.screenshot({
    path: "evidence/rate-resilience-2026-10-18/inbox.png",
  });
  let navigations = 0;
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations++;
  });
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("e");
  await expect(page.locator(".message-row")).toHaveCount(0);
  await expect(page.locator(".mail-sync-status")).toContainText(
    "30 mail actions",
  );
  await expect(page.getByRole("tab", { name: /^All/ }).locator("small")).toHaveCount(0);
  const badge = await page.locator(".mail-sync-status").boundingBox();
  const toast = await page.locator("#toasts .toast").first().boundingBox();
  expect(badge!.y + badge!.height).toBeLessThanOrEqual(toast!.y);
  await page.screenshot({
    path: "evidence/rate-resilience-2026-10-18/queued.png",
  });
  expect(f.actions).toHaveLength(1);
  expect(f.actions[0].plans).toHaveLength(30);
  expect(f.calls.filter((c) => c.method === "MODIFY")).toHaveLength(0);
  expect(navigations).toBe(0);
  f.options.queuePaused = false;
  await expect(page.locator(".mail-sync-status")).toHaveCount(0);
  expect(
    f.db.mail[f.account.id].threads.every((t) => !t.labels.includes("INBOX")),
  ).toBe(true);
  // The sync notice must not replace the last user action's Undo shortcut.
  await page.keyboard.press("z");
  await expect.poll(() => f.actions.length).toBe(2);
  await expect(page.locator(".message-row")).toHaveCount(30);
});
test("reload retains the pending archive overlay", async ({
  page,
  context,
}) => {
  const f = await boot(page, context);
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("e");
  await expect(page.locator(".mail-sync-status")).toBeVisible();
  await page.reload();
  await expect(page.locator(".mail-sync-status")).toContainText(
    "30 mail actions",
  );
  await expect(page.locator(".message-row")).toHaveCount(0);
  expect(f.actions).toHaveLength(1);
});
test("partial failure restores only unfinished rows", async ({
  page,
  context,
}) => {
  const f = await boot(page, context);
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("e");
  await expect(page.locator(".mail-sync-status")).toBeVisible();
  f.options.queueFailAfter = 5;
  f.options.queuePaused = false;
  await expect(page.locator(".message-row")).toHaveCount(25);
  await expect(page.getByRole("tab", { name: /^All/ }).locator("small")).toHaveText("25");
  await expect(page.locator("#toasts")).toContainText("5 of 30 saved");
  expect(
    f.db.mail[f.account.id].threads.filter((t) => !t.labels.includes("INBOX")),
  ).toHaveLength(5);
});
test("undo queues the inverse after archive and restores the visible rows", async ({
  page,
  context,
}) => {
  const f = await boot(page, context);
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("e");
  await expect(page.locator(".mail-sync-status")).toBeVisible();
  await page.keyboard.press("z");
  await expect.poll(() => f.actions.length).toBe(2);
  await expect(page.locator(".message-row")).toHaveCount(30);
  expect(f.actions[1].plans[0].add).toEqual(["INBOX"]);
  f.options.queuePaused = false;
  await expect(page.locator(".mail-sync-status")).toHaveCount(0);
  expect(
    f.db.mail[f.account.id].threads.every((t) => t.labels.includes("INBOX")),
  ).toBe(true);
});
test("a rate limited refresh keeps cached mail and suppresses another refresh", async ({
  page,
  context,
}) => {
  const f = await boot(page, context);
  f.options.rateList = true;
  await page
    .getByRole("button", { name: "Refresh inbox", exact: true })
    .click();
  await expect(page.locator("#toasts")).toContainText("Gmail is busy");
  await expect(page.locator(".message-row")).toHaveCount(30);
  await expect(page.getByText("Couldn’t load mail")).toHaveCount(0);
  const count = f.calls.filter((c) => c.method === "LIST").length;
  await page
    .getByRole("button", { name: "Refresh inbox", exact: true })
    .click();
  expect(f.calls.filter((c) => c.method === "LIST")).toHaveLength(count);
});
test("unacknowledged intents survive reload and sync when the network returns", async ({
  page,
  context,
}) => {
  const f = await boot(page, context);
  f.options.loseQueueReply = true;
  await page.keyboard.press("e");
  await expect(page.locator(".message-row")).toHaveCount(29);
  await expect(page.locator(".mail-sync-status")).toContainText(
    "1 mail actions",
  );
  await page.reload();
  await expect(page.locator(".message-row")).toHaveCount(29);
  expect(f.actions).toHaveLength(0);
  f.options.loseQueueReply = false;
  f.options.queuePaused = false;
  await expect.poll(() => f.actions.length).toBe(1);
  await expect(page.locator(".mail-sync-status")).toHaveCount(0);
  expect(f.db.mail[f.account.id].threads[0].labels).not.toContain("INBOX");
});
