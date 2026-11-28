// Months of billing history for the demo, so views can show trends:
// recurring subscription receipts (with a price rise, a cancellation and a
// yearly plan) and everyday shopping receipts. All names are fictional.
const HOUR = 3600000;
const fmt = (d) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const money = (n) => `$${n.toFixed(2)}`;

// A small fixed random source, so the demo is the same on every load.
function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

const SUBSCRIPTIONS = [
  { account: "personal", name: "Streamly", email: "billing@streamly.example", plan: "Streamly Premium", price: () => 15.49, day: 3, months: 7 },
  { account: "personal", name: "Tunebox", email: "receipts@tunebox.example", plan: "Tunebox Individual", price: (i) => (i < 2 ? 12.99 : 10.99), day: 12, months: 7, rise: { from: 10.99, to: 12.99, monthsAgo: 2 } },
  { account: "personal", name: "Pagewise", email: "billing@pagewise.example", plan: "Pagewise Plus", price: () => 9.99, day: 20, months: 7 },
  { account: "personal", name: "Ironside Gym", email: "membership@ironsidegym.example", plan: "Ironside Flex membership", price: () => 45, day: 1, months: 6, endMonthsAgo: 2 },
  { account: "work", name: "Canvasly", email: "billing@canvasly.example", plan: "Canvasly Team, 3 seats", price: () => 36, day: 5, months: 7 },
  { account: "work", name: "Tracklane", email: "invoices@tracklane.example", plan: "Tracklane Standard", price: () => 24, day: 8, months: 7 },
  { account: "work", name: "Notely Cloud", email: "billing@notelycloud.example", plan: "Notely Cloud Pro", price: () => 8, day: 15, months: 7 },
  { account: "side", name: "Lumenhost", email: "billing@lumenhost.example", plan: "Lumenhost Starter VPS", price: () => 12, day: 2, months: 7 },
  { account: "side", name: "Mailrocket", email: "billing@mailrocket.example", plan: "Mailrocket 10k", price: () => 15, day: 18, months: 4 },
];
const SHOPS = [
  ["Lantern Goods", "orders@lanterngoods.example", [18, 64]],
  ["Saffron Bazaar", "receipts@saffronbazaar.example", [22, 90]],
  ["Harbor Grocer", "receipts@harborgrocer.example", [35, 140]],
  ["Bluebird Books", "orders@bluebirdbooks.example", [12, 48]],
  ["Fieldline Outdoor", "orders@fieldline.example", [40, 220]],
  ["Corvid Electronics", "orders@corvidelectronics.example", [25, 310]],
];

// The date `monthsAgo` months back on `day`, never in the future.
function chargeDate(now, monthsAgo, day) {
  const d = new Date(now);
  d.setHours(9, 30, 0, 0);
  d.setDate(1);
  d.setMonth(d.getMonth() - monthsAgo);
  d.setDate(Math.min(day, 28));
  if (d.getTime() > now) d.setMonth(d.getMonth() - 1);
  return d;
}

