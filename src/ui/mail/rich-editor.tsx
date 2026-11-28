"use client";
import { useEffect, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Emoji, { emojis } from "@tiptap/extension-emoji";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Extension } from "@tiptap/core";
import DOMPurify from "dompurify";
import {
  TextB,
  TextItalic,
  TextUnderline,
  TextStrikethrough,
  Link,
  Quotes,
  ListBullets,
  ListNumbers,
} from "@phosphor-icons/react";
import type { MailDraft } from "./types";
const MailKeys = Extension.create({
  name: "mailKeys",
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-x": () => this.editor.commands.toggleStrike(),
      "Mod-Shift-9": () => this.editor.commands.toggleBlockquote(),
      "Mod-]": () => this.editor.commands.sinkListItem("listItem"),
      "Mod-[": () => this.editor.commands.liftListItem("listItem"),
      Tab: () => this.editor.commands.sinkListItem("listItem"),
      "Shift-Tab": () => this.editor.commands.liftListItem("listItem"),
    };
  },
});
const textHtml = (v: string) =>
  v
    .split("\n")
    .map(
      (line) =>
        `<p>${line.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!) || "<br>"}</p>`,
    )
    .join("");
export function RichEditor({
  draft,
  onChange,
}: {
  draft: MailDraft;
  onChange: (v: Partial<MailDraft>) => void;
}) {
  const [link, setLink] = useState<string | null>(null);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: { openOnClick: false },
        heading: { levels: [1, 2, 3] },
      }),
      TextStyle,
      Color,
      MailKeys,
      Emoji.configure({
        emojis: emojis.map(({ fallbackImage, ...emoji }) => emoji),
        enableEmoticons: true,
      }),
    ],
    immediatelyRender: false,
    content:
      typeof window === "undefined"
        ? ""
        : DOMPurify.sanitize(draft.html || textHtml(draft.body)),
    editorProps: {
      attributes: {
        id: "compose-body",
        role: "textbox",
        "aria-label": "Message",
        "aria-multiline": "true",
        "data-placeholder": "Write your message…",
      },
      handleKeyDown(_view, event) {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "k" &&
          !event.shiftKey
        ) {
          event.preventDefault();
          setLink("");
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor }) => {
      if (draft.to) editor.commands.focus("start");
    },
    onUpdate: ({ editor }) =>
      onChange({
        body: editor.getText({ blockSeparator: "\n" }),
        html: editor.getHTML(),
      }),
  });
  useEffect(() => {
    if (!editor) return;
    const insert = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; text: string }>)
        .detail;
      if (detail?.id !== draft.id) return;
      const content = detail.text
        .split("\n")
        .flatMap((text, i) => [
          ...(i ? [{ type: "hardBreak" }] : []),
          ...(text ? [{ type: "text", text }] : []),
        ]);
      editor.chain().focus().insertContent(content).run();
    };
    window.addEventListener("simplehuman:snippet", insert);
    return () => window.removeEventListener("simplehuman:snippet", insert);
  }, [editor, draft.id]);
  if (!editor)
    return (
      <div className="editor-loading" role="status">
        Opening draft…
      </div>
    );
  return (
    <>
      <EditorContent editor={editor} />
      <div className="format-toolbar" aria-label="Text formatting">
        {[
          [TextB, "Bold", "bold"],
          [TextItalic, "Italic", "italic"],
          [TextUnderline, "Underline", "underline"],
          [TextStrikethrough, "Strikethrough", "strike"],
          [ListBullets, "Bullets", "bulletList"],
          [ListNumbers, "Numbers", "orderedList"],
          [Quotes, "Quote", "blockquote"],
        ].map(([Icon, label, name]) => {
          const Glyph = Icon as typeof TextB;
          return (
            <button
              type="button"
              key={String(name)}
              aria-label={String(label)}
              aria-pressed={editor.isActive(String(name))}
              onClick={() => {
                const chain = editor.chain().focus();
                ({
                  bold: () => chain.toggleBold().run(),
                  italic: () => chain.toggleItalic().run(),
                  underline: () => chain.toggleUnderline().run(),
                  strike: () => chain.toggleStrike().run(),
                  bulletList: () => chain.toggleBulletList().run(),
                  orderedList: () => chain.toggleOrderedList().run(),
                  blockquote: () => chain.toggleBlockquote().run(),
                })[String(name) as "bold"]?.();
              }}
            >
              <Glyph />
            </button>
          );
        })}
        <button type="button" aria-label="Add link" onClick={() => setLink("")}>
          <Link />
        </button>
        <label title="Text color" className="text-color">
          <span>A</span>
          <input
            type="color"
            aria-label="Text color"
            onChange={(e) =>
              editor.chain().focus().setColor(e.target.value).run()
            }
          />
        </label>
      </div>
      {link !== null && (
        <div className="editor-link">
          <input
            autoFocus
            type="url"
            aria-label="Link URL"
            placeholder="https://"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setLink(null);
              }
            }}
          />
          <button
            type="button"
            onClick={() => {
              if (/^https?:\/\//i.test(link))
                editor.chain().focus().setLink({ href: link }).run();
              setLink(null);
            }}
          >
            Apply link
          </button>
          <button
            type="button"
            onClick={() => {
              editor.chain().focus().unsetLink().run();
              setLink(null);
            }}
          >
            Remove link
          </button>
        </div>
      )}
    </>
  );
}
