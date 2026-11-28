// Mail insights: category, "needs action", due dates and dashboard facts.
//
// These rules run everywhere (browser demo, Worker, tests) and need no AI.
// When the owner turns AI on, the Worker refines the same shape with the
// OpenAI Decisions API (src/backend/ai.mjs). Callers never depend on which
// source produced a result.
import { casual } from "chrono-node";

export const INSIGHTS_VERSION = 3;

export const CATEGORIES = [
  ["person", "People"],
  ["work", "Work"],
  ["finance", "Finance"],
  ["subscription", "Subscriptions"],
  ["travel", "Travel"],
  ["package", "Packages"],
  ["security", "Security"],
  ["calendar", "Events"],
  ["newsletter", "Newsletters"],
  ["promotion", "Promotions"],
  ["social", "Social"],
  ["notification", "Updates"],
];
export const CATEGORY_NAME = Object.fromEntries(CATEGORIES);

export const ACTION_KINDS = {
  reply: "Reply",
  pay: "Pay",
  approve: "Approve",
  sign: "Sign",
  schedule: "Schedule",
  rsvp: "RSVP",
  review: "Review",
  verify: "Confirm",
};

const DAY = 86400000;
const lower = (v) => String(v || "").toLowerCase();
const has = (text, words) => words.some((w) => (typeof w === "string" ? text.includes(w) : w.test(text)));

const BULK_SENDER =
  /(^|[._+-])(no-?reply|do-?not-?reply|notifications?|notify|alerts?|updates?|news(letter)?|digest|hello|hi|team|support|billing|receipts?|invoices?|orders?|shipping|info|marketing|statements?|account|accounts|service|mailer|bounce|postmaster|system|reports?|security|travel|bookings?|reservations?|ci|builds?|deploy|developers?|reviews?|reminders?|notices?|members?|community|store|shop|app|admin|payments?|payouts?|noreply|automated|robot|bot|tickets?|tracking|customs|disputes?|compliance|legal|renewals?|leasing|documents?|subscriptions?|members(hip)?|care|help|contact|sales|events?|rewards?|offers?|deals|digest|editor|editors|press|jobs|careers|hr|payroll|accounts?payable|ap|ar|finance|treasury|kassenbon|confirm(ation)?s?|verify|verification)([._+-]|@)/;
const AUTOMATED_TEXT = /(no (further )?action (is )?(needed|required)|do not reply|please do not reply|this (is an|was an) automated|you are receiving this|you're receiving this|manage (your )?(email|notification)s? (settings|preferences)|unsubscribe|view (it )?in (your )?browser)/i;
const AUTO_REPLY = /^(automatic reply|auto-?reply|out of (the )?office|ooo\b|away:)/i;
const BOUNCE = /(delivery status notification|undeliverable|mail delivery (failed|subsystem)|returned mail|delivery (has )?failed)/i;

function lastExternal(thread, me) {
  for (let i = thread.messages.length - 1; i >= 0; i--)
    if (lower(thread.messages[i].from?.email) !== me) return thread.messages[i];
  return null;
}
function bodyOf(message) {
  if (!message) return "";
  const text = message.visibleText || message.text || message.snippet || "";
  if (text) return text;
  return String(message.html || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
}
// Remove quoted history so an old question does not count again.
function fresh(text) {
  const lines = String(text).split("\n");
  const out = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*On .{4,120} wrote:\s*$/.test(line) || /^-{2,}\s*(Original|Forwarded) Message/i.test(line)) break;
    out.push(line);
  }
  return out.join("\n");
}

