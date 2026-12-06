import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pipeline as pipelineWithCallback, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The backup file format and the code that writes and reads it (T-868, D-265, D-266). A backup is a gzip file of one line
 * per row, `<table><TAB><the row as one-line jsonb text>`. `to_jsonb(row)::text` never holds a raw tab or newline, so a
 * line is one row. The row text is never parsed in the API: it goes to and from Postgres as text.
 *
 * Each table also gets a manifest entry, `{ name, rows, checksum }`: its row count and the sum of `hashtext` over every
 * row's text. Both are read under the same snapshot as the file, so they describe it exactly, and a restore test compares
 * them with what it loads back.
 */

export type TableManifest = { name: string; rows: number; checksum: string };

type Db = Prisma.TransactionClient;

const BATCH = 1000;
const FLUSH_ROWS = 500;
/** Table names come from the catalog, never from a request; this keeps the interpolation below honest. */
const IDENT = /^[A-Za-z0-9_]+$/;

function quoted(name: string): string {
  if (!IDENT.test(name)) throw new Error('Unexpected table name.');
  return `"${name}"`;
}

/** Every table of the app: the public base tables, without Prisma's own migration list. */
export async function backupTables(db: Db): Promise<string[]> {
  const rows = await db.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'
    ORDER BY table_name`;
  return rows.map((r) => r.table_name);
}

/** Tables a per-agency backup never holds: the backups' own bookkeeping (T-1621, D-821). */
const NEVER_IN_AGENCY_BACKUP = new Set(['data_backups', 'restore_tests']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ForeignKey = { child: string; col: string; parent: string; pcol: string };

/**
 * The SQL `WHERE` of every table that reaches `agencyId` (T-1621, D-821), read from the catalog so a new table is covered
 * without a list to edit. `agencies` is the one row with that id; a table with an `agencyId` column is filtered by it; any
 * other table is filtered by `col IN (SELECT pcol FROM parent WHERE <parent's filter>)` over each of its single-column
 * foreign keys that reach an agency, all of which must agree: a row with two such keys is in the file only when every key it holds
 * (a null one is skipped, at least one is set) resolves to this agency, so a row that also points at another agency's record is
 * never copied. A table that reaches no agency (the platform's own) is left out. The id is checked as a UUID before it
 * is written into SQL.
 */
export async function agencyFilters(
  db: Db,
  agencyId: string,
  schema = 'public',
): Promise<Map<string, string>> {
  if (!UUID.test(agencyId)) throw new Error('Unexpected agency id.');
  const tables = (await backupTables(db)).filter(
    (t) => !NEVER_IN_AGENCY_BACKUP.has(t),
  );
  const inScope = new Set(tables);
  const withAgency = new Set(
    (
      await db.$queryRaw<{ table_name: string }[]>`
        SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'agencyId'`
    ).map((r) => r.table_name),
  );
  const fks = await db.$queryRaw<ForeignKey[]>`
    SELECT c.conrelid::regclass::text AS child, a.attname AS col, c.confrelid::regclass::text AS parent, pa.attname AS pcol
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'public'::regnamespace
    ORDER BY child, col`;
  const byChild = new Map<string, ForeignKey[]>();
  for (const fk of fks) {
    const list = byChild.get(fk.child) ?? [];
    list.push(fk);
    byChild.set(fk.child, list);
  }
  const memo = new Map<string, string | null>();
  const filterOf = (table: string, seen: Set<string>): string | null => {
    if (table === 'agencies') return `"id" = '${agencyId}'`;
    if (withAgency.has(table)) return `"agencyId" = '${agencyId}'`;
    if (memo.has(table)) return memo.get(table) ?? null;
    const parts: { col: string; clause: string }[] = [];
    for (const fk of byChild.get(table) ?? []) {
      if (fk.parent === table || seen.has(fk.parent) || !inScope.has(fk.parent))
        continue;
      const inner = filterOf(fk.parent, new Set([...seen, table]));
      if (inner === null) continue;
      parts.push({
        col: quoted(fk.col),
        clause: `IN (SELECT ${quoted(fk.pcol)} FROM ${quoted(schema)}.${quoted(fk.parent)} WHERE ${inner})`,
      });
    }
    let result: string | null = null;
    if (parts.length === 1) {
      result = `(${parts[0].col} ${parts[0].clause})`;
    } else if (parts.length > 1) {
      const agree = parts
        .map((p) => `(${p.col} IS NULL OR ${p.col} ${p.clause})`)
        .join(' AND ');
      const anySet = parts.map((p) => `${p.col} IS NOT NULL`).join(' OR ');
      result = `(${agree} AND (${anySet}))`;
    }
    if (seen.size === 0) memo.set(table, result);
    return result;
  };
  const out = new Map<string, string>();
  for (const table of tables) {
    const filter = filterOf(table, new Set());
    if (filter !== null) out.set(table, filter);
  }
  return out;
}

type Summary = { rows: bigint; checksum: string };

/** A table's row count and checksum, in schema `schema`. */
async function summarize(
  db: Db,
  schema: string,
  name: string,
  where = 'true',
): Promise<TableManifest> {
  const [row] = await db.$queryRawUnsafe<Summary[]>(
    `SELECT count(*) AS rows, coalesce(sum(hashtext(to_jsonb(t)::text)::bigint), 0)::text AS checksum FROM ${quoted(schema)}.${quoted(name)} t WHERE ${where}`,
  );
  return { name, rows: Number(row.rows), checksum: row.checksum };
}

/** The file's lines, table by table, read in `ctid` order in batches so memory stays flat; fills `manifest` as it goes. */
async function* dumpLines(
  db: Db,
  tables: string[],
  manifest: TableManifest[],
  filters?: Map<string, string>,
): AsyncGenerator<string> {
  for (const name of tables) {
    const where = filters ? (filters.get(name) ?? 'false') : 'true';
    manifest.push(await summarize(db, 'public', name, where));
    let last = '(0,0)';
    for (;;) {
      const batch = await db.$queryRawUnsafe<{ c: string; j: string }[]>(
        `SELECT ctid::text AS c, to_jsonb(t)::text AS j FROM ${quoted(name)} t WHERE (${where}) AND ctid > $1::tid ORDER BY ctid LIMIT ${BATCH}`,
        last,
      );
      if (batch.length === 0) break;
      for (const row of batch) yield `${name}\t${row.j}\n`;
      last = batch[batch.length - 1].c;
    }
  }
}

/** Writes every table to `path` (gzip) from one snapshot; returns the manifest. `db` must be a repeatable-read transaction. */
export async function writeBackup(
  db: Db,
  path: string,
  agencyId?: string,
): Promise<TableManifest[]> {
  const manifest: TableManifest[] = [];
  const filters = agencyId ? await agencyFilters(db, agencyId) : undefined;
  const tables = filters ? [...filters.keys()] : await backupTables(db);
  await pipeline(
    Readable.from(dumpLines(db, tables, manifest, filters)),
    createGzip(),
    createWriteStream(path, { mode: 0o600 }),
  );
  return manifest;
}

export async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path))
    hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Thrown at the end of a restore test so the scratch tables roll back; carries the result out of the transaction. */
export class RestoreTestDone extends Error {
  constructor(
    readonly rowsRestored: number,
    readonly problems: string[],
  ) {
    super('Restore test finished; the scratch tables are rolled back.');
  }
}

/**
 * Reads the file back into scratch tables (`CREATE TABLE ... (LIKE public.<table> INCLUDING DEFAULTS)` in a scratch schema
 * of this transaction), then compares each table's row count and checksum with the manifest. Always ends by throwing
 * `RestoreTestDone`, so nothing it creates survives and no live table is touched.
 */
export async function restoreInScratch(
  db: Db,
  path: string,
  manifest: TableManifest[],
  agencyId?: string,
): Promise<never> {
  const schema = `restore_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const problems: string[] = [];
  const live = new Set(await backupTables(db));
  await db.$executeRawUnsafe(`CREATE SCHEMA ${quoted(schema)}`);
  const restorable = new Set<string>();
  const known = new Set(manifest.map((m) => m.name));
  for (const { name } of manifest) {
    if (!live.has(name)) {
      problems.push(
        `${name}: the table no longer exists, so it cannot be tested.`,
      );
      continue;
    }
    await db.$executeRawUnsafe(
      `CREATE TABLE ${quoted(schema)}.${quoted(name)} (LIKE public.${quoted(name)} INCLUDING DEFAULTS)`,
    );
    restorable.add(name);
  }

  let table = '';
  let pending: string[] = [];
  const flush = async () => {
    if (pending.length === 0) return;
    const target = `${quoted(schema)}.${quoted(table)}`;
    await db.$executeRawUnsafe(
      `INSERT INTO ${target} SELECT * FROM jsonb_populate_recordset(NULL::${target}, $1::jsonb)`,
      `[${pending.join(',')}]`,
    );
    pending = [];
  };
  // pipeline destroys the gunzip stream with the file's read error (a missing or unreadable file), so the loop below
  // rejects with it; a bare `.pipe()` would leave that error unhandled and stop the process.
  const gunzip = pipelineWithCallback(
    createReadStream(path),
    createGunzip(),
    () => undefined,
  );
  const lines = createInterface({ input: gunzip, crlfDelay: Infinity });
  for await (const line of lines) {
    const tab = line.indexOf('\t');
    const name = line.slice(0, tab);
    if (tab < 1 || !known.has(name)) {
      problems.push('The file holds a line that is not a row of any table.');
      break;
    }
    if (!restorable.has(name)) continue;
    if (name !== table || pending.length >= FLUSH_ROWS) {
      await flush();
      table = name;
    }
    pending.push(line.slice(tab + 1));
  }
  await flush();

  let rowsRestored = 0;
  for (const want of manifest) {
    if (!restorable.has(want.name)) continue;
    const got = await summarize(db, schema, want.name);
    rowsRestored += got.rows;
    if (got.rows !== want.rows) {
      problems.push(
        `${want.name}: ${got.rows} rows came back, the backup holds ${want.rows}.`,
      );
    } else if (got.checksum !== want.checksum) {
      problems.push(`${want.name}: the rows came back with different values.`);
    }
  }
  if (agencyId) {
    // The same predicate that chose the rows, read against the scratch copies: a row that fails it is not this agency's.
    const filters = await agencyFilters(db, agencyId, schema);
    for (const { name } of manifest) {
      const filter = filters.get(name);
      if (!restorable.has(name) || filter === undefined) continue;
      const got = await summarize(
        db,
        schema,
        name,
        `NOT coalesce((${filter}), false)`,
      );
      if (got.rows > 0) {
        problems.push(
          `${name}: ${got.rows} rows belong to another agency, so this backup is not only yours.`,
        );
      }
    }
  }
  throw new RestoreTestDone(rowsRestored, problems);
}
