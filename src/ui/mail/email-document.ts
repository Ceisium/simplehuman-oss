import createDOMPurify from "dompurify";
import * as css from "css-tree";
import type { MailMessage } from "./types";
import { linkMessageDates } from "./message-dates";

type ImageResolver = (value: string) => string;
const imageProperties =
  /^(?:background(?:-image)?|border-image(?:-source)?|list-style(?:-image)?)$/i;
// Parse CSS, including escaped URLs. Only image properties can use the same
// explicit image policy as IMG; imports, fonts and active content stay blocked.
export function safeEmailCss(
  value: string,
  inline = false,
  resolveImage: ImageResolver = () => "",
): string {
  try {
    const ast = css.parse(value, {
      context: inline ? "declarationList" : "stylesheet",
    });
    css.walk(ast, {
      enter(
        node: css.CssNode,
        item: css.ListItem<css.CssNode>,
        list: css.List<css.CssNode>,
      ) {
        // Old newsletter templates test the device screen. In a mail client,
        // their responsive breakpoint must use the reading frame instead.
        if (node.type === "Feature" && node.kind === "media")
          node.name = node.name.replace(
            /^(min-|max-)?device-width$/i,
            "$1width",
          );
        if (
          node.type === "Atrule" &&
          !["media", "supports"].includes(node.name.toLowerCase())
        ) {
          if (item) list.remove(item);
          return css.walk.skip;
        }
        if (node.type === "Declaration") {
          let unsafe =
            /^(?:behavior|-moz-binding|cursor|content|animation|transition)/i.test(
              node.property,
            ) || node.property.startsWith("--");
          css.walk(node.value, (n, valueItem, valueList) => {
            if (n.type === "Url") {
              const url = imageProperties.test(node.property)
                ? resolveImage(n.value)
                : "";
              if (url) n.value = url;
              else if (valueItem)
                valueList.replace(
                  valueItem,
                  valueList.createItem({ type: "Identifier", name: "none" }),
                );
              else unsafe = true;
            }
            if (
              n.type === "Raw" ||
              (n.type === "Function" &&
                /^(?:expression|var|image-set|paint|element|attr)$/i.test(
                  n.name,
                ))
            )
              unsafe = true;
          });
          if (
            node.property.toLowerCase() === "position" &&
            /fixed|sticky/i.test(css.generate(node.value))
          )
            unsafe = true;
          if (unsafe && item) list.remove(item);
        }
      },
    });
    return css.generate(ast);
  } catch {
    return "";
  }
}
const baseStyle =
  "html{color-scheme:light;height:auto!important;min-height:0!important;box-sizing:border-box;padding:18px 20px;background:#fff}body{font:14px/1.65 Arial,sans-serif;color:#30313a;background:#fff;overflow-wrap:anywhere;margin:0;padding:1px;height:auto!important;min-height:0!important}img{max-width:100%;height:auto}.mail-image-placeholder{display:inline-block;max-width:100%;padding:2px 5px;border:1px solid #ddd;border-radius:4px;font:12px/1.4 Arial,sans-serif;overflow-wrap:anywhere!important;white-space:normal!important;box-sizing:border-box}table{max-width:100%}pre{white-space:pre-wrap}a{color:#905132}blockquote{margin-left:12px;padding-left:12px;border-left:2px solid #ddd}";
