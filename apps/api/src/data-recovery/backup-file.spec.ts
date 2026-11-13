import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Prisma } from '../generated/prisma/client.js';
import {
  RestoreTestDone,
  agencyFilters,
  backupTables,
  fileSha256,
  restoreInScratch,
  writeBackup,
} from './backup-file.js';

type Db = Prisma.TransactionClient;
const AGENCY = '00000000-0000-4000-8000-0000000000aa';

/** A tagged-template `$queryRaw` that answers the given results in call order. */
function rawDb(...answers: unknown[][]) {
  const raw = vi.fn();
  for (const a of answers) raw.mockResolvedValueOnce(a);
  return { $queryRaw: raw } as unknown as Db;
}

const tables = (...names: string[]) => names.map((table_name) => ({ table_name }));

describe('backupTables', () => {
  it('lists the public base tables by name', async () => {
    expect(await backupTables(rawDb(tables('a', 'b')))).toEqual(['a', 'b']);
  });
});

describe('agencyFilters', () => {
  it('refuses an agency id that is not a UUID before any SQL is built', async () => {
    await expect(agencyFilters(rawDb(), "x'; DROP TABLE users;--")).rejects.toThrow(
      'Unexpected agency id.',
    );
  });

  it('filters the agency row by id, a table with an agencyId column by it, and a child through its foreign key', async () => {
    const db = rawDb(
      tables('agencies', 'clients', 'client_notes', 'platform_only', 'data_backups'),
      tables('clients'),
      [
        { child: 'client_notes', col: 'clientId', parent: 'clients', pcol: 'id' },
        { child: 'platform_only', col: 'x', parent: 'nowhere', pcol: 'id' },
      ],
    );
    const out = await agencyFilters(db, AGENCY);
    expect(out.get('agencies')).toBe(`"id" = '${AGENCY}'`);
    expect(out.get('clients')).toBe(`"agencyId" = '${AGENCY}'`);
    expect(out.get('client_notes')).toBe(
      `("clientId" IN (SELECT "id" FROM "public"."clients" WHERE "agencyId" = '${AGENCY}'))`,
    );
  });

  it('leaves out a table that reaches no agency and the backups own bookkeeping tables', async () => {
    const out = await agencyFilters(
      rawDb(tables('orphans', 'data_backups', 'restore_tests'), [], []),
      AGENCY,
    );
    expect([...out.keys()]).toEqual([]);
  });

  it('requires every foreign key a row holds to resolve to this agency, and at least one to be set', async () => {
    const db = rawDb(
      tables('clients', 'vendors', 'links'),
      tables('clients', 'vendors'),
      [
        { child: 'links', col: 'clientId', parent: 'clients', pcol: 'id' },
        { child: 'links', col: 'vendorId', parent: 'vendors', pcol: 'id' },
      ],
    );
    const filter = (await agencyFilters(db, AGENCY)).get('links');
    expect(filter).toContain('("clientId" IS NULL OR "clientId" IN (SELECT "id" FROM "public"."clients"');
    expect(filter).toContain('("vendorId" IS NULL OR "vendorId" IN (SELECT "id" FROM "public"."vendors"');
    expect(filter).toContain('AND ("clientId" IS NOT NULL OR "vendorId" IS NOT NULL)');
  });

  it('skips a self-reference and a cycle instead of looping, and follows a grandchild through its parent', async () => {
    const db = rawDb(
      tables('clients', 'a', 'b', 'c'),
      tables('clients'),
      [
        { child: 'a', col: 'parentId', parent: 'a', pcol: 'id' },
        { child: 'a', col: 'bId', parent: 'b', pcol: 'id' },
        { child: 'b', col: 'aId', parent: 'a', pcol: 'id' },
        { child: 'b', col: 'clientId', parent: 'clients', pcol: 'id' },
        { child: 'c', col: 'bId', parent: 'b', pcol: 'id' },
      ],
    );
    const out = await agencyFilters(db, AGENCY, 'scratch');
    expect(out.get('b')).toContain('"scratch"."clients"');
    expect(out.get('a')).toContain('"scratch"."b"');
    expect(out.get('c')).toContain('"scratch"."b"');
  });

  it('refuses a column name that is not a plain identifier before it reaches SQL', async () => {
    const db = rawDb(tables('clients', 'links'), tables('clients'), [
      { child: 'links', col: 'bad"col', parent: 'clients', pcol: 'id' },
    ]);
    await expect(agencyFilters(db, AGENCY)).rejects.toThrow('Unexpected table name.');
  });
});

