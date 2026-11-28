import { test, expect } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { build } from "esbuild";
import { parseMailThread } from "../src/core/message";
const enabled = process.env.SIMPLEHUMAN_PRIVATE_AUDIT === "1";
const parts: any[] = [];
let sourceHtmlMessages = 0;
if (enabled) {
  const capture = JSON.parse(
    readFileSync(".local/mail-fixtures/capture.json", "utf8"),
  );
  // Count source bodies independently. Filtering only parsed HTML used to hide
  // a lost body from this audit, rather than failing the audit for that message.
  const hasHtmlBody = (part: any): boolean =>
    (part.mimeType?.toLowerCase() === "text/html" &&
      !!part.body?.data &&
      !part.filename &&
      !part.headers?.some(
        (h: any) =>
          h.name.toLowerCase() === "content-disposition" &&
          /^attachment(?:;|$)/i.test(h.value.trim()),
      )) ||
    (part.parts || []).some(hasHtmlBody);
  sourceHtmlMessages = capture.threads
    .flatMap((t: any) => t.messages || [])
    .filter((m: any) => hasHtmlBody(m.payload || {})).length;
  for (const raw of capture.threads)
    for (const message of parseMailThread(raw).messages)
      if (message.html) parts.push(message);
}
const totals = {
  sourceHtmlMessages,
  messages: 0,
  expectedRemoteImages: 0,
  retainedRemoteImages: 0,
  embeddedImages: 0,
  missingEmbeddedData: 0,
  providerRequests: 0,
  layoutChecks: 0,
  horizontalOverflows: 0,
};
const bundle = ".local/image-rendering-2026-10-18/renderer-test.js";
test.beforeAll(async () => {
  if (!enabled) return;
  expect(parts.length).toBe(sourceHtmlMessages);
  mkdirSync(".local/image-rendering-2026-10-18", { recursive: true });
  await build({
    stdin: {
      contents:
        'import {emailDocument} from "./src/ui/mail/email-document"; window.__emailImageDocument=emailDocument;',
      resolveDir: process.cwd(),
    },
    bundle: true,
    platform: "browser",
    format: "iife",
    outfile: bundle,
    logLevel: "silent",
  });
});
for (let batch = 0; batch < Math.ceil(parts.length / 6); batch++)
  test(`private saved-mail image batch ${batch + 1}`, async ({
    page,
    context,
  }) => {
    test.skip(!enabled, "Private replay is opt-in.");
    await context.route("**/*", (route) => route.abort());
    await page.goto("about:blank");
    await page.addScriptTag({ path: bundle });
    for (const message of parts.slice(batch * 6, (batch + 1) * 6)) {
      const images: Record<string, string> = {};
      for (const file of message.attachments.filter(
        (f: any) =>
          f.contentId && f.mimeType.toLowerCase().startsWith("image/"),
      )) {
        if (file.data) {
          images[file.contentId] = `data:${file.mimeType};base64,${file.data}`;
          totals.embeddedImages++;
        } else totals.missingEmbeddedData++;
      }
      const result = await page.evaluate(
        ({ message, images }) => {
          const parse = (h: string) =>
            new DOMParser().parseFromString(h, "text/html");
          const original = parse(message.html),
            blocked = parse(
              (window as any).__emailImageDocument(message, images).srcDoc,
            ),
            allowed = parse(
              (window as any).__emailImageDocument(message, images, true)
                .srcDoc,
            );
          const network = (doc: Document) =>
            Array.from(doc.querySelectorAll("img[src]")).filter((i) =>
              /^(?:https?:)?\/\//i.test(i.getAttribute("src") || ""),
            ).length;
          return {
            expected: network(original),
            retained: network(allowed),
            blockedRequests: network(blocked),
            broken:
              blocked.querySelectorAll("img:not([src])").length +
              allowed.querySelectorAll("img:not([src])").length,
            unsafe: allowed.querySelectorAll("script,iframe,form,[onerror]")
              .length,
          };
        },
        { message, images },
      );
      expect(result.blockedRequests).toBe(0);
      expect(result.broken).toBe(0);
      expect(result.unsafe).toBe(0);
      expect(result.retained).toBe(result.expected);
      for (const width of [360, 640]) {
        const layout = await page.evaluate(
          async ({ message, images, width }) => {
            const frame = document.createElement("iframe");
            frame.style.cssText = `width:${width}px;height:800px;border:0`;
            frame.sandbox.add("allow-same-origin");
            const loaded = new Promise<void>((resolve) => {
              frame.onload = () => resolve();
            });
            frame.srcdoc = (window as any).__emailImageDocument(
              message,
              images,
              false,
            ).srcDoc;
            document.body.append(frame);
            await loaded;
            const body = frame.contentDocument!.body;
            const root = frame.contentDocument!.documentElement;
            const overflow = root.scrollWidth - root.clientWidth;
            frame.remove();
            return { overflow };
          },
          { message, images, width },
        );
        totals.layoutChecks++;
        if (layout.overflow > 3) totals.horizontalOverflows++;
        expect(layout.overflow).toBeLessThanOrEqual(3);
      }
      totals.messages++;
      totals.expectedRemoteImages += result.expected;
      totals.retainedRemoteImages += result.retained;
    }
  });
test.afterAll(() => {
  if (!enabled) return;
  expect(totals.messages).toBe(parts.length);
  expect(totals.retainedRemoteImages).toBeGreaterThan(100);
  writeFileSync(
    ".local/image-rendering-2026-10-18/private-replay-summary.json",
    JSON.stringify(totals, null, 2) + "\n",
    { mode: 0o600 },
  );
  console.log(JSON.stringify(totals));
});
