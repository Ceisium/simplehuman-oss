import { test, expect } from "@playwright/test";
import { mailFixture } from "./helpers/mail-fixture";
test("fixed newsletter tables and failed-image text fit a narrow mail body", async ({
  page,
  context,
}) => {
  const f = await mailFixture(context);
  f.options.realUi = true;
  f.db.mail[f.account.id].threads[0].messages[0].html =
    '<style>.fixed{width:600px;min-width:600px}@media only screen and (max-device-width:600px){.fixed{width:100%!important;min-width:0!important}}</style><table class="fixed" width="600"><tr><td><table width="100%"><tr><th style="white-space:nowrap">A longer newsletter heading</th><th>State</th></tr><tr><td><img alt="AnUnavailableNewsletterLogo" src="https://images.example.test/missing.png"></td><td>Ready</td></tr></table><p>Newsletter content remains readable.</p></td></tr></table>';
  await context.route("https://images.example.test/**", (r) =>
    r.fulfill({ status: 404, body: "missing" }),
  );
  await page.goto("/preview?transport=server");
  await expect(page.locator(".message-row")).toHaveCount(30);
  await page.keyboard.press("Enter");
  const frame = page.locator(".html-email");
  await expect(
    page.frameLocator(".html-email").locator(".mail-image-placeholder"),
  ).toBeVisible();
  await frame.evaluate((e) => ((e as HTMLElement).style.width = "360px"));
  await expect
    .poll(() =>
      frame.evaluate(
        (e: any) =>
          e.contentDocument.body.scrollWidth -
          e.contentDocument.body.clientWidth,
      ),
    )
    .toBeLessThan(4);
  await page.screenshot({
    path: ".local/render-audit-2026-10-18/synthetic-layout-after.png",
  });
});