describe('writeBackup and fileSha256', () => {
  it('writes one gzip line per row, tab separated, and a manifest with row count and checksum', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bk-'));
    try {
      const raw = vi.fn().mockResolvedValueOnce(tables('t1'));
      const unsafe = vi
        .fn()
        .mockResolvedValueOnce([{ rows: BigInt(2), checksum: '77' }])
        .mockResolvedValueOnce([
          { c: '(0,1)', j: '{"id":1}' },
          { c: '(0,2)', j: '{"id":2}' },
        ])
        .mockResolvedValueOnce([]);
      const db = { $queryRaw: raw, $queryRawUnsafe: unsafe } as unknown as Db;
      const path = join(dir, 'f.gz');
      const manifest = await writeBackup(db, path);
      expect(manifest).toEqual([{ name: 't1', rows: 2, checksum: '77' }]);
      expect(gunzipSync(await readFile(path)).toString()).toBe(
        't1\t{"id":1}\nt1\t{"id":2}\n',
      );
      // the second batch starts after the last ctid of the first
      expect(unsafe.mock.calls[2][1]).toBe('(0,2)');
      expect(await fileSha256(path)).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('for an agency backup reads only the tables that reach the agency, each with its own filter', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bk-'));
    try {
      const raw = vi
        .fn()
        .mockResolvedValueOnce(tables('clients', 'orphans'))
        .mockResolvedValueOnce(tables('clients'))
        .mockResolvedValueOnce([]);
      const unsafe = vi
        .fn()
        .mockResolvedValueOnce([{ rows: BigInt(0), checksum: '0' }])
        .mockResolvedValueOnce([]);
      const db = { $queryRaw: raw, $queryRawUnsafe: unsafe } as unknown as Db;
      const manifest = await writeBackup(db, join(dir, 'a.gz'), AGENCY);
      expect(manifest.map((m) => m.name)).toEqual(['clients']);
      expect(String(unsafe.mock.calls[0][0])).toContain(`"agencyId" = '${AGENCY}'`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('restoreInScratch', () => {
  async function gzFile(lines: string[]) {
    const dir = await mkdtemp(join(tmpdir(), 'bk-'));
    const path = join(dir, 'f.gz');
    await writeFile(path, gzipSync(lines.join('\n') + '\n'));
    return { dir, path };
  }

  function scratchDb(opts: { live: string[]; summaries: Record<string, { rows: number; checksum: string }> }) {
    const raw = vi.fn().mockResolvedValue(tables(...opts.live));
    const exec = vi.fn().mockResolvedValue(0);
    const unsafe = vi.fn(async (sql: string) => {
      const name = /\."([a-z_]+)" t WHERE/.exec(sql)?.[1] ?? '';
      const s = opts.summaries[name] ?? { rows: 0, checksum: '0' };
      return [{ rows: BigInt(s.rows), checksum: s.checksum }];
    });
    const db = {
      $queryRaw: raw,
      $executeRawUnsafe: exec,
      $queryRawUnsafe: unsafe,
    } as unknown as Db;
    return { db, exec, unsafe };
  }

  const run = async (p: Promise<never>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof RestoreTestDone) return e;
      throw e;
    }
    throw new Error('expected RestoreTestDone');
  };

  it('loads the rows into a scratch schema and passes when counts and checksums equal the manifest', async () => {
    const { dir, path } = await gzFile(['a\t{"id":1}', 'a\t{"id":2}', 'b\t{"id":9}']);
    try {
      const { db, exec } = scratchDb({
        live: ['a', 'b'],
        summaries: { a: { rows: 2, checksum: '1' }, b: { rows: 1, checksum: '2' } },
      });
      const done = await run(
        restoreInScratch(db, path, [
          { name: 'a', rows: 2, checksum: '1' },
          { name: 'b', rows: 1, checksum: '2' },
        ]),
      );
      expect(done.problems).toEqual([]);
      expect(done.rowsRestored).toBe(3);
      const sql = exec.mock.calls.map((c) => String(c[0]));
      expect(sql[0]).toMatch(/^CREATE SCHEMA "restore_test_[0-9a-f]{12}"$/);
      expect(sql.some((s) => s.includes('jsonb_populate_recordset'))).toBe(true);
      const inserted = exec.mock.calls.find((c) => String(c[0]).startsWith('INSERT'));
      expect(inserted?.[1]).toBe('[{"id":1},{"id":2}]');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports a table that is gone, a wrong row count and different values', async () => {
    const { dir, path } = await gzFile(['a\t{"id":1}', 'b\t{"id":2}']);
    try {
      const { db } = scratchDb({
        live: ['a', 'b'],
        summaries: { a: { rows: 1, checksum: '1' }, b: { rows: 1, checksum: 'zzz' } },
      });
      const done = await run(
        restoreInScratch(db, path, [
          { name: 'a', rows: 5, checksum: '1' },
          { name: 'b', rows: 1, checksum: '2' },
          { name: 'gone', rows: 1, checksum: '3' },
        ]),
      );
      expect(done.problems).toEqual([
        'gone: the table no longer exists, so it cannot be tested.',
        'a: 1 rows came back, the backup holds 5.',
        'b: the rows came back with different values.',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('flags a line that is not a row of any known table and stops reading', async () => {
    const { dir, path } = await gzFile(['garbage-without-tab', 'a\t{"id":1}']);
    try {
      const { db } = scratchDb({ live: ['a'], summaries: { a: { rows: 0, checksum: '0' } } });
      const done = await run(restoreInScratch(db, path, [{ name: 'a', rows: 0, checksum: '0' }]));
      expect(done.problems).toContain('The file holds a line that is not a row of any table.');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('skips the lines of a table that no longer exists and flushes in batches of 500 rows', async () => {
    const many = Array.from({ length: 501 }, (_v, i) => `a\t{"id":${i}}`);
    const { dir, path } = await gzFile([...many, 'gone\t{"id":1}']);
    try {
      const { db, exec } = scratchDb({ live: ['a'], summaries: { a: { rows: 501, checksum: '1' } } });
      await run(
        restoreInScratch(db, path, [
          { name: 'a', rows: 501, checksum: '1' },
          { name: 'gone', rows: 1, checksum: '2' },
        ]),
      );
      const inserts = exec.mock.calls.filter((c) => String(c[0]).startsWith('INSERT'));
      expect(inserts).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('for an agency backup reports rows that belong to another agency', async () => {
    const { dir, path } = await gzFile(['clients\t{"id":1}']);
    try {
      const raw = vi
        .fn()
        .mockResolvedValueOnce(tables('clients')) // live tables
        .mockResolvedValueOnce(tables('clients')) // agencyFilters: tables
        .mockResolvedValueOnce(tables('clients')) // agency columns
        .mockResolvedValueOnce([]); // fks
      const exec = vi.fn().mockResolvedValue(0);
      const unsafe = vi.fn(async (sql: string) =>
        sql.includes('NOT coalesce')
          ? [{ rows: BigInt(1), checksum: '0' }]
          : [{ rows: BigInt(1), checksum: '1' }],
      );
      const db = { $queryRaw: raw, $executeRawUnsafe: exec, $queryRawUnsafe: unsafe } as unknown as Db;
      const done = await run(
        restoreInScratch(db, path, [{ name: 'clients', rows: 1, checksum: '1' }], AGENCY),
      );
      expect(done.problems).toEqual([
        'clients: 1 rows belong to another agency, so this backup is not only yours.',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
