import { decodeWords } from "postal-mime";
import EmailReplyParser from "email-reply-parser";
import { parseGmailThread } from "./mail.js";
/** Gmail has already decoded the MIME structure. Use maintained header and reply parsers. */
export function decorateThread(thread: any) {
  thread.subject = decodeWords(thread.subject);
  for (const m of thread.messages) {
    m.subject = decodeWords(m.subject);
    m.from.name = decodeWords(m.from.name);
    m.to = decodeWords(m.to);
    m.cc = decodeWords(m.cc);
    if (m.text && m.text.length < 300000) {
      const parsed = new EmailReplyParser().read(m.text);
      if (parsed.getFragments().some((f) => f.isQuoted())) {
        m.visibleText = parsed
          .getFragments()
          .filter((f) => !f.isQuoted() && (!f.isHidden() || f.isSignature()))
          .map((f) => f.getContent())
          .join("\n")
          .trim();
      }
    }
    for (const f of m.attachments) f.filename = decodeWords(f.filename);
  }
  return thread;
}
export const parseMailThread = (raw: any) =>
  decorateThread(parseGmailThread(raw));
