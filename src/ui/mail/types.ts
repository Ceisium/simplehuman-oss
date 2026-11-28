export type MailFile = {
  filename: string;
  mimeType: string;
  size: number;
  id?: string;
  data?: string;
  storageId?: string;
  contentId?: string;
  inline?: boolean;
};
export type MailMessage = {
  id: string;
  from: { name: string; email: string };
  to: string;
  cc: string;
  bcc?: string;
  replyTo?: string;
  subject: string;
  date: number;
  messageId: string;
  references: string;
  unsubscribe?: string;
  text: string;
  visibleText?: string;
  html: string;
  attachments: MailFile[];
  labels: string[];
};
export type MailThread = {
  id: string;
  /** The connected account this conversation belongs to. */
  accountId?: string;
  subject: string;
  snippet: string;
  date: number;
  labels: string[];
  messages: MailMessage[];
};
export type MailDraft = {
  id: string;
  accountId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  html?: string;
  remindAt?: number;
  remindCondition?: "no_reply" | "always";
  attachments: MailFile[];
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  forward?: boolean;
  sourceMessageId?: string;
  gmailDraftId?: string;
  version?: number;
  updated?: number;
};
export type MailAccount = {
  id: string;
  name: string;
  email: string;
  demo: boolean;
  status?: string;
  calendarConnected?: boolean;
};
export type MailLabel = { id: string; name: string; type: string };
export type Insight = {
  source: "rules" | "ai";
  category: string;
  needsAction: boolean;
  actionKind: string | null;
  reason: string;
  due: number | null;
  urgency: "overdue" | "today" | "soon" | "later" | null;
  important: boolean;
  facts: Record<string, any>;
  labels: string[];
};
export type Classifier = {
  id: string;
  name: string;
  color: string;
  description: string;
  rule: { from: string; words: string };
  accounts: string[];
  enabled: boolean;
  actions?: { gmailLabel: boolean; skipInbox: boolean; markRead: boolean; star: boolean };
};
export type MailJob = {
  id: string;
  accountId: string;
  type: string;
  status: string;
  when: number;
  subject: string;
  condition?: "no_reply" | "always";
  reminderRetry?: boolean;
  to?: string;
  error?: string;
};
export type WorkspaceState = {
  cleanupPending?: number;
  ownerId?: string;
  primaryDisconnected?: boolean;
  accounts: MailAccount[];
  activeAccountId: string;
  settings: {
    theme: string;
    recent: boolean;
    signature: string;
    autoAdvance: boolean;
    undoSeconds: number;
    ai?: { enabled: boolean };
    views?: { enabled: string[] };
  };
  classifiers?: Classifier[];
  actionOverrides?: { threads: Record<string, boolean>; senders: Record<string, boolean> };
  splits: { id: string; name: string; query: string }[];
  snippets: { id: string; name: string; body: string }[];
  jobs: MailJob[];
  drafts: MailDraft[];
  recent: Record<string, { id: string; subject: string; sender: string }[]>;
  platform: { mode: string; aiEnabled: boolean; fixture?: boolean };
};
export type MailRpc = (
  method: string,
  args?: Record<string, unknown>,
) => Promise<any>;
export type MailBootstrap = { state: WorkspaceState; actions: any[] };
