import { test, expect } from "@playwright/test";
import { mailFixture } from "./helpers/mail-fixture";
test("expired device actions never claim that Gmail confirmed them", async ({
  page,
  context,
}) => {
  const f = await mailFixture(context, 100);
  f.options.realUi = true;
  f.options.queue = true;
  f.options.loseQueueReply = true;
  await page.clock.install();
  await page.goto("/preview?transport=server");
  await expect(page.locator(".message-row")).toHaveCount(30);
  await page.keyboard.press("e");
  await expect(page.locator(".mail-sync-status")).toContainText(
    "1 mail actions",
  );
  // fastForward fires each overdue timer once; it does not run a day of polling.
  await page.clock.fastForward(86400001);
  await expect(page.locator(".mail-sync-status")).toHaveCount(0);
  await expect(page.locator("#toasts")).toContainText("could not be confirmed");
  await expect(page.locator("#toasts")).not.toContainText(
    "Mail actions synced",
  );
  expect(f.actions).toHaveLength(0);
  expect(f.db.mail[f.account.id].threads[0].labels).toContain("INBOX");
});
