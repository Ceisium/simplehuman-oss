import { useEffect } from "react";
import type { MailController } from "./controller";
import { spatialFocus, cycleMessageTargets } from "./focus-navigation";
import { dayKey } from "./calendar";
export const shortcutGroups = [
  {
    name: "Actions",
    rows: [
      ["Commands", "⌘ K"],
      ["Search", "/"],
      ["Undo", "Z"],
      ["Select conversation", "X"],
      ["Extend selection", "Shift J / K"],
      ["Select from here / all", "⌘ A / ⌘ Shift A"],
      ["Clear / back", "Esc"],
    ],
  },
  {
    name: "Conversations",
    rows: [
      ["Mark done / not done", "E / Shift E"],
      ["Remind me", "H"],
      ["Star / unread", "S / U"],
      ["Trash / spam", "# / !"],
      ["Mute in Simplehuman", "Shift M"],
      ["Unsubscribe links", "⌘ U"],
      ["Label / move", "L / V"],
      ["Remove label / all", "Y / Shift Y"],
      ["Remove label, next / previous", "[ / ]"],
    ],
  },
  {
    name: "Messages",
    rows: [
      ["Compose / full compose", "C / Shift C"],
      ["Reply / full reply", "R / Shift R"],
      ["Reply all / full reply all", "Enter / Shift Enter"],
      ["Forward / full forward", "F / Shift F"],
      ["Expand message / all", "O / Shift O"],
      ["Next / previous message", "N / P"],
      ["Links and attachments", "⌘ O"],
      ["Cycle links and dates", "Tab / Shift Tab"],
    ],
  },
  {
    name: "Folders",
    rows: [
      ["Inbox / Other", "G I / G O"],
      ["Needs action / Views", "G N / G V"],
      ["Starred / Drafts", "G S / G D"],
      ["Sent / Done", "G T / G E"],
      ["Reminders / Muted", "G H / G M"],
      ["Snippets / Spam", "G ; / G !"],
      ["Trash / All mail", "G # / G A"],
      ["Go to label", "G L"],
    ],
  },
  {
    name: "Filters",
    rows: [
      ["Unread / Starred", "Shift U / Shift S"],
      ["Important / No reply", "Shift I / Shift R"],
    ],
  },
  {
    name: "Navigation",
    rows: [
      ["Next / previous conversation", "J / K or ↓ / ↑"],
      ["Next / previous split", "Tab / Shift Tab"],
      ["Move focus between areas", "← / → / ↑ / ↓"],
      ["Scroll down / up", "Space / Shift Space"],
      ["Jump to top / bottom", "⌘ ↑ / ↓"],
      ["Switch account", "Ctrl 1–9"],
      ["Copy page link", "Ctrl /"],
    ],
  },
  {
    name: "Calendar",
    rows: [
      ["Open day / week", "0 / 0 0"],
      ["Today", "T"],
      ["Previous day / week", "P / −"],
      ["Next day / week", "N / ="],
      ["Create event", "B"],
    ],
  },
  {
    name: "Compose",
    rows: [
      ["To / Cc / Bcc", "⌘ Shift O / C / B"],
      ["From", "⌘ Shift F"],
      ["Subject / message", "⌘ Shift S / M"],
      ["Attach", "⌘ Shift A"],
      ["Discard draft", "⌘ Shift ,"],
      ["Move contacts to Bcc", "⌘ Shift I"],
      ["Send later", "⌘ Shift L"],
      ["Remind me", "⌘ Shift H"],
      ["Use snippet", "⌘ ;"],
      ["Send / send and mark done", "⌘ Enter / ⌘ Shift Enter"],
      ["Instant send", "⌘ Shift Z"],
      ["Pop draft out or in", "⌘ Shift P"],
      ["Switch to or from draft", "⌘ D"],
      ["Pop out draft and search", "⌘ /"],
    ],
  },
  {
    name: "Format",
    rows: [
      ["Bold / italic / underline", "⌘ B / I / U"],
      ["Link", "⌘ K"],
      ["Text color", "⌘ O"],
      ["Strikethrough", "⌘ Shift X"],
      ["Numbers / bullets", "⌘ Shift 7 / 8"],
      ["Quote", "⌘ Shift 9"],
      ["Indent / outdent list", "Tab / Shift Tab or ⌘ ] / ["],
    ],
  },
];
export function shortcutKey(
  event: Pick<
    KeyboardEvent,
    "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
  >,
) {
  return `${event.metaKey || event.ctrlKey ? "mod+" : ""}${event.altKey ? "alt+" : ""}${event.shiftKey && event.key.length > 1 ? "shift+" : ""}${event.key.length === 1 && event.shiftKey && /[a-z]/i.test(event.key) ? "shift+" : ""}${event.key.toLowerCase()}`;
}
export function useMailShortcuts(model: MailController) {
  useEffect(() => {
    let prefix = 0,
      messageIndex = 0,
      calendarPrefix = 0,
      activeThread = "",
      chain = Promise.resolve<unknown>(undefined);
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || !model.snapshot.state) return;
      const s = model.snapshot,
        target = e.target as HTMLElement,
        typing = !!target.closest(
          'input,textarea,select,[contenteditable="true"]',
        ),
        editor = !!target.closest('[contenteditable="true"]'),
        mod = e.metaKey || e.ctrlKey,
        key = e.key.toLowerCase();
      if ((s.thread?.id || "") !== activeThread) {
        activeThread = s.thread?.id || "";
        messageIndex = Math.max(0, (s.thread?.messages.length || 1) - 1);
      }
      const run = (fn: () => unknown) => {
        e.preventDefault();
        chain = chain.then(() => model.run(fn));
      };
      if (key === "escape" && target.closest('[role="dialog"]')) return;
      if (key === "escape") {
        (document.activeElement as HTMLElement | null)?.blur?.();
        run(() => model.back());
        return;
      }
      if (e.defaultPrevented) return;
      if (s.modal) return;
      if (e.ctrlKey && !e.metaKey && key === "/") {
        run(() => navigator.clipboard.writeText(location.href));
        return;
      }
      if (s.draft && editor && key === ";" && !mod) {
        run(() => model.modal({ type: "snippet-picker" }));
        return;
      }
      if (e.ctrlKey && !e.metaKey && !e.shiftKey && /^[1-9]$/.test(key)) {
        const a = s.state!.accounts[+key - 1];
        if (a) run(() => model.switch(a.id));
        return;
      }
      if (s.draft && mod) {
        if (e.key === "Enter") {
          run(() => model.send(undefined, e.shiftKey));
          return;
        }
        if (key === ";" && !e.shiftKey) {
          run(() => model.modal({ type: "snippet-picker" }));
          return;
        }
        if (key === "o" && !e.shiftKey && editor) {
          run(() =>
            document
              .querySelector<HTMLInputElement>(".text-color input")
              ?.click(),
          );
          return;
        }
        if (key === "d" && !e.shiftKey) {
          run(() => model.toggleDraft());
          return;
        }
        if (key === "/" && !e.shiftKey) {
          run(async () => {
            await model.popOut();
            await model.search();
          });
          return;
        }
        if (e.shiftKey) {
          const fields: Record<string, string> = {
            o: "compose-to",
            c: "compose-cc",
            b: "compose-bcc",
            s: "compose-subject",
            m: "compose-body",
          };
          if (fields[key]) {
            run(() => {
              const field = document.getElementById(fields[key]);
              if (field) field.focus();
              else {
                window.dispatchEvent(
                  new CustomEvent("simplehuman:compose-focus", {
                    detail: { id: s.draft!.id, field: fields[key] },
                  }),
                );
              }
            });
            return;
          }
          if (key === "a") {
            run(() => document.getElementById("file-picker")?.click());
            return;
          }
          if (key === "," || key === "<" || e.code === "Comma") {
            run(() =>
              model.modal({
                type: "confirm",
                title: "Discard this draft?",
                run: () => model.discard(),
              }),
            );
            return;
          }
          if (key === "i") {
            run(() =>
              model.edit({
                bcc: [s.draft!.bcc, s.draft!.to, s.draft!.cc]
                  .filter(Boolean)
                  .join(", "),
                to: "",
                cc: "",
              }),
            );
            return;
          }
          if (key === "l") {
            run(() => model.modal({ type: "time", mode: "send" }));
            return;
          }
          if (key === "h") {
            run(() => model.modal({ type: "time", mode: "followup" }));
            return;
          }
          if (key === "p") {
            run(() => model.popOut());
            return;
          }
          if (key === "f") {
            run(() => model.modal({ type: "sender" }));
            return;
          }
          if (key === "z") {
            run(() => model.send(undefined, false, true));
            return;
          }
        }
      }
      if (mod && key === "k" && !editor) {
        run(() => model.modal({ type: "palette" }));
        return;
      }
      if (mod && key === "d" && !typing) {
        run(() => model.toggleDraft());
        return;
      }
      if (mod && key === "u" && !typing && s.thread) {
        run(() => model.modal({ type: "unsubscribe" }));
        return;
      }
      if (mod && ["arrowup", "arrowdown"].includes(key) && !typing) {
        run(() => {
          const el = document.querySelector(".thread-scroll,.message-list");
          el?.scrollTo({
            top: key === "arrowup" ? 0 : el.scrollHeight,
            behavior: "smooth",
          });
        });
        return;
      }
      if (e.ctrlKey && !e.metaKey && key === "/") {
        run(() => navigator.clipboard.writeText(location.href));
        return;
      }
      if (mod && key === "a" && !typing) {
        run(() =>
          model.patch({
            selection: new Set(
              s.threads.slice(e.shiftKey ? 0 : s.selected).map((t) => t.id),
            ),
          }),
        );
        return;
      }
      if (mod && key === "o" && !typing) {
        run(() => model.modal({ type: "links" }));
        return;
      }
      if (typing || mod || e.altKey) return;
      if (prefix && Date.now() - prefix < 1200) {
        prefix = 0;
        const folders: Record<string, string> = {
          i: "Inbox",
          n: "Needs action",
          v: "Views",
          o: "Other",
          s: "Starred",
          d: "Drafts",
          t: "Sent",
          e: "Done",
          h: "Reminders",
          m: "Muted",
          ";": "Snippets",
          "!": "Spam",
          "#": "Trash",
          a: "All",
        };
        if (folders[key]) run(() => model.view(folders[key]));
        else if (key === "l") run(() => model.modal({ type: "goto-label" }));
        return;
      }
      if (key === "g") {
        prefix = Date.now();
        e.preventDefault();
        return;
      }
      if (key === "0") {
        const week = !!s.calendar && Date.now() - calendarPrefix < 1200;
        calendarPrefix = week ? 0 : Date.now();
        run(() => model.openCalendar(undefined, week ? "week" : "day"));
        return;
      }
      const inCalendar = !!target.closest(".calendar-panel");
      if (key === "t") {
        run(() => model.openCalendar(dayKey(new Date())));
        return;
      }
      if (key === "b") {
        run(async () => {
          if (!model.snapshot.calendar) await model.openCalendar();
          model.calendarCompose();
        });
        return;
      }
      if (s.calendar && inCalendar && ["p", "-", "n", "="].includes(key)) {
        run(() => model.calendarMove(key === "p" || key === "-" ? -1 : 1));
        return;
      }
      if (
        e.key === "Enter" &&
        target.closest(
          ".plain-body a[href],.attachments button,.message-expand,.calendar-panel",
        )
      )
        return;
      if (key === "tab" && s.thread && !s.draft && !inCalendar) {
        run(() => cycleMessageTargets(e.shiftKey));
        return;
      }
      if (["arrowleft", "arrowright", "arrowdown", "arrowup"].includes(key)) {
        run(() => spatialFocus(model, key));
        return;
      }
      if (["j", "k"].includes(key)) {
        run(() =>
          model.move(["j", "arrowdown"].includes(key) ? 1 : -1, e.shiftKey),
        );
        return;
      }
      if (key === "tab" && !s.thread && !s.draft && !inCalendar) {
        // Tab cycles the inbox tabs: All, Important, Other and saved splits.
        const splits = ["Inbox", "Needs action", "Important", "Other", ...s.state!.splits.map((x) => x.id).filter((x) => !["Important", "Other"].includes(x))],
          idx = splits.indexOf(s.view),
          next = (idx + (e.shiftKey ? -1 : 1) + splits.length) % splits.length;
        if (idx >= 0 && splits[next]) run(() => model.view(splits[next]));
        return;
      }
      if (key === " ") {
        run(() =>
          document.querySelector(".thread-scroll,.message-list")?.scrollBy({
            top: (e.shiftKey ? -1 : 1) * window.innerHeight * 0.7,
            behavior: "smooth",
          }),
        );
        return;
      }
      if ((key === "n" || key === "p") && s.thread) {
        run(() => {
          const list = Array.from(
            document.querySelectorAll<HTMLElement>(".email-card"),
          );
          const focused = list.findIndex((card) =>
            card.contains(document.activeElement),
          );
          messageIndex = Math.max(
            0,
            Math.min(
              list.length - 1,
              (focused < 0 ? messageIndex : focused) + (key === "n" ? 1 : -1),
            ),
          );
          list[messageIndex]
            ?.querySelector<HTMLElement>(".message-expand")
            ?.focus({ preventScroll: true });
          list[messageIndex]?.scrollIntoView({
            block: "start",
            behavior: "smooth",
          });
        });
        return;
      }
      if (key === "o" && s.thread) {
        run(() => {
          const list = Array.from(
            document.querySelectorAll<HTMLButtonElement>(".message-expand"),
          );
          if (e.shiftKey) {
            const expand = list.some(
              (b) => b.getAttribute("aria-expanded") === "false",
            );
            for (const b of list)
              if ((b.getAttribute("aria-expanded") === "false") === expand)
                b.click();
          } else {
            const focused = list.findIndex(
              (button) => button === document.activeElement,
            );
            if (focused >= 0) messageIndex = focused;
            list[messageIndex]?.click();
          }
        });
        return;
      }
      if (e.key === "Enter") {
        run(async () => {
          if (s.thread) {
            await model.reply("all");
            if (e.shiftKey) await model.popOut();
          } else if (s.threads[s.selected])
            await model.open(s.threads[s.selected].id);
        });
        return;
      }
      if (e.shiftKey) {
        if (key === "e") {
          run(() => model.mutate("inbox"));
          return;
        }
        if (key === "m") {
          run(() => model.mutate("mute"));
          return;
        }
        if (key === "y") {
          run(() => model.mutate("remove-labels"));
          return;
        }
        if (["u", "s", "i"].includes(key)) {
          run(() =>
            model.search(
              { u: "is:unread", s: "is:starred", i: "is:important" }[key]!,
            ),
          );
          return;
        }
        if (key === "r" && !s.thread) {
          run(() => model.view("No Reply"));
          return;
        }
      }
      const actions: Record<string, () => unknown> = {
        c: async () => {
          model.compose();
          if (e.shiftKey) await model.popOut();
        },
        "/": () => model.search(),
        e: () => model.mutate("done"),
        h: () =>
          model.modal({ type: "time", mode: "snooze", ids: model.ids() }),
        s: () => model.mutate("star"),
        u: () => model.mutate("unread"),
        r: async () => {
          await model.reply();
          if (e.shiftKey) await model.popOut();
        },
        a: () => model.reply("all"),
        f: async () => {
          await model.reply("forward");
          if (e.shiftKey) await model.popOut();
        },
        l: () => model.modal({ type: "labels" }),
        v: () => model.modal({ type: "move" }),
        "?": () => model.modal({ type: "shortcuts" }),
        "#": () => model.mutate("trash"),
        "!": () => model.mutate("spam"),
        z: () => model.undo(),
        x: () => {
          if (s.threads[s.selected]) model.select(s.threads[s.selected].id);
        },
      };
      if (["y", "[", "]"].includes(key)) {
        run(async () => {
          if (!s.view.startsWith("label:")) {
            model.toast("Open a label before removing it.");
            return;
          }
          const l = s.labels.find((x) => x.name === s.view.slice(6));
          const wasOpen = !!s.thread;
          const next = s.threads[s.selected + (key === "[" ? 1 : -1)]?.id;
          if (l) await model.label(l.id);
          if (key !== "y" && next) {
            const index = model.snapshot.threads.findIndex(
              (t) => t.id === next,
            );
            if (index >= 0) {
              model.patch({ selected: index });
              if (wasOpen) await model.open(next);
            }
          }
        });
        return;
      }
      if (actions[key]) run(actions[key]);
    };
    // ProseMirror handles Cmd-Enter (hard break) and Cmd-Shift-Z (redo)
    // before bubbling. Mail workflow keys must win over those editor keys.
    const composeCapture = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (
        model.snapshot.draft &&
        !model.snapshot.modal &&
        (e.metaKey || e.ctrlKey) &&
        (e.key === "Enter" ||
          ["d", "/", ";"].includes(key) ||
          (e.shiftKey &&
            [
              "o",
              "c",
              "b",
              "f",
              "s",
              "m",
              "a",
              ",",
              "<",
              "i",
              "l",
              "h",
              "p",
              "z",
            ].includes(key)))
      )
        handler(e);
    };
    document.addEventListener("keydown", composeCapture, true);
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
      document.removeEventListener("keydown", composeCapture, true);
    };
  }, [model]);
}
