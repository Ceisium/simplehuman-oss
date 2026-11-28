import { quote, encodeRow, decodeRow } from './schema.mjs';

export class DataError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// All user-facing operations require an already verified session owner.
// Callers cannot choose an owner in RPC args.
export class MailStore {
  constructor(db, owner, now = () => Date.now()) {
    if (typeof owner !== 'string' || !owner.trim()) throw new DataError('Sign in to continue.', 401);
    this.db = db;
    this.owner = owner;
    this.now = now;
  }

  async connection(id) {
    const row = await this.db.prepare('SELECT * FROM connections WHERE _id = ? AND owner = ? AND status != ?')
      .bind(id, this.owner, 'disconnected').first();
    if (!row) throw new DataError('This Gmail account is not available.', 404);
    return decodeRow('connections', row);
  }

  async connections() {
    const { results } = await this.db.prepare('SELECT * FROM connections WHERE owner = ? AND status != ? ORDER BY _creationTime, _id LIMIT 10')
      .bind(this.owner, 'disconnected').all();
    return results.map((r) => decodeRow('connections', r));
  }

  async drafts(connectionId) {
    await this.connection(connectionId);
    const { results } = await this.db.prepare('SELECT value FROM drafts WHERE connectionId = ? AND owner = ? ORDER BY _creationTime LIMIT 100')
      .bind(connectionId, this.owner).all();
    return results.map((r) => JSON.parse(r.value));
  }

  async attachment(connectionId, id) {
    await this.connection(connectionId);
    const row = await this.db.prepare('SELECT * FROM attachments WHERE _id = ? AND connectionId = ? AND owner = ? AND ready = 1')
      .bind(id, connectionId, this.owner).first();
    if (!row) throw new DataError('This attachment is not available.', 404);
    return decodeRow('attachments', row);
  }

  async saveDraft(draft) {
    validateDraft(draft, this.now());
    await this.connection(draft.accountId);
    for (const file of draft.attachments) {
      if (file.storageId) {
        const saved = await this.attachment(draft.accountId, file.storageId);
        if (saved.size !== file.size || saved.filename !== file.filename || saved.mimeType !== file.mimeType)
          throw new DataError('This attachment does not match its saved file.');
      }
    }
    const revision = draft.version ?? 0;
    if (!Number.isSafeInteger(revision) || revision < 0) throw new DataError('Invalid draft version.');
    const value = { ...draft, updated: this.now(), version: revision + 1 };
    // One statement is the compare-and-swap boundary. Two requests with the same
    // revision cannot both overwrite the saved draft. The EXISTS guard also
    // rejects a disconnect that happens after the checks above.
    const result = await this.db.prepare(`INSERT INTO drafts
      (_id, _creationTime, owner, connectionId, externalId, value, revision, updatedAt)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM connections WHERE _id = ? AND owner = ? AND status != 'disconnected')
      AND (? = 0 OR EXISTS (SELECT 1 FROM drafts WHERE connectionId = ? AND externalId = ? AND owner = ? AND revision = ?))
      ON CONFLICT(connectionId, externalId) DO UPDATE SET
        value = excluded.value, revision = excluded.revision, updatedAt = excluded.updatedAt
      WHERE drafts.owner = excluded.owner AND drafts.revision = ?`)
      .bind(crypto.randomUUID(), this.now(), this.owner, draft.accountId, draft.id,
        JSON.stringify(value), value.version, value.updated, draft.accountId, this.owner,
        revision, draft.accountId, draft.id, this.owner, revision, revision).run();
    if (!result.meta.changes) {
      await this.connection(draft.accountId);
      const saved = await this.db.prepare('SELECT value FROM drafts WHERE connectionId = ? AND externalId = ? AND owner = ?')
        .bind(draft.accountId, draft.id, this.owner).first();
      if (saved && sameContent(JSON.parse(saved.value), draft)) return JSON.parse(saved.value);
      throw new DataError('This draft changed in another window. Keep this text and reopen the saved draft.', 409);
    }
    return value;
  }
}

const content = (draft) => [draft.id, draft.accountId, draft.to, draft.cc, draft.bcc,
  draft.subject, draft.body, draft.html, draft.remindAt, draft.remindCondition,
  draft.threadId, draft.inReplyTo, draft.references, draft.gmailDraftId,
  draft.sourceMessageId, Boolean(draft.forward), draft.attachments.map((f) =>
    [f.filename, f.mimeType, f.size, f.storageId, f.id])];
const sameContent = (a, b) => JSON.stringify(content(a)) === JSON.stringify(content(b));

export function validateDraft(draft, now) {
  if (!draft || typeof draft !== 'object') throw new DataError('Invalid draft.');
  for (const key of ['id', 'accountId', 'to', 'cc', 'bcc', 'subject', 'body'])
    if (typeof draft[key] !== 'string') throw new DataError('Invalid draft.');
  if (draft.html !== undefined && typeof draft.html !== 'string') throw new DataError('Invalid draft.');
  if (!Array.isArray(draft.attachments) || draft.attachments.length > 30 ||
    draft.id.length > 150 || draft.body.length > 300000 || (draft.html?.length ?? 0) > 400000 ||
    draft.subject.length > 1000 || draft.to.length + draft.cc.length + draft.bcc.length > 20000)
    throw new DataError('This draft is too large.');
  if (draft.remindAt !== undefined && (!Number.isFinite(draft.remindAt) || draft.remindAt > now + 365 * 86400000))
    throw new DataError('Choose a reminder within the next year.');
  if (draft.remindCondition !== undefined && !['no_reply', 'always'].includes(draft.remindCondition))
    throw new DataError('Invalid reminder condition.');
  let total = 0;
  for (const file of draft.attachments) {
    const stored = typeof file?.storageId === 'string' && file.storageId.length > 0;
    const gmail = typeof file?.id === 'string' && file.id.length > 0 &&
      typeof draft.sourceMessageId === 'string' && draft.sourceMessageId.length > 0;
    if (!file || typeof file.filename !== 'string' || typeof file.mimeType !== 'string' ||
      !Number.isSafeInteger(file.size) || file.size < 0 || file.data !== undefined ||
      (!stored && !gmail))
      throw new DataError('Attachments must use private storage.');
    total += file.size;
  }
  if (total > 18 * 1024 * 1024) throw new DataError('Attachments must total less than 18 MB.');
}

// Import helper for offline migration and synthetic tests. Not an API endpoint.
export function insertStatement(db, table, document) {
  const row = encodeRow(table, document), keys = Object.keys(row);
  return db.prepare(`INSERT INTO ${quote(table)} (${keys.map(quote).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
    .bind(...keys.map((key) => row[key]));
}
