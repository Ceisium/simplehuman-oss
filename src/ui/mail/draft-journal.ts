import type { MailDraft } from "./types";
async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("simplehuman-draft-recovery", 1);
    r.onupgradeneeded = () =>
      r.result.createObjectStore("drafts", { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function transaction(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest,
) {
  const db = await database();
  try {
    return await new Promise<any>((resolve, reject) => {
      const t = db.transaction("drafts", mode),
        r = work(t.objectStore("drafts"));
      let result: unknown;
      r.onsuccess = () => {
        result = r.result;
      };
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}
export const journal = {
  save: (draft: MailDraft, owner?: string) =>
    transaction("readwrite", (s) =>
      s.put({
        id: JSON.stringify([draft.accountId, draft.id]),
        draft,
        ...(owner ? { owner } : {}),
        at: Date.now(),
      }),
    ),
  remove: (draft: MailDraft) =>
    transaction("readwrite", (s) =>
      s.delete(JSON.stringify([draft.accountId, draft.id])),
    ),
  removeAccount: async (accountId: string) => {
    const rows = await transaction("readonly", (s) => s.getAll());
    for (const row of rows)
      if (row.draft?.accountId === accountId)
        await transaction("readwrite", (s) => s.delete(row.id));
  },
  reconcile: async (owner: string, accounts: string[]) => {
    const rows = await transaction("readonly", (s) => s.getAll());
    for (const row of rows) {
      if (
        (row.owner === owner && !accounts.includes(row.draft?.accountId)) ||
        row.at < Date.now() - 7 * 86400000
      )
        await transaction("readwrite", (s) => s.delete(row.id));
      else if (!row.owner && accounts.includes(row.draft?.accountId))
        await transaction("readwrite", (s) => s.put({ ...row, owner }));
    }
  },
  list: async (accounts: string[]) => {
    const rows = await transaction("readonly", (s) => s.getAll());
    return rows.filter((r: { draft: MailDraft }) =>
      accounts.includes(r.draft.accountId),
    ) as { draft: MailDraft; at: number }[];
  },
};
