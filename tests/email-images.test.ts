// @vitest-environment jsdom
import { expect, it } from "vitest";
import { emailDocument } from "../src/ui/mail/email-document";
import type { MailMessage } from "../src/ui/mail/types";
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=";
const message = (html: string): MailMessage => ({
  id: "image-test",
  from: { name: "Sender", email: "sender@example.com" },
  to: "me@example.com",
  cc: "",
  subject: "Image check",
  date: 0,
  messageId: "",
  references: "",
  text: "Fallback",
  html,
  attachments: [],
  labels: [],
});
const parse = (
  html: string,
  images: Record<string, string> = {},
  remote = false,
) => {
  const result = emailDocument(message(html), images, remote);
  return {
    ...result,
    doc: new DOMParser().parseFromString(result.srcDoc, "text/html"),
  };
};
it("images: blocked remote logos show a readable placeholder instead of a broken image", () => {
  const r = parse(
    '<img src="https://images.example.com/logo.png" alt="GitHub" width="32">',
  );
  expect(r.doc.querySelector("img:not([src])")).toBeNull();
  expect(r.doc.querySelector(".mail-image-placeholder")?.textContent).toBe(
    "GitHub",
  );
  expect(r.blockedImages).toBe(1);
  expect(r.srcDoc).not.toContain("https://images.example.com");
});
it("images: loads CSS and legacy background images only after permission", () => {
  const html =
    '<style>.hero{background:#123 url(https://images.example.com/hero.png) center/cover}</style><table><tr><td background="https://images.example.com/card.png" style="background-color:#456">Card</td></tr></table>';
  const blocked = parse(html),
    allowed = parse(html, {}, true);
  expect(blocked.srcDoc).not.toContain("https://images.example.com");
  expect(blocked.srcDoc).toContain("#123");
  expect(blocked.blockedImages).toBe(2);
  expect(
    allowed.doc.querySelector("style:last-of-type")?.textContent,
  ).toContain("https://images.example.com/hero.png");
  expect(allowed.doc.querySelector("td")?.getAttribute("style")).toContain(
    "https://images.example.com/card.png",
  );
});
it("images: decodes CID references in both image elements and CSS backgrounds", () => {
  const r = parse(
    '<img src="CID:logo%40example" alt="Logo"><div style="background-image:url(cid:logo%40example)">Card</div>',
    { "logo@example": png },
  );
  expect(r.doc.querySelector("img")?.getAttribute("src")).toBe(png);
  expect(r.doc.querySelector("div")?.getAttribute("style")).toContain(png);
  expect(r.blockedImages).toBe(0);
});
it("images: accepts common JPEG MIME aliases and secure protocol-relative sources", () => {
  const r = parse(
    '<img src="data:image/jpg;base64,aGVsbG8=" alt="Photo"><img src="//images.example.com/logo.png" alt="Logo">',
    {},
    true,
  );
  expect(r.doc.querySelectorAll("img")[0]?.getAttribute("src")).toBe(
    "data:image/jpeg;base64,aGVsbG8=",
  );
  expect(r.doc.querySelectorAll("img")[1]?.getAttribute("src")).toBe(
    "https://images.example.com/logo.png",
  );
});
it("images: permission does not allow script URLs, SVG data, imports or other resource types", () => {
  const r = parse(
    '<style>@import "https://images.example.com/style";@font-face{font-family:x;src:url(https://images.example.com/font)}.x{background:u\\72l(javascript:alert);color:red}</style><img src="data:image/svg+xml;base64,PHN2Zz4=" onerror="alert(1)"><img src="javascript:alert(2)"><script>alert(3)</script>',
    {},
    true,
  );
  expect(r.doc.querySelector("script,[onerror],img")).toBeNull();
  expect(r.srcDoc).not.toContain("javascript:");
  expect(r.srcDoc).not.toContain("images.example.com/font");
  expect(r.srcDoc).not.toContain("images.example.com/style");
  expect(r.srcDoc).toContain("script-src 'none'");
});
it("images: supports CID-backed legacy background attributes without a remote grant", () => {
  const r = parse(
    '<table><tr><td background="cid:logo">Card</td></tr></table>',
    { logo: png },
  );
  expect(r.doc.querySelector("td")?.getAttribute("style")).toContain(png);
  expect(r.blockedImages).toBe(0);
});