export function historyFixtures(now = Date.now()) {
  const out = [];
  let n = 0;
  const key = () => `h-${String(++n).padStart(3, "0")}`;
  for (const s of SUBSCRIPTIONS) {
    const first = s.endMonthsAgo || 0;
    for (let i = first; i < first + s.months; i++) {
      const at = chargeDate(now, i, s.day), price = s.price(i);
      const next = new Date(at); next.setMonth(next.getMonth() + 1);
      const last = i === first;
      out.push({
        key: key(), account: s.account, archived: at.getTime() < now - 10 * 24 * HOUR, unread: last && now - at.getTime() < 3 * 24 * HOUR,
        subject: `Your ${s.name} receipt`,
        snippet: `Amount charged ${money(price)} for ${s.plan} (billed monthly).`,
        messages: [{
          from: { name: `${s.name} Billing`, email: s.email }, to: "", cc: "", hoursAgo: (now - at.getTime()) / HOUR,
          text: `Hi Alex,\n\nThanks for your payment.\n\nPlan: ${s.plan} (billed monthly)\nAmount charged: ${money(price)}\nDate: ${fmt(at)}\n${s.endMonthsAgo && last ? "This was your final charge." : `Next billing date: ${fmt(next)}`}\n\nManage your plan in your account settings.\n${s.name} Billing`,
          attachments: [{ filename: `${s.name.toLowerCase().replace(/\s+/g, "-")}-receipt.pdf`, mimeType: "application/pdf", size: 48210 }],
        }],
        expect: { category: "subscription", needsAction: false, actionKind: "none", reason: "", due: "", important: false, facts: { amount: price.toFixed(2), currency: "USD", merchant: s.name }, edge: "" },
      });
    }
    if (s.endMonthsAgo) {
      const at = chargeDate(now, s.endMonthsAgo, s.day + 2);
      out.push({
        key: key(), account: s.account, archived: true, unread: false,
        subject: `Your ${s.name} membership is cancelled`,
        snippet: `Your cancellation is confirmed. No further charges.`,
        messages: [{ from: { name: s.name, email: s.email }, to: "", cc: "", hoursAgo: (now - at.getTime()) / HOUR,
          text: `Hi Alex,\n\nYour subscription cancellation is confirmed. Your ${s.plan} ends today and you will not be charged again.\n\n${s.name}`, attachments: [] }],
        expect: { category: "subscription", needsAction: false, actionKind: "none", reason: "", due: "", important: false, facts: { merchant: s.name, status: "cancelled" }, edge: "" },
      });
    }
    if (s.rise) {
      const at = chargeDate(now, s.rise.monthsAgo + 1, s.day + 6);
      out.push({
        key: key(), account: s.account, archived: true, unread: false,
        subject: `A change to your ${s.name} price`,
        snippet: `Your plan price changes from ${money(s.rise.from)} to ${money(s.rise.to)} per month.`,
        messages: [{ from: { name: s.name, email: s.email }, to: "", cc: "", hoursAgo: (now - at.getTime()) / HOUR,
          text: `Hi Alex,\n\nFrom your next billing date, the price of ${s.plan} goes from ${money(s.rise.from)} to ${money(s.rise.to)} per month. No action is needed to keep your plan.\n\n${s.name}`, attachments: [] }],
        expect: { category: "subscription", needsAction: false, actionKind: "none", reason: "", due: "", important: false, facts: { merchant: s.name, priceChange: `${money(s.rise.from)} → ${money(s.rise.to)}` }, edge: "" },
      });
    }
  }
  // A yearly plan charged ten months ago.
  {
    const at = chargeDate(now, 10, 9), next = new Date(at); next.setFullYear(next.getFullYear() + 1);
    out.push({
      key: key(), account: "personal", archived: true, unread: false,
      subject: "Your Cloudnest Photos receipt", snippet: "Amount charged $29.99 for Cloudnest Photos 200 GB (billed annually).",
      messages: [{ from: { name: "Cloudnest Billing", email: "billing@cloudnest.example" }, to: "", cc: "", hoursAgo: (now - at.getTime()) / HOUR,
        text: `Hi Alex,\n\nThanks for your payment.\n\nPlan: Cloudnest Photos 200 GB (billed annually)\nAmount charged: $29.99 per year\nNext billing date: ${fmt(next)}\n\nCloudnest Billing`, attachments: [] }],
      expect: { category: "subscription", needsAction: false, actionKind: "none", reason: "", due: "", important: false, facts: { amount: "29.99", currency: "USD", merchant: "Cloudnest" }, edge: "" },
    });
  }
  // Everyday shopping over the last six months.
  const rand = seeded(42);
  for (let m = 0; m < 6; m++)
    for (let j = 0; j < 4 + Math.floor(rand() * 3); j++) {
      const [name, email, [lo, hi]] = SHOPS[Math.floor(rand() * SHOPS.length)];
      const at = chargeDate(now, m, 1 + Math.floor(rand() * 27)), total = Math.round((lo + rand() * (hi - lo)) * 100) / 100;
      const order = `${name.split(" ")[0].slice(0, 2).toUpperCase()}-${Math.floor(10000 + rand() * 89999)}`;
      out.push({
        key: key(), account: rand() < 0.8 ? "personal" : "work", archived: at.getTime() < now - 7 * 24 * HOUR, unread: false,
        subject: `Receipt for your ${name} order ${order}`, snippet: `Order total ${money(total)}. Thanks for shopping with us.`,
        messages: [{ from: { name, email }, to: "", cc: "", hoursAgo: (now - at.getTime()) / HOUR,
          text: `Hi Alex,\n\nThank you for your order.\n\nOrder: ${order}\nOrder total: ${money(total)}\nPaid with card ending 4417 on ${fmt(at)}.\n\nKeep this email as your receipt.\n${name}`, attachments: [] }],
        expect: { category: "finance", needsAction: false, actionKind: "none", reason: "", due: "", important: false, facts: { amount: total.toFixed(2), currency: "USD", merchant: name }, edge: "" },
      });
    }
  return out;
}
