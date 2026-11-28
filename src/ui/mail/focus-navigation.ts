import type { MailController } from "./controller";
const focusable = (
  root: ParentNode | null,
  selector = "button:not([disabled]),a[href]",
) =>
  Array.from(root?.querySelectorAll<HTMLElement>(selector) || []).filter(
    (e) => e.getClientRects().length > 0,
  );
export function cycleMessageTargets(reverse = false) {
  const targets: HTMLElement[] = [];
  for (const card of document.querySelectorAll(".email-card:not(.collapsed)")) {
    const frame = card.querySelector<HTMLIFrameElement>("iframe.html-email");
    targets.push(
      ...focusable(frame?.contentDocument || null, "a[href]"),
      ...focusable(card, ".plain-body a[href],.attachments button"),
    );
  }
  if (!targets.length) return;
  let active = document.activeElement;
  if (active?.tagName === "IFRAME")
    active =
      (active as HTMLIFrameElement).contentDocument?.activeElement || active;
  const at = targets.indexOf(active as HTMLElement),
    next = (at + (reverse ? -1 : 1) + targets.length) % targets.length;
  const target = targets[at < 0 ? (reverse ? targets.length - 1 : 0) : next];
  target.focus();
  target.scrollIntoView({ block: "nearest" });
}
export function spatialFocus(model: MailController, key: string) {
  const s = model.snapshot,
    active = document.activeElement as HTMLElement | null,
    zone = active?.closest<HTMLElement>("[data-focus-zone]")?.dataset.focusZone;
  const mail = () =>
    (
      document.querySelector<HTMLElement>(
        s.thread
          ? ".email-card:last-of-type .message-expand"
          : ".message-row.selected .row-open",
      ) ||
      document.querySelector<HTMLElement>(
        ".message-row.selected button,.main-pane button",
      )
    )?.focus();
  if (zone === "navigation") {
    if (key === "arrowright") {
      model.patch({ nav: false });
      requestAnimationFrame(mail);
      return;
    }
    if (key === "arrowleft") return;
  } else if (key === "arrowleft") {
    if (zone === "context" || zone === "calendar") {
      mail();
      return;
    }
    model.patch({ nav: true });
    // Prefer the open mailbox; querySelector with a list returns the first in page order.
    requestAnimationFrame(() =>
      (
        document.querySelector<HTMLElement>(".sidebar .side-item.active") ||
        document.querySelector<HTMLElement>(".sidebar .side-item")
      )?.focus(),
    );
    return;
  } else if (key === "arrowright") {
    const context = document.querySelector(".calendar-panel,.context-pane");
    focusable(context)[0]?.focus();
    return;
  }
  if (
    zone === "navigation" ||
    zone === "context" ||
    zone === "calendar" ||
    s.thread
  ) {
    const root =
      s.thread && !zone
        ? document.querySelector(".thread-scroll")
        : active?.closest("[data-focus-zone]");
    const items = focusable(
      root || null,
      s.thread && (!zone || zone === "mail")
        ? ".message-expand"
        : "button:not([disabled]),a[href]",
    );
    const i = items.indexOf(active!),
      next = Math.max(
        0,
        Math.min(
          items.length - 1,
          (i < 0 ? (s.thread ? items.length - 1 : 0) : i) +
            (key === "arrowdown" ? 1 : -1),
        ),
      );
    items[next]?.focus();
    items[next]?.scrollIntoView({ block: "nearest" });
    return;
  }
  return model.move(key === "arrowdown" ? 1 : -1);
}
