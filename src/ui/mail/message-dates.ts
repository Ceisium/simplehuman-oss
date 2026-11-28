import { casual } from "chrono-node";
export type MessageTextPart = { text: string; href?: string; date?: string };
// Chrono also accepts durations, product codes such as "3W", and the word
// "Weekday". Only calendar expressions should become Calendar controls.
const calendarWords =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|today|tomorrow|yesterday|tonight)\b/i;
function calendarDates(text: string, reference: number) {
  return casual
    .parse(text, new Date(reference), { forwardDate: true })
    .filter((r) => {
      if (!r.start.isCertain("day") && !r.start.isCertain("weekday"))
        return false;
      const before = text.slice(0, r.index),
        after = text.slice(r.index + r.text.length);
      if (/[\p{L}\p{N}_]$/u.test(before) || /^[\p{L}\p{N}_]/u.test(after))
        return false;
      return (
        calendarWords.test(r.text) ||
        /\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/.test(r.text) ||
        /\b(?:this|next|last|in|after|before)\b.*\b(?:days?|weeks?|months?|years?|weekend)\b/i.test(
          r.text,
        )
      );
    });
}
// React renders these parts as text. Only explicit HTTP/mailto URLs and dates
// parsed by the app become links; message text is never interpreted as markup.
export function messageTextParts(
  text: string,
  reference: number,
): MessageTextPart[] {
  const parts: MessageTextPart[] = [];
  let datesLeft = 80;
  const appendText = (value: string) => {
    const dates =
      value.length < 20000 && datesLeft > 0
        ? calendarDates(value, reference).slice(0, datesLeft)
        : [];
    let cursor = 0;
    for (const date of dates) {
      if (date.index < cursor) continue;
      parts.push({ text: value.slice(cursor, date.index) });
      // "On Mon, Nov 9" in a quote is this year, not next year.
      const at = date.start.date();
      if (!date.start.isCertain("year") && at.getTime() - reference > 200 * 86400000) {
        const back = new Date(at);
        back.setFullYear(back.getFullYear() - 1);
        if (reference - back.getTime() < 60 * 86400000) at.setFullYear(at.getFullYear() - 1);
      }
      const stamp = at.toISOString();
      parts.push({ text: date.text, href: `#date-${stamp}`, date: stamp });
      cursor = date.index + date.text.length;
      datesLeft--;
    }
    parts.push({ text: value.slice(cursor) });
  };
  let cursor = 0;
  for (const match of text.matchAll(/(?:https?:\/\/|mailto:)[^\s<>"']+/gi)) {
    appendText(text.slice(cursor, match.index));
    const href = match[0].replace(/[),.;!?]+$/, "");
    parts.push({ text: href, href });
    cursor = match.index + href.length;
  }
  appendText(text.slice(cursor));
  return parts;
}
// Work only on sanitized, inert DOM. Email-supplied data attributes are cleared
// first; app date links are made from parser results, never email attributes.
export function linkMessageDates(doc: Document, reference: number) {
  doc
    .querySelectorAll("[data-mail-date]")
    .forEach((e) => e.removeAttribute("data-mail-date"));
  const walker = doc.createTreeWalker(doc.body, 4),
    nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (
      !node.parentElement?.closest("a,style,pre,code,summary,details,script") &&
      node.textContent &&
      node.textContent.length < 20000
    )
      nodes.push(node);
  }
  let total = 0;
  for (const node of nodes) {
    if (total >= 80) break;
    const text = node.textContent!,
      dates = calendarDates(text, reference);
    if (!dates.length) continue;
    const fragment = doc.createDocumentFragment();
    let cursor = 0;
    for (const date of dates.slice(0, 80 - total)) {
      if (date.index < cursor) continue;
      fragment.append(doc.createTextNode(text.slice(cursor, date.index)));
      const link = doc.createElement("a"),
        stamp = date.start.date().toISOString();
      link.textContent = date.text;
      link.href = `#date-${stamp}`;
      link.dataset.mailDate = stamp;
      link.title = "View date in Calendar";
      fragment.append(link);
      cursor = date.index + date.text.length;
      total++;
    }
    fragment.append(doc.createTextNode(text.slice(cursor)));
    node.replaceWith(fragment);
  }
}
