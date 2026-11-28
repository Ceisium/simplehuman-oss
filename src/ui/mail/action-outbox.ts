// Store only label intents, never message content or credentials. Server acceptance
// removes the local record. Pending local work expires after one day.
export type LabelIntent = {
  operationId: string;
  owner: string;
  accountId: string;
  createdAt: number;
  plans: { id: string; add: string[]; remove: string[] }[];
};
const prefix = "simplehuman-label-intent-v1:";
function all(): LabelIntent[] {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) =>
      localStorage.key(i),
    ).filter((k): k is string => !!k && k.startsWith(prefix));
    return keys.flatMap((key) => {
      try {
        const row = JSON.parse(localStorage.getItem(key) || "null");
        if (row?.createdAt > Date.now() - 86400000) return [row as LabelIntent];
      } catch {
        /* Remove a malformed record from this outbox only. */
      }
      localStorage.removeItem(key);
      return [];
    });
  } catch {
    return [];
  }
}
export function intents(owner: string, accountId: string) {
  return all()
    .filter((r) => r.owner === owner && r.accountId === accountId)
    .sort((a, b) => a.createdAt - b.createdAt);
}
export function remember(intent: LabelIntent) {
  const rows = all();
  if (rows.length >= 50)
    throw Error(
      "This device has too many pending mail actions. Reconnect before adding more.",
    );
  try {
    localStorage.setItem(prefix + intent.operationId, JSON.stringify(intent));
  } catch {
    throw Error(
      "This device could not save the mail action. Free browser storage, then try again.",
    );
  }
}
export function forget(operationId: string) {
  localStorage.removeItem(prefix + operationId);
}
export function discardAccount(accountId: string) {
  for (const row of all())
    if (row.accountId === accountId) forget(row.operationId);
}
export function reconcileIntents(owner: string, accounts: string[]) {
  for (const row of all())
    if (row.owner === owner && !accounts.includes(row.accountId))
      forget(row.operationId);
}
