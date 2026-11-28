import { matchesQuery } from "./mail.js";
import { DEMO_ACCOUNTS, DEMO_VERSION, fixtureThreads } from "./demo-fixtures.js";
const rows = [
  [
    "Maya Patel",
    "maya@studio.example",
    "Q4 planning — a few decisions",
    "I highlighted the three decisions we still need.",
    "Hi Alex,\n\nI pulled together the notes from yesterday. Before our next sync, could you take a look at the three decisions below?\n\n1. Launch timing — keep the current date or move it one week.\n2. Research scope — add five more interviews.\n3. Ownership — I can own the first pass.\n\nMy recommendation is to keep the date and run the interviews in parallel. What do you think?\n\nThanks,\nMaya",
    0,
    true,
    true,
  ],
  [
    "Rohan Shah",
    "rohan@studio.example",
    "Search quality review",
    "The new filter behavior looks good.",
    "Hey Alex,\n\nThe new filter behavior looks good. I ran through the search results this morning and left a few notes in the document.\n\nCan you review before we share it with the team?\n\nRohan",
    1,
    true,
    true,
  ],
  [
    "The Simplehuman Team",
    "hello@simplehuman.example",
    "A little more focus. A lot more done.",
    "Welcome to your new email workspace.",
    "Hi Alex,\n\nWelcome to Simplehuman. This is a demo workspace, so you can try every email action without sending real mail.\n\nConnect Gmail from the account menu when you are ready. Each account has its own inbox, drafts, labels, and reminders.\n\nA few shortcuts to get you started:\nC — compose\nJ / K — move through conversations\nE — mark done\nH — remind me\nCtrl / Cmd + K — commands\n\nMake room for the work that matters.\nThe Simplehuman Team",
    2,
    true,
    true,
  ],
  [
    "Nora Kim",
    "nora@studio.example",
    "A few ideas for the next chapter",
    "Sharing the first round of sketches.",
    "Hi Alex,\n\nSharing the first round of sketches for the next chapter. I kept the layout simple and gave the typography a little more room.\n\nWould love your thoughts when you have a moment.\n\nNora",
    3,
    false,
    true,
  ],
  [
    "Linear",
    "updates@linear.example",
    "Your team’s week in review",
    "A clear view of everything that moved forward.",
    "This week your team completed 12 issues and started 3 projects.\n\nEverything is ready for your Monday review.",
    5,
    false,
    false,
  ],
  [
    "Anika Menon",
    "anika@studio.example",
    "Coffee next week?",
    "Thursday afternoon works for me.",
    "Hey Alex,\n\nWould be lovely to catch up next week. Thursday afternoon works for me — how about you?\n\nAnika",
    21,
    true,
    true,
  ],
  [
    "Figma",
    "news@figma.example",
    "Small details, big difference",
    "Fresh ideas from the design community.",
    "This month: better prototypes, thoughtful systems, and the small details that make a design feel right.",
    25,
    false,
    false,
  ],
  [
    "Record Club",
    "hello@recordclub.example",
    "Something good for your headphones",
    "Your next favorite album is waiting.",
    "Your weekly selection is here. Take a break and listen to something new.",
    27,
    false,
    false,
  ],
  [
    "Sam Lee",
    "sam@studio.example",
    "Re: Friday’s design review",
    "Thanks — the team loved the direction.",
    "Thanks Alex,\n\nThe team loved the direction. Let’s move forward with the first option and keep the details we discussed.\n\nSam",
    47,
    false,
    true,
  ],
  [
    "The Pragmatic Engineer",
    "newsletter@engineer.example",
    "The hidden cost of context switching",
    "What focused teams do differently.",
    "A quiet inbox is a little more space to think. This week we look at how teams protect their time.",
    50,
    false,
    false,
  ],
  [
    "Vercel",
    "notifications@vercel.example",
    "Your deployment is ready",
    "All checks passed. Ready for a closer look.",
    "Your latest deployment has passed its checks and is ready for review.",
    73,
    false,
    false,
  ],
  [
    "Nora Kim",
    "nora@studio.example",
    "The final assets are here",
    "Everything you need for Monday.",
    "Hey Alex,\n\nEverything you need for Monday is in the attached file. Let me know if anything is missing.\n\nNora",
    96,
    false,
    true,
  ],
  [
    "Notion",
    "updates@notion.example",
    "A calmer way to plan your week",
    "Your workspace digest.",
    "Here is what changed in your workspace this week.",
    125,
    false,
    false,
  ],
  [
    "Rohan Shah",
    "rohan@studio.example",
    "One last thing before we ship",
    "The checklist is all green.",
    "The checklist is all green. Thanks for the thoughtful review — it made a big difference.",
    145,
    false,
    true,
  ],
  [
    "Maya Patel",
    "maya@studio.example",
    "Research notes from last week",
    "Five conversations, a few clear themes.",
    "We spoke with five people last week. The same three themes came up in every conversation: speed, clarity, and trust.\n\nI will share the full notes tomorrow.",
    170,
    false,
    true,
  ],
];
export function createDatabase(now = Date.now()) {
  const accounts = DEMO_ACCOUNTS.map(({ key, ...a }) => ({ ...a }));
  const mail = {};
  for (const a of DEMO_ACCOUNTS) {
    const threads = fixtureThreads(a.key, a.email, a.id, now);
    if (a.key === "work") {
      // The original studio threads stay in the work inbox.
      rows.forEach((r, i) => {
        if (i === 2) return;
        const date = now - r[5] * 3600000;
        const labels = ["INBOX", ...(r[6] ? ["UNREAD"] : []), ...(r[7] ? ["IMPORTANT"] : []), ...(i === 1 ? ["STARRED", "Projects"] : [])];
        const attachments = i === 11 ? [{ filename: "launch-notes.txt", mimeType: "text/plain", size: 32, data: btoa("Launch checklist\nAll checks green.") }] : [];
        threads.push({
          id: `${a.id}-${i + 1}`, subject: r[2], snippet: r[3], date, labels,
          messages: [{ id: `m-${a.id}-${i}`, from: { name: r[0], email: r[1] }, to: a.email, cc: "", replyTo: "", subject: r[2], date,
            text: r[4], html: "", messageId: `<demo-${a.id}-${i}@example.com>`, references: "", attachments, labels: [...labels] }],
        });
      });
      // The welcome note stays first in the work inbox.
      const r = rows[2], date = now - 0.5 * 3600000, labels = ["INBOX", "UNREAD", "IMPORTANT"];
      threads.unshift({
        id: `${a.id}-welcome`, subject: r[2], snippet: r[3], date, labels,
        messages: [{ id: `m-${a.id}-welcome`, from: { name: r[0], email: r[1] }, to: a.email, cc: "", replyTo: "",
          subject: r[2], date, text: r[4], html: "", messageId: "<demo-welcome@example.com>", references: "",
          attachments: [], labels: [...labels] }],
      });
    }
    mail[a.id] = {
      labels: [
        { id: "Projects", name: "Projects", type: "user" },
        { id: "Finance", name: "Finance", type: "user" },
        { id: "News", name: "News", type: "user" },
        { id: "Family", name: "Family", type: "user" },
        { id: "Travel", name: "Travel", type: "user" },
        { id: "Receipts", name: "Receipts", type: "user" },
      ],
      threads,
    };
  }
  return {
    version: 2,
    demoVersion: DEMO_VERSION,
    classifiers: [],
    accounts,
    activeAccountId: accounts[0].id,
    mail,
    drafts: [],
    jobs: [],
    recent: {},
    settings: {
      clientId: "",
      authMode: "session",
      brokerUrl: "http://127.0.0.1:8787",
      theme: "light",
      recent: true,
      signature: "",
      autoAdvance: true,
      undoSeconds: 8,
      ai: { enabled: false },
      views: { enabled: [] },
    },
    snippets: [
      {
        id: "thanks",
        name: "Thanks",
        body: "Thanks — this is helpful. I’ll review and get back to you shortly.",
      },
      {
        id: "meeting",
        name: "Let’s find a time",
        body: "Happy to connect. What does your schedule look like next week?",
      },
    ],
    splits: [
      { id: "Important", name: "Important", query: "in:inbox is:important" },
      {
        id: "Calendar",
        name: "Calendar",
        query: "in:inbox has:attachment filename:ics",
      },
      { id: "Other", name: "Other", query: "in:inbox -is:important" },
    ],
  };
}
export function demoList(db, accountId, query, pageToken, pageSize = 40) {
  let threads = db.mail[accountId].threads.filter((t) =>
    matchesQuery(t, query),
  );
  if (!/in:(anywhere|trash|spam)/.test(query))
    threads = threads.filter(
      (t) => !t.labels.includes("TRASH") && !t.labels.includes("SPAM"),
    );
  threads.sort((a, b) => b.date - a.date);
  const offset = Number(pageToken) || 0;
  const size = Math.max(5, Math.min(40, Number(pageSize) || 40));
  return {
    threads: threads.slice(offset, offset + size),
    nextPageToken: offset + size < threads.length ? String(offset + size) : "",
    estimate: threads.length,
  };
}
