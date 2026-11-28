import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { parseMailThread } from "../src/core/message";
import { url64 } from "../src/core/mail.js";
import { mailFixture } from "./helpers/mail-fixture";
async function replay(page: any, context: any, raw: any) {
  const f = await mailFixture(context);
  f.options.realUi = true;
  const thread = parseMailThread(raw);
  thread.id = "ux-0";
  thread.labels = [...new Set([...thread.labels, "INBOX", "IMPORTANT"])];
  f.db.mail[f.account.id].threads[0] = thread;
  await context.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.fallback()
      : route.abort(),
  );
  await page.goto("/preview?transport=server");
  await expect(page.locator(".message-row")).toHaveCount(30);
  await page.locator('.message-row[data-thread="ux-0"] .row-open').click();
  return f;
}
test("Content-ID body alternatives render as a message, with a plain-text fallback", async ({
  page,
  context,
}) => {
  const text = "A normal readable message from your network.";
  const p = (type: string, value: string) => ({
    mimeType: type,
    headers: [
      { name: "Content-ID", value: "<body." + type.replace("/", "-") + ">" },
    ],
    body: { data: url64(value) },
  });
  await replay(page, context, {
    id: "sample",
    messages: [
      {
        id: "sample-message",
        internalDate: String(Date.now()),
        payload: {
          mimeType: "multipart/alternative",
          headers: [{ name: "Subject", value: "A new message" }],
          parts: [
            p("text/plain", text),
            p("text/html", "<h1>A new message</h1><p>" + text + "</p>"),
          ],
        },
      },
    ],
  });
  await expect(page.locator(".html-email")).toHaveCount(1, { timeout: 1500 });
  await expect(
    page.frameLocator(".html-email").getByText(text, { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Show plain text", exact: true })
    .click();
  await expect(page.locator(".plain-body")).toHaveText(text);
});
test("the private reported message renders from its local copy without Gmail", async ({
  page,
  context,
}) => {
  test.skip(
    process.env.SIMPLEHUMAN_PRIVATE_AUDIT !== "1",
    "Private replay is opt-in",
  );
  const raw = JSON.parse(
    readFileSync(".local/blank-mail-2026-10-19/thread.json", "utf8"),
  );
  const f = await replay(page, context, raw);
  const frame = page.frameLocator(".html-email");
  await expect(frame.locator("body")).toBeVisible();
  expect(
    (await frame.locator("body").innerText()).trim().length,
  ).toBeGreaterThan(80);
  expect(
    (await page.locator(".html-email").boundingBox())!.height,
  ).toBeGreaterThan(120);
  await page.screenshot({
    path: ".local/blank-mail-2026-10-19/local-after.png",
  });
  await page
    .getByRole("button", { name: "Show plain text", exact: true })
    .click();
  expect(
    (await page.locator(".plain-body").innerText()).length,
  ).toBeGreaterThan(100);
  expect(
    f.calls.some((c) =>
      ["MODIFY", "QUEUE_SEND", "SAVE_DRAFT", "SEND"].includes(c.method),
    ),
  ).toBe(false);
});
