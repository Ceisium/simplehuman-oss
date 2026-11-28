"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { emailDocument, replaceUnavailableImage } from "./email-document";
import type { MailMessage, MailRpc } from "./types";
import { messageTextParts } from "./message-dates";
function PlainBody({
  text,
  reference,
  onDate,
}: {
  text: string;
  reference: number;
  onDate?: (date: string) => void;
}) {
  const parts = useMemo(
    () => messageTextParts(text, reference),
    [text, reference],
  );
  return (
    <div className="plain-body">
      {parts.map((part, i) =>
        part.href ? (
          <a
            key={i}
            href={part.href}
            target={part.date ? undefined : "_blank"}
            rel="noopener noreferrer"
            data-mail-date={part.date}
            title={part.date ? "View date in Calendar" : undefined}
            onClick={
              part.date
                ? (event) => {
                    event.preventDefault();
                    onDate?.(part.date!);
                  }
                : undefined
            }
          >
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </div>
  );
}
export function MessageBody({
  message,
  rpc,
  onDate,
}: {
  message: MailMessage;
  rpc: MailRpc;
  onDate?: (date: string) => void;
}) {
  const [remote, setRemote] = useState(true),
    [plain, setPlain] = useState(false),
    [images, setImages] = useState<Record<string, string>>({}),
    [inlineAttempt, setInlineAttempt] = useState(0),
    [inlineLoading, setInlineLoading] = useState(false),
    [inlineFailures, setInlineFailures] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null),
    [height, setHeight] = useState(80);
  const inlineReads = useMemo(
    () => new Map<string, ReturnType<MailRpc>>(),
    [message, rpc, inlineAttempt],
  );
  useEffect(() => {
    let live = true;
    async function inline() {
      const map: Record<string, string> = {};
      let failures = 0;
      setInlineLoading(true);
      for (const f of message.attachments.filter(
        (f) => f.contentId && f.mimeType.toLowerCase().startsWith("image/"),
      )) {
        if (!live) return;
        try {
          const key = f.id || f.contentId!;
          let pending = inlineReads.get(key);
          if (!f.data && !pending) {
            pending = rpc("ATTACHMENT", {
              messageId: message.id,
              attachmentId: f.id,
            });
            inlineReads.set(key, pending);
          }
          const r = f.data ? { data: f.data } : await pending!;
          if (!live) return;
          map[f.contentId!.replace(/^<|>$/g, "")] =
            `data:${f.mimeType};base64,${r.data.replace(/-/g, "+").replace(/_/g, "/")}`;
        } catch {
          if (!live) return;
          failures++;
        }
      }
      if (live) {
        setImages((previous) =>
          Object.keys(previous).length === Object.keys(map).length &&
          Object.entries(map).every(([id, value]) => previous[id] === value)
            ? previous
            : map,
        );
        setInlineFailures(failures);
        setInlineLoading(false);
        inlineReads.clear();
      }
    }
    void inline();
    return () => {
      live = false;
    };
  }, [message, rpc, inlineAttempt, inlineReads]);
  const document = useMemo(
    () =>
      typeof window === "undefined"
        ? null
        : emailDocument(message, images, remote),
    [message, images, remote],
  );
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let observer: ResizeObserver | undefined,
      frameDocument: Document | null = null;
    const click = (event: Event) => {
      const link = (event.target as Element).closest?.("a[data-mail-date]");
      const value = link?.getAttribute("data-mail-date");
      if (value && Number.isFinite(Date.parse(value))) {
        event.preventDefault();
        onDate?.(value);
      }
    };
    const keydown = (event: KeyboardEvent) => {
      // Let Enter activate a focused message link or app date link. Forwarding
      // it as a reader shortcut would open reply-all and cancel activation.
      if (
        event.key === "Enter" &&
        (event.target as Element).closest?.("a[href]")
      )
        return;
      const forwarded = new KeyboardEvent("keydown", {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        repeat: event.repeat,
        isComposing: event.isComposing,
        bubbles: true,
        cancelable: true,
      });
      if (!el.dispatchEvent(forwarded)) event.preventDefault();
    };
    const imageError = (event: Event) => {
      const image = event.target as HTMLImageElement | null;
      if (image?.tagName === "IMG" && image.isConnected)
        replaceUnavailableImage(image);
    };
    const size = () => {
      const doc = el.contentDocument;
      if (!doc?.body) return;
      // Include document padding. Reading body height alone clips its lower edge.
      const body = doc.body.getBoundingClientRect();
      setHeight(Math.max(40, Math.min(50000, body.height + 36)));
    };
    const load = () => {
      observer?.disconnect();
      frameDocument?.removeEventListener("keydown", keydown);
      frameDocument?.removeEventListener("click", click);
      frameDocument?.removeEventListener("error", imageError, true);
      frameDocument = el.contentDocument;
      frameDocument?.addEventListener("keydown", keydown);
      frameDocument?.addEventListener("click", click);
      frameDocument?.addEventListener("error", imageError, true);
      // Errors can arrive before the iframe load event and its listeners.
      for (const image of Array.from(frameDocument?.images || []))
        if (image.complete && !image.naturalWidth)
          replaceUnavailableImage(image);
      const body = frameDocument?.body;
      if (body) {
        observer = new ResizeObserver(size);
        observer.observe(body);
        size();
      }
    };
    el.addEventListener("load", load);
    load();
    return () => {
      observer?.disconnect();
      frameDocument?.removeEventListener("keydown", keydown);
      frameDocument?.removeEventListener("click", click);
      frameDocument?.removeEventListener("error", imageError, true);
      el.removeEventListener("load", load);
    };
  }, [document?.srcDoc, plain, onDate]);
  if (!message.html || plain)
    return (
      <>
        <PlainBody
          text={
            message.visibleText ??
            message.text ??
            "No plain-text version is available."
          }
          reference={message.date}
          onDate={onDate}
        />
        {message.visibleText !== undefined && (
          <details className="plain-quotes">
            <summary>Show full message</summary>
            <PlainBody
              text={message.text}
              reference={message.date}
              onDate={onDate}
            />
          </details>
        )}
        {message.html && (
          <button
            className="text-button body-toggle"
            onClick={() => setPlain(false)}
          >
            Show formatted message
          </button>
        )}
      </>
    );
  return (
    <>
      {!!document?.blockedImages && !remote && (
        <div className="email-privacy email-image-notice">
          <span>Remote images are hidden.</span>
          <button className="text-button" onClick={() => setRemote(true)}>
            Load remote images
          </button>
        </div>
      )}
      <iframe
        ref={frame}
        className="html-email"
        title={`Email from ${message.from.name || message.from.email}`}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={document?.srcDoc}
        style={{ height }}
      />
      <div className="email-privacy">
        {remote && !!document?.remoteImages && (
          <button className="text-button" onClick={() => setRemote(false)}>
            Hide remote images
          </button>
        )}
        {!!inlineFailures && (
          <>
            <span role="status">Some embedded images could not load.</span>
            <button
              className="text-button"
              disabled={inlineLoading}
              onClick={() => setInlineAttempt((n) => n + 1)}
            >
              Retry embedded images
            </button>
          </>
        )}
        <button className="text-button" onClick={() => setPlain(true)}>
          Show plain text
        </button>
      </div>
    </>
  );
}
