import { Database } from 'bun:sqlite';
import { createCipheriv } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The committed Wave 0 fixture of Hub's hosted Control D1 database. */
export const D1_FIXTURE = 'fixtures/migration/wave0/hosted-d1';
/** The committed Wave 0 fixture of Hub's CONTROL_DATA_DIR documents. */
export const CREDENTIAL_FIXTURE = 'fixtures/migration/wave0/credentials';

type FixtureDocument = {
  tables: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>;
};

function quote(name: string): string {
  return '"' + name.replaceAll('"', '""') + '"';
}

/**
 * Materializes the Wave 0 D1 fixture as a SQLite file the export tool reads.
 *
 * The rehearsal never touches the committed fixture: it reads it and writes a
 * throwaway copy under .scratch, exactly as the import tests do.
 */
export function buildD1(path: string, repoRoot: string): void {
  const db = new Database(path);
  try {
    db.exec(readFileSync(join(repoRoot, D1_FIXTURE, 'schema.sql'), 'utf8'));
    const document = JSON.parse(
      readFileSync(join(repoRoot, D1_FIXTURE, 'rows.json'), 'utf8'),
    ) as FixtureDocument;
    for (const [table, { columns, rows }] of Object.entries(document.tables)) {
      const statement = db.query(
        'INSERT INTO ' +
          quote(table) +
          ' (' +
          columns.map(quote).join(', ') +
          ') VALUES (' +
          columns.map(() => '?').join(', ') +
          ')',
      );
      for (const row of rows) statement.run(...(columns.map((column) => row[column]) as never[]));
    }
  } finally {
    db.close();
  }
}

/**
 * Encrypts one hosted D1 Credential field the way Hub's state service did.
 *
 * Only the rehearsal's patched copies use this: the committed fixture keeps
 * redacted placeholders, so a drill that needs a real ciphertext builds one.
 */
export function encryptHostedField(
  value: string,
  row: { provider: string; capability: string; field: string; accountId?: string },
  encodedKey: string,
): string {
  const key = Buffer.from(encodedKey, 'base64url');
  const nonce = Buffer.alloc(12, 1);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const context = [row.provider, row.capability, row.field];
  if (row.accountId && row.accountId !== 'default') context.push(row.accountId);
  cipher.setAAD(Buffer.from(JSON.stringify(context), 'utf8'));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString('base64url');
}

/**
 * Builds the CONTROL_DATA_DIR side of the fixture: the encrypted Credentials
 * document, the routing pin, the quota counter and an opaque SQLite file.
 *
 * The file content is the point: local storage is exported as opaque bytes, so
 * the binary file must survive the export/import round trip unparsed.
 */
export function buildLocalDir(path: string, repoRoot: string): void {
  mkdirSync(path, { recursive: true });
  copyFileSync(
    join(repoRoot, CREDENTIAL_FIXTURE, 'credentials.encrypted.json'),
    join(path, 'credentials.json'),
  );
  writeFileSync(join(path, 'routing-pin.json'), '{"pin":"cloudflare"}\n');
  writeFileSync(
    join(path, 'quota-counter.json'),
    '{"cloudflare":{"notifications":{"default":12}}}\n',
  );
  writeFileSync(join(path, 'access-keys.sqlite'), 'SQLite format 3\u0000');
}