export function replaceUnavailableImage(image: Element) {
  const alt = image.getAttribute("alt")?.trim();
  if (!alt) {
    image.remove();
    return;
  }
  const placeholder = image.ownerDocument.createElement("span");
  placeholder.className = "mail-image-placeholder";
  placeholder.textContent = alt;
  placeholder.title = "Image hidden or unavailable";
  image.replaceWith(placeholder);
}
export function emailDocument(
  message: MailMessage,
  images: Record<string, string> = {},
  showRemote = false,
) {
  const purifier = createDOMPurify(window);
  const remoteImages = new Set<string>();
  const resolveImage: ImageResolver = (value) => {
    let url = value.trim();
    if (/^cid:/i.test(url)) {
      let id = url.slice(4).replace(/^<|>$/g, "");
      try {
        id = decodeURIComponent(id);
      } catch {
        return "";
      }
      url = images[id] || "";
    }
    if (
      /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(
        url,
      )
    )
      return url.replace(/^data:image\/jpg;/i, "data:image/jpeg;");
    if (url.startsWith("//")) url = "https:" + url;
    try {
      const parsed = new URL(url);
      if (
        !["https:", "http:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
      )
        return "";
      remoteImages.add(parsed.href);
      if (showRemote) return parsed.href;
    } catch {
      // Relative and invalid URLs have no trusted base in a mail message.
    }
    return "";
  };
  purifier.addHook("uponSanitizeAttribute", (node, data) => {
    const key = data.attrName.toLowerCase();
    if (key === "style")
      data.attrValue = safeEmailCss(data.attrValue, true, resolveImage);
    if (key === "background") {
      const url = resolveImage(data.attrValue);
      if (url && ["BODY", "TABLE", "TD", "TH"].includes(node.nodeName)) {
        // Normalize the old HTML attribute to the same checked CSS path. This
        // also supports CID data without widening DOMPurify's URI allowlist.
        const style = (node as Element).getAttribute("style") || "";
        (node as Element).setAttribute(
          "style",
          safeEmailCss(
            `${style};background-image:${css.generate({ type: "Url", value: url })}`,
            true,
            resolveImage,
          ),
        );
      }
      data.keepAttr = false;
    }
    if (key === "src") {
      if (node.nodeName !== "IMG") {
        data.keepAttr = false;
        return;
      }
      const url = resolveImage(data.attrValue);
      if (!url) data.keepAttr = false;
      else data.attrValue = url;
    }
    if (key === "href" && !/^(?:https?:|mailto:|#)/i.test(data.attrValue))
      data.keepAttr = false;
  });
  purifier.addHook("afterSanitizeElements", (node) => {
    if (node.nodeName === "STYLE")
      node.textContent = safeEmailCss(
        node.textContent || "",
        false,
        resolveImage,
      );
    if (node.nodeName === "A") {
      (node as Element).setAttribute("target", "_blank");
      (node as Element).setAttribute("rel", "noopener noreferrer");
    }
  });
  const config = {
    WHOLE_DOCUMENT: true,
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      "script",
      "form",
      "input",
      "button",
      "iframe",
      "object",
      "embed",
      "video",
      "audio",
      "svg",
      "math",
      "link",
      "meta",
      "base",
      "template",
      "noscript",
    ],
    FORBID_ATTR: ["srcset", "ping", "autofocus", "download"],
    SANITIZE_NAMED_PROPS: true,
  };
  const first = purifier.sanitize(message.html, config);
  // Work only on inert, sanitized markup, then sanitize again as the last step.
  const doc = new DOMParser().parseFromString(first, "text/html");
  for (const image of doc.querySelectorAll("img:not([src])"))
    replaceUnavailableImage(image);
  const quoted = Array.from(
    doc.querySelectorAll(
      '.gmail_quote,.yahoo_quoted,.protonmail_quote,blockquote[type="cite"],blockquote[class*="gmail"]',
    ),
  );
  for (const quote of quoted) {
    if (quoted.some((parent) => parent !== quote && parent.contains(quote)))
      continue;
    const details = doc.createElement("details"),
      summary = doc.createElement("summary");
    summary.textContent = "Show quoted text";
    details.className = "quoted-history";
    quote.replaceWith(details);
    details.append(summary, quote);
  }
  const finalDoc = new DOMParser().parseFromString(
    purifier.sanitize(doc.documentElement.outerHTML, config),
    "text/html",
  );
  linkMessageDates(finalDoc, message.date);
  const body = finalDoc.documentElement.outerHTML;
  // Constant CSP comes before any untrusted markup. No scripts run in this frame.
  const csp = `default-src 'none'; script-src 'none'; img-src data: ${showRemote ? "https: http:" : ""}; style-src 'unsafe-inline'; font-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none';`;
  return {
    srcDoc: `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><style>${baseStyle}details.quoted-history{margin-top:16px}details.quoted-history>summary{cursor:pointer;font:12px/1.6 Arial,sans-serif;color:#777;list-style:none;padding:5px 0}details.quoted-history[open]>summary{margin-bottom:12px}</style>${body}`,
    blockedImages: showRemote ? 0 : remoteImages.size,
    remoteImages: remoteImages.size,
  };
}
