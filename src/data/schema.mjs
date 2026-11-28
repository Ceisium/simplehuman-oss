import legacy from './legacy-schema.json' with { type: 'json' };

// Preserve source IDs and field names so data migration can be checked exactly.
// This is a source schema snapshot, never a production data export.
export const tables = legacy;
export const quote = (name) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error('Invalid SQL identifier.');
  return `"${name}"`;
};

export function storageType(field) {
  const type = field.fieldType;
  if (['string', 'id'].includes(type.type)) return 'TEXT';
  if (type.type === 'boolean') return 'INTEGER';
  if (type.type === 'number') return 'REAL';
  if (type.type === 'union' && type.value.every((v) => v.type === 'literal')) {
    return type.value.every((v) => typeof v.value === 'string') ? 'TEXT' : 'REAL';
  }
  return 'JSON';
}

export function migrationSQL() {
  const sql = ['-- Simplehuman application data. Auth has a separate migration.',
    '-- No production records or credentials are included.', 'PRAGMA foreign_keys = ON;'];
  for (const [name, table] of Object.entries(tables)) {
    const columns = ['"_id" TEXT PRIMARY KEY NOT NULL', '"_creationTime" REAL NOT NULL'];
    for (const [key, field] of Object.entries(table.documentType.value)) {
      const type = storageType(field);
      let constraint = field.optional ? '' : ' NOT NULL';
      if (type === 'JSON') constraint += ` CHECK (${quote(key)} IS NULL OR json_valid(${quote(key)}))`;
      if (field.fieldType.type === 'boolean') constraint += ` CHECK (${quote(key)} IN (0, 1))`;
      columns.push(`${quote(key)} ${type === 'JSON' ? 'TEXT' : type}${constraint}`);
    }
    sql.push(`CREATE TABLE ${quote(name)} (\n  ${columns.join(',\n  ')}\n) STRICT;`);
    for (const index of table.indexes) {
      sql.push(`CREATE INDEX ${quote(`${name}_${index.indexDescriptor}`)} ON ${quote(name)} (${[...index.fields, '_creationTime'].map(quote).join(', ')});`);
    }
  }
  // These were logical uniqueness rules in Convex. Enforce them in SQLite too.
  for (const [table, fields] of [
    ['preferences', ['owner']], ['drafts', ['connectionId', 'externalId']],
    ['threads', ['connectionId', 'threadId']], ['mailListCache', ['connectionId', 'key']],
    ['mailActions', ['connectionId', 'operationId']], ['oauthStates', ['hash']],
    ['providerLimits', ['scope']], ['calendarLocks', ['connectionId']],
    ['teamMembers', ['teamId', 'user']], ['teamInvites', ['hash']],
    ['bookingLinks', ['hash']], ['bookingRequests', ['linkId', 'requestId']],
  ]) sql.push(`CREATE UNIQUE INDEX ${quote(`${table}_unique`)} ON ${quote(table)} (${fields.map(quote).join(', ')});`);
  sql.push('CREATE UNIQUE INDEX "connections_id_owner" ON "connections" ("_id", "owner");');
  return sql.join('\n\n') + '\n';
}

export function encodeRow(table, row) {
  const definition = tables[table];
  if (!definition) throw new Error('Unknown table.');
  const fields = definition.documentType.value;
  const encoded = {};
  for (const [key, value] of Object.entries(row)) {
    if (['_id', '_creationTime'].includes(key)) { encoded[key] = value; continue; }
    const field = fields[key];
    if (!field) throw new Error(`Unknown field: ${table}.${key}`);
    encoded[key] = value === undefined ? null : storageType(field) === 'JSON'
      ? JSON.stringify(value) : field.fieldType.type === 'boolean' ? Number(value) : value;
  }
  return encoded;
}

export function decodeRow(table, row) {
  if (!row) return null;
  const fields = tables[table]?.documentType.value;
  if (!fields) throw new Error('Unknown table.');
  return Object.fromEntries(Object.entries(row).filter(([key, value]) =>
    value !== null || !fields[key]?.optional).map(([key, value]) => [key,
      value === null || !fields[key] ? value : storageType(fields[key]) === 'JSON'
        ? JSON.parse(value) : fields[key].fieldType.type === 'boolean' ? Boolean(value) : value,
    ]));
}