// A person's address usually carries their name: owen.hart@ ↔ "Owen Hart".
// Role addresses (leasing@, tracking@, payouts@) do not.
export function looksHuman(message) {
  const email = lower(message?.from?.email);
  const local = email.split("@")[0] || "";
  const name = String(message?.from?.name || "").trim();
  if (!local || BULK_SENDER.test(local + "@")) return false;
  if (!name || lower(name) === email) return /^[a-z]+[._-][a-z]+\d*$/.test(local);
  if (/[^\u0000-\u024f\s.,'’()-]/.test(name)) return true; // non-Latin names
  const tokens = lower(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z]+/).filter((t) => t.length >= 3);
  const flat = local.replace(/[^a-z]/g, "");
  return tokens.some((t) => flat.includes(t) || (t.length >= 4 && flat.startsWith(t.slice(0, 4))));
}
export function isBulk(thread, message) {
  const email = lower(message?.from?.email);
  return !!message?.unsubscribe || !!message?.bulk || BULK_SENDER.test(email.split("@")[0] + "@") || /@(mail|email|e|news|notify|alerts?)\./.test(email)
    || AUTOMATED_TEXT.test(bodyOf(message).slice(0, 3000)) || !looksHuman(message);
}

export function categorize(thread, me) {
  const last = thread.messages.at(-1);
  const external = lastExternal(thread, me) || last;
  const subject = lower(thread.subject);
  const body = lower(fresh(bodyOf(external))).slice(0, 4000);
  const text = `${subject}\n${lower(thread.snippet)}\n${body}`;
  const bulk = isBulk(thread, external);
  const files = thread.messages.flatMap((m) => m.attachments || []);
  if (BOUNCE.test(thread.subject)) return "notification";
  if (AUTO_REPLY.test(thread.subject)) return "notification";
  const invite = files.some((f) => /\.ics$/i.test(f.filename) || /calendar/i.test(f.mimeType || "")) || /^(invitation|updated invitation|accepted|declined|tentative|canceled event|cancelled event)\b/.test(subject);
  if (!bulk) {
    if (invite) return "calendar";
    const domain = lower(external?.from?.email).split("@")[1] || "";
    return domain && domain === (me.split("@")[1] || "") ? "work" : "person";
  }
  // Bulk mail: a newsletter issue that happens to mention money stays a newsletter.
  if (/(#\d+|\bweekly\b|\bdigest\b|newsletter|\bissue\b|edition|roundup)/.test(subject) && !/(statement|invoice|receipt|bill|payment|renew|trial)/.test(subject)) return "newsletter";
  if (has(text, [/\b(new )?sign-?in\b/, "verification code", "security alert", "password (was )?(changed|reset)", /password (was )?(changed|reset)/, "two-factor", "2fa", /\bsuspicious\b/, "unusual activity", "verify your (identity|account)", /verify your (identity|account)/, "account (has been )?locked", /account (has been )?locked/, "new device"]) && (bulk || /security|bank|account/.test(text)))
    return "security";
  if (invite || has(text, ["you're invited", "you are invited", "rsvp", "appointment", "reminder of your"]))
    return "calendar";
  if (has(text, [/\bflight\b/, "boarding pass", "itinerary", /\bcheck-?in\b.*\b(open|now|online)\b/, "gate change", "hotel reservation", "your reservation", "booking confirmation", "your trip", /\btrain\b.*\bticket\b/, "rental car", "car rental", "departure", "e-ticket"]) && !has(subject, ["% off", "sale"]))
    return "travel";
  if (has(text, ["has shipped", "shipped", "out for delivery", "was delivered", "has been delivered", "delivered", "tracking number", "track your package", "delivery attempt", "customs", "your package", "your parcel", "return label", "delivery is delayed", "delayed"]) && has(text, ["order", "package", "parcel", "delivery", "shipment", "tracking"]))
    return "package";
  if (has(text, ["subscription", "renews", "renewal", "will renew", "auto-renew", "free trial", "trial ends", "trial ending", "membership", "your plan", "price increase", "price change", "new price", "billing cycle", "cancellation confirm", "subscription cancel", "domain renewal", "seat price", "next billing date", "next charge", "billed monthly", "billed annually", "billing period"]))
    return "subscription";
  if (has(text, ["invoice", "receipt", "statement", "payment", "payout", "refund", /\bbill\b/, "amount due", "balance", "charged", "transfer", "tax document", "tax form", /\b1099\b/, "purchase", "order total", "paid", "your order", "transaction", "dispute"]))
    return "finance";
  if (has(subject, [/\d+% off/, /\bsale\b/, /\bdeals?\b/, /\boffer\b/, "limited time", "discount", "promo", "coupon", "free shipping", "last chance", "black friday", /\breward\b/, /\bfree\b/]) || has(text, [/\d+% off/, "promo code", "coupon code", "shop now", "use code"]))
    return "promotion";
  if (has(text, ["mentioned you", "commented", "replied to your", "new follower", "invited you", "tagged you", "liked your", "reacted", "new comment", "new replies", "featured"]))
    return "social";
  if (external?.unsubscribe || has(text, ["newsletter", "digest", "this week in", "issue #", "edition", "read online", "view in browser"]))
    return "newsletter";
  return "notification";
}

const REPLY_ASK = [
  /[?؟？]/,
  "can you", "could you", "would you", "will you", "let me know", "thoughts", "what do you think", "please confirm",
  "please reply", "please let", "get back to me", "your take", "any chance", "are you free", "does that work", "can we",
  "how about", "would love your", "when you get a chance", "send me", "share the",
];
const ACTION_WORDS = [
  ["sign", [/\bsign\b(?![- ]?(in|up|out|on)\b)/, "signature", "e-sign", "docusign"]],
  ["approve", [/\bapprov(e|al)\b/, "sign-off", "sign off", "access request", "requested access", "accept the (updated )?agreement", /accept the (updated )?(agreement|terms)/]],
  ["pay", [/payment (is )?(due|failed|declined)/, "amount due", "minimum due", "minimum payment", /past[- ]due/, /\boverdue\b/, "update your payment", "update your card", "pay now", "balance due", /amount:?\s*[$€£₹]?\s?\d[\d,.]*\s*\n?\s*due\b/, /\bdue:/, "minimum payment due", "amount due", "card was declined", "could not process", "customs fee", "renewal failed", "pay by"]],
  ["rsvp", ["rsvp", "you're invited", "you are invited", "please respond", "will you attend", "invitation:"]],
  ["schedule", ["reschedule", "schedule a", "book a time", "pick a time", "missed delivery", "delivery attempt", "choose a new", "arrange", "find a time", "availability"]],
  ["verify", ["confirm your", "verify", "action required", "please confirm", "confirm the change", "confirm the new", "review the change"]],
  ["review", ["please review", "needs your review", "review requested", "build failed", "failed on main", "vulnerability", "dispute", "evidence", "rejected", "fix required", "expiring", "expires", "will expire", "quota", "bounced", "could not be delivered", "undeliverable", "is due", "due tomorrow", "due today",
    "due back", "trial ends", "trial of", "check-in opens", "check in opens", "register the product", "register your", "flagged", "advisory", "submission", "not active yet", "confirm the new time", "confirm your new"]],
];
const NOT_ACTION = /^(fwd?:\s*)?(re:\s*)?(\+1|thanks!?|thank you!?|sounds good!?|ok(ay)?!?|got it!?|great!?)\s*$/i;

function actionFor(thread, me, category) {
  const last = thread.messages.at(-1);
  if (!last) return null;
  if (lower(last.from?.email) === me) return null; // the ball is in their court
  if (["promotion", "newsletter", "social"].includes(category)) return null;
  if (AUTO_REPLY.test(thread.subject)) return null;
  const body = fresh(bodyOf(last));
  const text = lower(`${thread.subject}\n${body}`);
  if (NOT_ACTION.test(body.trim())) return null;
  if (category === "person" || category === "work") {
    for (const [kind, words] of ACTION_WORDS) if (["sign", "approve"].includes(kind) && has(text, words)) return kind;
    if (has(text, REPLY_ASK)) return "reply";
    if (has(text, ["please review", "can you review", "take a look"])) return "review";
    return null;
  }
  // Sign-in notices and phishing need no click. Advisories need a review.
  if (category === "security") return has(text, ["advisory", "vulnerability", "cve-"]) ? "review" : null;
  if (/no (further )?action (is )?(needed|required)/.test(text)) return null;
  if (category === "calendar") return has(text, ["invitation", "invited", "rsvp", "respond", "accept"]) && !/^(accepted|declined)/.test(lower(thread.subject)) ? "rsvp" : null;
  for (const [kind, words] of ACTION_WORDS) if (has(text, words)) return kind;
  return null;
}

// Find a date that follows one of the cue words, relative to the message date.
const DUE_CUE = /(due|by|before|until|expires?|expiring|ends?|ending|renews?|renewal|departs?|departure|deliver(y|ed)?|arriv(es|ing)|eta|deadline|respond by|pay by|opens?)\b/i;
const EVENT_CUE = /(on|at|starts?|date|when|from)\b/i;
export function findDue(text, ref, cue = DUE_CUE) {
  const results = casual.parse(String(text).slice(0, 5000), new Date(ref), { forwardDate: true });
  let best = null;
  for (const r of results) {
    const before = String(text).slice(Math.max(0, r.index - 40), r.index);
    if (!cue.test(before) && !DUE_CUE.test(before)) continue;
    let at = r.start.date().getTime();
    if (!Number.isFinite(at)) continue;
    // A date without a year that already passed this week is not next year.
    if (!r.start.isCertain("year") && at - ref > 200 * 86400000) {
      const back = new Date(at); back.setFullYear(back.getFullYear() - 1);
      if (ref - back.getTime() < 60 * 86400000) at = back.getTime();
    }
    // Only day-level or better; ignore bare times far from any date.
    if (!r.start.isCertain("day") && !r.start.isCertain("weekday")) continue;
    if (!best || Math.abs(at - ref) < Math.abs(best - ref)) best = at;
  }
  return best;
}

const MONEY = /(?:(USD|EUR|GBP|INR|CAD|AUD)\s?|([$€£₹]))\s?(\d{1,3}(?:[,\s]\d{3})*(?:\.\d{2})?|\d+(?:\.\d{2})?)|(\d{1,3}(?:,\d{3})*(?:\.\d{2})?)\s?(USD|EUR|GBP|INR)/g;
const SYMBOL = { $: "USD", "€": "EUR", "£": "GBP", "₹": "INR" };
export function findAmount(text) {
  const source = String(text);
  let best = null;
  for (const m of source.matchAll(MONEY)) {
    const currency = m[1] || SYMBOL[m[2]] || m[5] || "USD";
    const value = Number((m[3] || m[4]).replace(/[,\s]/g, ""));
    if (!Number.isFinite(value) || value <= 0) continue;
    const before = lower(source.slice(Math.max(0, m.index - 48), m.index));
    const score = /(minimum|min\.? due|amount due|pay by|fee)/.test(before) ? 3
      : /(due|total|amount|charged|balance|payment|paid|price|now|refund|payout|renew)/.test(before) ? 2 : 1;
    if (!best || score > best.score) best = { amount: value.toFixed(2), currency, score };
  }
  return best ? { amount: best.amount, currency: best.currency } : null;
}

function senderName(message) {
  const name = String(message?.from?.name || "").trim();
  if (name && name !== message?.from?.email) return name.replace(/\s+(team|support|billing|notifications?)$/i, "");
  // A person with no display name: use the address, not their mail host.
  if (message && looksHuman(message)) return String(message.from?.email || "").split("@")[0];
  const domain = lower(message?.from?.email).split("@")[1] || "";
  const base = domain.split(".").at(-2) || domain;
  return base ? base[0].toUpperCase() + base.slice(1) : "";
}

function factsFor(thread, category, me) {
  const message = lastExternal(thread, me) || thread.messages.at(-1);
  const text = `${thread.subject}\n${thread.snippet}\n${fresh(bodyOf(message))}`;
  const ref = message?.date || thread.date;
  const facts = { merchant: senderName(message) };
  const money = findAmount(text);
  if (money && ["finance", "subscription", "package", "travel"].includes(category)) Object.assign(facts, money);
  const l = lower(text);
  // What kind of money mail this is: spending views count charges only.
  if (["finance", "subscription"].includes(category) && facts.amount) {
    facts.kind = /refund|refunded|credited|money back/.test(l) ? "refund"
      : /payout|paid out|deposit(ed)?|transfer (sent|received)|you received|payment received from/.test(l) ? "payout"
      : /statement (is ready|balance)|statement balance|your statement/.test(l) ? "statement"
      : /(payment|amount|balance|minimum|rent|bill|invoice)\b.{0,40}\bis due\b|\bis due\b|(payment|amount|balance|minimum) (is )?due|\bdue (on|by|in|today|tomorrow|\w+day)\b|pay by|past due|overdue|failed|declined|could not/.test(l) ? "bill"
      : /receipt|charged|paid|payment (of|for)|thank(s| you) for (your )?(payment|order|purchase)|order total|you('ve| have) been billed|invoice paid|renewed|amount charged/.test(l) ? "charge"
      : "other";
  }
  if (["finance", "subscription"].includes(category))
    facts.period = /(per|a|each|\/)\s?(year|yr)|annual(ly)?|yearly/.test(l) ? "yearly"
      : /(per|a|each|\/)\s?(month|mo)\b|monthly/.test(l) ? "monthly"
      : /(per|a|each|\/)\s?week|weekly/.test(l) ? "weekly" : undefined;
  if (category === "subscription") {
    const renew = /(renew|renewal|auto-renew|next billing|next charge|next payment)/.test(l) ? findDue(text, ref, /(next billing( date)?|next charge|next payment|renews?( on)?|renewal( date)?)\b/i) : null;
    if (renew) facts.renewsOn = renew;
    if (/trial/.test(l)) facts.trialEndsOn = findDue(text, ref) || undefined;
    const change = text.match(/from\s+([$€£₹]\s?\d+(?:\.\d{2})?)\s+to\s+([$€£₹]\s?\d+(?:\.\d{2})?)/i);
    if (change) facts.priceChange = `${change[1].replace(/\s/g, "")} → ${change[2].replace(/\s/g, "")}`;
    if (/cancel(l)?ed|cancellation/.test(l)) facts.status = "cancelled";
    else if (/failed|declined/.test(l)) facts.status = "failed";
  }
  if (category === "travel") {
    const route = text.match(/\b([A-Z]{3})\s*(?:→|->|–|-|to)\s*([A-Z]{3})\b/);
    const code = text.match(/(?:confirmation|booking|record locator|reservation)(?:\s*(?:code|number|#))?[:\s#]+([A-Z0-9]{5,8})\b/i);
    facts.trip = {
      from: route?.[1] || "", to: route?.[2] || "",
      departs: findDue(text, ref) || null,
      confirmation: code?.[1] || "",
      carrier: facts.merchant,
      kind: /hotel|stay|check-in date/.test(l) ? "hotel" : /train|rail/.test(l) ? "train" : /rental car|car rental/.test(l) ? "car" : "flight",
    };
  }
  if (category === "package") {
    const tracking = text.match(/(?:tracking(?:\s*(?:number|#|no\.?))?)[:\s#]+([A-Z0-9]{8,30})/i);
    const status = /(failed delivery|delivery attempt|missed)/.test(l) ? "attempted" : /delayed|delay/.test(l) ? "delayed"
      : /out for delivery/.test(l) ? "out_for_delivery" : /(was |has been )?delivered/.test(l) && !/will be delivered|to be delivered/.test(l) ? "delivered"
      : /customs/.test(l) ? "customs" : /shipped|on its way|in transit/.test(l) ? "in_transit" : /return/.test(l) ? "return" : "ordered";
    facts.package = { carrier: facts.merchant, status, eta: findDue(text, ref) || null, tracking: tracking?.[1] || "" };
  }
  // One-time codes (sign-in, verification): show them without opening.
  const code = text.match(/\b(?:code|passcode|one-time password|otp|pin)\b[^0-9\n]{0,24}?(\d{4,8}|\d{3}[- ]\d{3})\b/i);
  if (code && ["security", "notification", "person", "work"].includes(category) && !/(order|invoice|tracking|zip|postal)/i.test(text.slice(Math.max(0, code.index - 30), code.index)))
    facts.code = code[1].replace(/[- ]/g, "");
  if (category === "calendar") {
    const when = findDue(text, ref, EVENT_CUE);
    facts.event = { title: thread.subject.replace(/^(updated )?invitation:\s*/i, ""), starts: when || null };
  }
  return facts;
}

export function reasonFor(kind, category, thread, facts, due, me) {
  const who = senderName(lastExternal(thread, me));
  // Timing lives on the due chip; a reason names a date only when it is ahead.
  const when = due && due > Date.now() ? ` ${relativeDay(due)}` : "";
  const money = facts.amount ? ` ${formatMoney(facts.amount, facts.currency)}` : "";
  switch (kind) {
    case "reply": return `${who} is waiting for your reply`;
    case "pay": return `Payment${money} due${when}`.replace(" due ", due ? " due " : " ").trim();
    case "approve": return `${who} needs your approval${when ? ` by${when}` : ""}`;
    case "sign": return `Signature needed${when ? ` by${when}` : ""}`;
    case "rsvp": return `RSVP to ${facts.event?.title || thread.subject}`;
    case "schedule": return category === "package" ? "Reschedule the delivery" : `Pick a time with ${who}`;
    case "verify": return category === "security" ? "Check this sign-in" : `Confirm the change${when ? ` by${when}` : ""}`;
    case "review": return `Review: ${thread.subject}`.slice(0, 90);
    default: return "";
  }
}

export function formatMoney(amount, currency = "USD") {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(amount));
  } catch {
    return `${currency} ${amount}`;
  }
}
export function relativeDay(at, now = Date.now()) {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const days = Math.floor((at - start.getTime()) / DAY);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  if (days < -1) return `${-days} days ago`;
  if (days < 7) return new Date(at).toLocaleDateString("en-US", { weekday: "long" });
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
export function urgencyOf(due, now = Date.now()) {
  if (!due) return "later";
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  if (due < now - 3600000) return "overdue";
  if (due <= end.getTime()) return "today";
  if (due <= end.getTime() + 3 * DAY) return "soon";
  return "later";
}

// One thread → one insight. `me` is the receiving account's address.
export function analyzeThread(thread, { me = "", now = Date.now() } = {}) {
  me = lower(me);
  const category = categorize(thread, me);
  const kind = actionFor(thread, me, category);
  const facts = factsFor(thread, category, me);
  const last = lastExternal(thread, me) || thread.messages.at(-1);
  let due = kind ? findDue(`${thread.subject}\n${fresh(bodyOf(last))}`, last?.date || thread.date) : null;
  if (!due && kind === "pay" && facts.renewsOn) due = facts.renewsOn;
  // Money you still have to pay, or someone asks you to approve, is not spent.
  if (facts.kind === "charge" && kind && ["pay", "approve", "sign", "review"].includes(kind)) facts.kind = kind === "pay" ? "bill" : "other";
  // A reply nobody asked for in a month is no longer pending.
  const stale = kind === "reply" && now - (last?.date || thread.date) > 30 * DAY;
  const needsAction = !!kind && !stale && !thread.labels?.includes("TRASH") && !thread.labels?.includes("SPAM");
  const human = category === "person" || category === "work";
  return {
    v: INSIGHTS_VERSION,
    source: "rules",
    category,
    needsAction,
    actionKind: needsAction ? kind : null,
    reason: needsAction ? reasonFor(kind, category, thread, facts, due, me) : "",
    due: needsAction ? due : null,
    urgency: needsAction ? urgencyOf(due, now) : null,
    // Important: what matters, not what to do. People who write to you,
    // anything you must act on, and Gmail-important mail that is not bulk.
    important: needsAction || human || (thread.labels?.includes("IMPORTANT") && !["newsletter", "promotion", "social", "notification"].includes(category)),
    facts,
    labels: [],
  };
}

// The key changes when a new message arrives, so cached insights refresh.
export const insightKey = (accountId, thread) => `${accountId}:${thread.id}:${thread.messages.at(-1)?.id || thread.date}`;

// User-defined label classifiers without AI: match words in sender, subject
// and body. With AI on, the Worker asks the model instead (description).
export function ruleMatches(classifier, thread) {
  const rule = classifier.rule || {};
  const from = thread.messages.map((m) => lower(`${m.from?.name} ${m.from?.email}`)).join(" ");
  const subject = lower(thread.subject);
  const body = lower(`${thread.snippet} ${bodyOf(thread.messages.at(-1))}`);
  const list = (v) => String(v || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const senders = list(rule.from), words = list(rule.words);
  if (!senders.length && !words.length) return false;
  const senderHit = !senders.length || senders.some((s) => from.includes(s));
  const wordHit = !words.length || words.some((w) => subject.includes(w) || body.includes(w));
  return senderHit && wordHit;
}
