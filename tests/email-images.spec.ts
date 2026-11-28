import { test, expect } from "@playwright/test";
import { mailFixture } from "./helpers/mail-fixture";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=",
  "base64",
);
async function setup(
  page: any,
  context: any,
  html: string,
  attachments: any[] = [],
) {
  const f = await mailFixture(context, 80);
  f.options.realUi = true;
  const m = f.db.mail[f.account.id].threads[0].messages[0];
  m.html = html;
  m.attachments = attachments;
  await page.goto("/preview?transport=server");
  await expect(page.locator(".message-row")).toHaveCount(30);
  await page.keyboard.press("Enter");
  await expect(page.frameLocator(".html-email").locator("body")).toBeVisible();
  return f;
}
test("remote images load automatically and can be hidden per message", async ({
  page,
  context,
}) => {
  let requests = 0;
  await context.route("https://images.example.test/**", (route) => {
    requests++;
    return route.fulfill({ contentType: "image/png", body: png });
  });
  await setup(
    page,
    context,
    '<style>.hero{background:#111 url(https://images.example.test/hero.png) center/cover}</style><img alt="GitHub" width="32" src="https://images.example.test/logo.png"><div class="hero" style="height:60px">Mail content</div><table><tr><td background="https://images.example.test/card.png">A card</td></tr></table>',
  );
  const frame = page.frameLocator(".html-email"),
    load = page.getByRole("button", {
      name: "Load remote images",
      exact: true,
    });
  await expect.poll(() => requests, { timeout: 2000 }).toBe(3);
  await expect
    .poll(() =>
      frame
        .locator("img")
        .evaluateAll(
          (imgs: any[]) => imgs.length === 1 && imgs[0].naturalWidth > 0,
        ),
    )
    .toBe(true);
  await expect(frame.locator(".hero")).toHaveCSS(
    "background-image",
    /hero\.png/,
  );
  await page
    .getByRole("button", { name: "Hide remote images", exact: true })
    .click();
  await expect(frame.locator("img")).toHaveCount(0);
  await expect(frame.locator(".hero")).toHaveCSS("background-image", "none");
  expect(requests).toBe(3);
  expect((await load.boundingBox())!.y).toBeLessThan(
    (await page.locator(".html-email").boundingBox())!.y,
  );
  await load.click();
  await expect
    .poll(() =>
      frame
        .locator("img")
        .evaluateAll(
          (imgs: any[]) => imgs.length === 1 && imgs[0].naturalWidth > 0,
        ),
    )
    .toBe(true);
  await page.screenshot({
    path: ".local/image-rendering-2026-10-18/synthetic-loaded.png",
  });
});
test("unavailable sender images keep readable alt text without a broken image", async ({
  page,
  context,
}) => {
  await context.route("https://images.example.test/**", (route) =>
    route.fulfill({ status: 404, body: "gone" }),
  );
  await setup(
    page,
    context,
    '<img alt="Delivery options" width="24" src="https://images.example.test/missing.png"><p>Send a parcel.</p>',
  );
  const frame = page.frameLocator(".html-email");
  await expect(frame.locator("img")).toHaveCount(0);
  await expect(frame.locator(".mail-image-placeholder")).toHaveText(
    "Delivery options",
  );
  await expect(frame.locator("p")).toHaveText("Send a parcel.");
});
test("embedded image failure has an explicit retry and does not make remote requests", async ({
  page,
  context,
}) => {
  let calls = 0,
    fail = true,
    remote = 0;
  await context.route("https://images.example.test/**", (route) => {
    remote++;
    return route.abort();
  });
  await page.route("**/api/rpc", async (route) => {
    if (route.request().postDataJSON().method !== "ATTACHMENT")
      return route.fallback();
    calls++;
    return route.fulfill(
      fail
        ? { status: 400, json: { ok: false, error: "Test file read failed." } }
        : { json: { ok: true, data: { data: png.toString("base64url") } } },
    );
  });
  await setup(
    page,
    context,
    '<img src="cid:logo%40example" alt="Embedded logo">',
    [
      {
        id: "inline-logo",
        filename: "logo.png",
        mimeType: "image/png",
        size: png.length,
        contentId: "logo@example",
        inline: true,
      },
    ],
  );
  const retry = page.getByRole("button", {
    name: "Retry embedded images",
    exact: true,
  });
  await expect(retry).toBeVisible();
  expect(calls).toBe(1);
  fail = false;
  await retry.click();
  const frame = page.frameLocator(".html-email");
  await expect
    .poll(() =>
      frame
        .locator("img")
        .evaluateAll(
          (imgs: any[]) => imgs.length === 1 && imgs[0].naturalWidth > 0,
        ),
    )
    .toBe(true);
  await expect(retry).toHaveCount(0);
  expect(calls).toBe(2);
  expect(remote).toBe(0);
});
test("inline images render without remote permission and the frame remains script-free", async ({
  page,
  context,
}) => {
  await setup(
    page,
    context,
    '<img src="cid:logo" alt="Embedded logo"><script>parent.imageLeak=true</script><p>Safe mail.</p>',
    [
      {
        filename: "logo.png",
        mimeType: "image/png",
        size: png.length,
        contentId: "logo",
        inline: true,
        data: png.toString("base64url"),
      },
    ],
  );
  const frame = page.frameLocator(".html-email");
  await expect
    .poll(() =>
      frame
        .locator("img")
        .evaluateAll(
          (imgs: any[]) => imgs.length === 1 && imgs[0].naturalWidth > 0,
        ),
    )
    .toBe(true);
  await expect(
    page.getByRole("button", { name: "Load remote images", exact: true }),
  ).toHaveCount(0);
  await expect(frame.locator("script")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      Object.prototype.hasOwnProperty.call(window, "imageLeak"),
    ),
  ).toBe(false);
});
