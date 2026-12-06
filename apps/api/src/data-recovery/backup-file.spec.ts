import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Prisma } from '../generated/prisma/client.js';
import {
  agencyFilters,
  backupTables,
  fileSha256,
  restoreInScratch,
  RestoreTestDone,
  writeBackup,
  type TableManifest,
} from './backup-file.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';

type Fk = { child: string; col: string; parent: string; pcol: string };
type Summary = { rows: number; checksum: string };

type FakeOptions = {
  tables?: string[];
  agencyCols?: string[];
  fks?: Fk[];
  /** rows the dump reads per table, as the one-line jsonb text */
  data?: Record<string, string[]>;
  /** the count and checksum a summarize query returns */
  summary?: (schema: string, table: string, where: string) => Summary;
};

/** A stand-in for the transaction client that answers by the SQL text and records what was run. */
function fakeDb(opts: FakeOptions = {}) {
  const calls = {
    dumpWhere: [] as string[],
    dumpLast: [] as string[],
    summaries: [] as { schema: string; table: string; where: string }[],
    executed: [] as { sql: string; args: unknown[] }[],
  };
  const $queryRaw = vi.fn((strings: TemplateStringsArray) => {
    const sql = strings.join('?');
    if (sql.includes('information_schema.tables'))
      return Promise.resolve(
        (opts.tables ?? []).map((table_name) => ({ table_name })),
      );
    if (sql.includes('information_schema.columns'))
      return Promise.resolve(
        (opts.agencyCols ?? []).map((table_name) => ({ table_name })),
      );
    if (sql.includes('pg_constraint')) return Promise.resolve(opts.fks ?? []);
    throw new Error(`Unexpected query: ${sql}`);
  });
  const $queryRawUnsafe = vi.fn((sql: string, ...args: unknown[]) => {
    const count =
      /^SELECT count\(\*\) AS rows.* FROM "([^"]+)"\."([^"]+)" t WHERE (.*)$/s.exec(
        sql,
      );
    if (count) {
      const [, schema, table, where] = count as unknown as [
        string,
        string,
        string,
        string,
      ];
      calls.summaries.push({ schema, table, where });
      const s = opts.summary?.(schema, table, where) ?? {
        rows: opts.data?.[table]?.length ?? 0,
        checksum: '0',
      };
      return Promise.resolve([{ rows: BigInt(s.rows), checksum: s.checksum }]);
    }
    const dump =
      /^SELECT ctid::text AS c, to_jsonb\(t\)::text AS j FROM "([^"]+)" t WHERE \((.*)\) AND ctid > \$1::tid ORDER BY ctid LIMIT 1000$/s.exec(
        sql,
      );
    if (dump) {
      const [, table, where] = dump as unknown as [string, string, string];
      calls.dumpWhere.push(where);
      const last = String(args[0]);
      calls.dumpLast.push(last);
      const from = Number(/^\(0,(\d+)\)$/.exec(last)?.[1] ?? 0);
      const rows = opts.data?.[table] ?? [];
      const batch = rows
        .map((j, i) => ({ c: `(0,${i + 1})`, j }))
        .filter((r) => Number(/(\d+)\)$/.exec(r.c)?.[1]) > from)
        .slice(0, 1000);
      return Promise.resolve(batch);
    }
    throw new Error(`Unexpected unsafe query: ${sql}`);
  });
  const $executeRawUnsafe = vi.fn((sql: string, ...args: unknown[]) => {
    calls.executed.push({ sql, args });
    return Promise.resolve(0);
  });
  const db = {
    $queryRaw,
    $queryRawUnsafe,
    $executeRawUnsafe,
  } as unknown as Prisma.TransactionClient;
  return { db, calls, $queryRaw, $queryRawUnsafe, $executeRawUnsafe };
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'backup-file-spec-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('backupTables', () => {
  it('lists the public base tables in the order the query gives, without the migration table', async () => {
    const { db, $queryRaw } = fakeDb({ tables: ['clients', 'users'] });
    await expect(backupTables(db)).resolves.toEqual(['clients', 'users']);
    const [[strings]] = $queryRaw.mock.calls as unknown as [
      [TemplateStringsArray],
    ];
    const sql = strings.join('?');
    expect(sql).toContain("table_schema = 'public'");
    expect(sql).toContain("table_type = 'BASE TABLE'");
    expect(sql).toContain("table_name <> '_prisma_migrations'");
  });

  it('returns an empty list for an empty schema', async () => {
    const { db } = fakeDb({ tables: [] });
    await expect(backupTables(db)).resolves.toEqual([]);
  });
});

describe('agencyFilters', () => {
  it('refuses a malformed agency id before reading anything', async () => {
    const { db, $queryRaw } = fakeDb();
    await expect(agencyFilters(db, 'not-a-uuid')).rejects.toThrow(
      'Unexpected agency id.',
    );
    await expect(agencyFilters(db, `${AGENCY}' OR true --`)).rejects.toThrow(
      'Unexpected agency id.',
    );
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it('accepts an upper-case UUID', async () => {
    const { db } = fakeDb({ tables: ['agencies'] });
    const upper = AGENCY.toUpperCase();
    const out = await agencyFilters(db, upper);
    expect(out.get('agencies')).toBe(`"id" = '${upper}'`);
  });

  it('gives a direct filter to agencies and to a table with an agencyId column, and leaves the rest out', async () => {
    const { db } = fakeDb({
      tables: [
        'agencies',
        'clients',
        'data_backups',
        'restore_tests',
        'platform_settings',
      ],
      agencyCols: ['clients', 'data_backups'],
    });
    const out = await agencyFilters(db, AGENCY);
    expect(out.get('agencies')).toBe(`"id" = '${AGENCY}'`);
    expect(out.get('clients')).toBe(`"agencyId" = '${AGENCY}'`);
    expect(out.has('data_backups')).toBe(false);
    expect(out.has('restore_tests')).toBe(false);
    expect(out.has('platform_settings')).toBe(false);
  });

  it('filters a child with one foreign key through its agency-scoped parent', async () => {
    const { db } = fakeDb({
      tables: ['candidates', 'interviews'],
      agencyCols: ['candidates'],
      fks: [
        {
          child: 'interviews',
          col: 'candidateId',
          parent: 'candidates',
          pcol: 'id',
        },
      ],
    });
    const out = await agencyFilters(db, AGENCY);
    expect(out.get('interviews')).toBe(
      `("candidateId" IN (SELECT "id" FROM "public"."candidates" WHERE "agencyId" = '${AGENCY}'))`,
    );
  });

  it('writes the parent into the scratch schema when one is given', async () => {
    const { db } = fakeDb({
      tables: ['candidates', 'interviews'],
      agencyCols: ['candidates'],
      fks: [
        {
          child: 'interviews',
          col: 'candidateId',
          parent: 'candidates',
          pcol: 'id',
        },
      ],
    });
    const out = await agencyFilters(db, AGENCY, 'restore_test_abc');
    expect(out.get('interviews')).toContain(
      'FROM "restore_test_abc"."candidates"',
    );
  });

  it('requires two foreign keys to agree and at least one to be set', async () => {
    const { db } = fakeDb({
      tables: ['parent_a', 'parent_b', 'link'],
      agencyCols: ['parent_a', 'parent_b'],
      fks: [
        { child: 'link', col: 'a', parent: 'parent_a', pcol: 'id' },
        { child: 'link', col: 'b', parent: 'parent_b', pcol: 'id' },
      ],
    });
    const out = await agencyFilters(db, AGENCY);
    const a = `"a" IN (SELECT "id" FROM "public"."parent_a" WHERE "agencyId" = '${AGENCY}')`;
    const b = `"b" IN (SELECT "id" FROM "public"."parent_b" WHERE "agencyId" = '${AGENCY}')`;
    expect(out.get('link')).toBe(
      `(("a" IS NULL OR ${a}) AND ("b" IS NULL OR ${b}) AND ("a" IS NOT NULL OR "b" IS NOT NULL))`,
    );
  });

  it('skips a self-reference, a parent outside the backup, and stops on a cycle', async () => {
    const { db } = fakeDb({
      tables: ['emp', 'a', 'b', 'orphan'],
      fks: [
        { child: 'emp', col: 'managerId', parent: 'emp', pcol: 'id' },
        { child: 'a', col: 'bId', parent: 'b', pcol: 'id' },
        { child: 'b', col: 'aId', parent: 'a', pcol: 'id' },
        { child: 'orphan', col: 'x', parent: 'not_in_backup', pcol: 'id' },
      ],
    });
    const out = await agencyFilters(db, AGENCY);
    expect([...out.keys()]).toEqual([]);
  });

  it('ignores a foreign key to a parent that only the backup bookkeeping tables hold', async () => {
    const { db } = fakeDb({
      tables: ['data_backups', 'file_note'],
      agencyCols: ['data_backups'],
      fks: [
        {
          child: 'file_note',
          col: 'backupId',
          parent: 'data_backups',
          pcol: 'id',
        },
      ],
    });
    const out = await agencyFilters(db, AGENCY);
    expect(out.has('file_note')).toBe(false);
  });

  it('gives two children of one parent the same clause', async () => {
    const { db } = fakeDb({
      tables: ['candidates', 'notes', 'tags'],
      agencyCols: ['candidates'],
      fks: [
        {
          child: 'notes',
          col: 'candidateId',
          parent: 'candidates',
          pcol: 'id',
        },
        { child: 'tags', col: 'candidateId', parent: 'candidates', pcol: 'id' },
      ],
    });
    const out = await agencyFilters(db, AGENCY);
    expect(out.get('notes')).toBe(out.get('tags'));
    expect(out.get('notes')).toContain(`"agencyId" = '${AGENCY}'`);
  });

  it('follows a chain of parents to the agency', async () => {
    const { db } = fakeDb({
      tables: ['clients', 'requirements', 'submissions'],
      agencyCols: ['clients'],
      fks: [
        {
          child: 'requirements',
          col: 'clientId',
          parent: 'clients',
          pcol: 'id',
        },
        {
          child: 'submissions',
          col: 'requirementId',
          parent: 'requirements',
          pcol: 'id',
        },
      ],
    });
    const out = await agencyFilters(db, AGENCY);
    expect(out.get('submissions')).toBe(
      `("requirementId" IN (SELECT "id" FROM "public"."requirements" WHERE ("clientId" IN (SELECT "id" FROM "public"."clients" WHERE "agencyId" = '${AGENCY}'))))`,
    );
  });
});

describe('writeBackup', () => {
  const lines = async (path: string) =>
    gunzipSync(await readFile(path)).toString('utf8');

  it('dumps every base table with a true filter when no agency is named, in a 0600 gzip file', async () => {
    const { db, calls } = fakeDb({
      tables: ['clients', 'users'],
      data: { clients: ['{"id":"c1"}', '{"id":"c2"}'], users: ['{"id":"u1"}'] },
      summary: (_s, table) => ({
        rows: table === 'clients' ? 2 : 1,
        checksum: table === 'clients' ? '9' : '7',
      }),
    });
    const path = join(dir, 'all.part');

    const manifest = await writeBackup(db, path);

    expect(manifest).toEqual([
      { name: 'clients', rows: 2, checksum: '9' },
      { name: 'users', rows: 1, checksum: '7' },
    ]);
    expect(await lines(path)).toBe(
      'clients\t{"id":"c1"}\nclients\t{"id":"c2"}\nusers\t{"id":"u1"}\n',
    );
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(
      calls.summaries.every((s) => s.schema === 'public' && s.where === 'true'),
    ).toBe(true);
    expect(calls.dumpWhere.every((w) => w === 'true')).toBe(true);
  });

  it('reads in batches of 1000 from the last ctid and stops on an empty batch', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => `{"n":${i}}`);
    const { db, calls } = fakeDb({
      tables: ['big'],
      data: { big: rows },
    });
    const path = join(dir, 'big.part');

    const manifest = await writeBackup(db, path);

    expect(calls.dumpLast).toEqual(['(0,0)', '(0,1000)', '(0,1001)']);
    expect(manifest).toEqual([{ name: 'big', rows: 1001, checksum: '0' }]);
    expect((await lines(path)).split('\n').filter(Boolean)).toHaveLength(1001);
  });

  it('keeps an empty table in the manifest with no lines', async () => {
    const { db, calls } = fakeDb({ tables: ['empty'], data: {} });
    const path = join(dir, 'empty.part');

    await expect(writeBackup(db, path)).resolves.toEqual([
      { name: 'empty', rows: 0, checksum: '0' },
    ]);
    expect(await lines(path)).toBe('');
    expect(calls.dumpLast).toEqual(['(0,0)']);
  });

  it('refuses a table name that is not a plain identifier and writes no row', async () => {
    const { db, calls } = fakeDb({ tables: ['bad"name'] });
    const path = join(dir, 'bad.part');
    await expect(writeBackup(db, path)).rejects.toThrow(
      'Unexpected table name.',
    );
    expect(calls.summaries).toEqual([]);
    expect(calls.dumpLast).toEqual([]);
  });

  it('with an agency id dumps only the filtered tables, with the filter on count and rows', async () => {
    const { db, calls } = fakeDb({
      tables: ['agencies', 'clients', 'platform_settings'],
      agencyCols: ['clients'],
      data: {
        agencies: ['{"id":"a"}'],
        clients: ['{"id":"c1"}'],
        platform_settings: ['{"k":1}'],
      },
    });
    const path = join(dir, 'agency.part');

    const manifest = await writeBackup(db, path, AGENCY);

    expect(manifest.map((m) => m.name)).toEqual(['agencies', 'clients']);
    expect(await lines(path)).toBe(
      'agencies\t{"id":"a"}\nclients\t{"id":"c1"}\n',
    );
    expect(calls.summaries.map((s) => s.where)).toEqual([
      `"id" = '${AGENCY}'`,
      `"agencyId" = '${AGENCY}'`,
    ]);
    expect(calls.dumpWhere).toContain(`"agencyId" = '${AGENCY}'`);
    expect(calls.summaries.some((s) => s.table === 'platform_settings')).toBe(
      false,
    );
  });

  it('refuses a malformed agency id', async () => {
    const { db } = fakeDb({ tables: [] });
    await expect(writeBackup(db, join(dir, 'x.part'), 'nope')).rejects.toThrow(
      'Unexpected agency id.',
    );
  });
});

describe('fileSha256', () => {
  it('hashes the file bytes', async () => {
    const path = join(dir, 'abc.txt');
    await writeFile(path, 'abc');
    await expect(fileSha256(path)).resolves.toBe(
      createHash('sha256').update('abc').digest('hex'),
    );
    await expect(fileSha256(path)).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('rejects with ENOENT when the file is missing', async () => {
    await expect(fileSha256(join(dir, 'missing'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});

describe('restoreInScratch', () => {
  const fileOf = async (lines: string[]) => {
    const path = join(dir, 'backup.gz');
    await writeFile(path, gzipSync(lines.map((l) => `${l}\n`).join('')));
    return path;
  };
  const manifestOf = (
    ...entries: [string, number, string][]
  ): TableManifest[] =>
    entries.map(([name, rows, checksum]) => ({ name, rows, checksum }));

  const run = async (
    db: Prisma.TransactionClient,
    path: string,
    manifest: TableManifest[],
    agencyId?: string,
  ): Promise<RestoreTestDone> => {
    try {
      await restoreInScratch(db, path, manifest, agencyId);
    } catch (e) {
      if (e instanceof RestoreTestDone) return e;
      throw e;
    }
    throw new Error('restoreInScratch resolved');
  };

  it('always ends by throwing RestoreTestDone, even when everything matches', async () => {
    const { db } = fakeDb({
      tables: ['clients'],
      summary: () => ({ rows: 2, checksum: '9' }),
    });
    const path = await fileOf(['clients\t{"id":"c1"}', 'clients\t{"id":"c2"}']);

    const done = await run(db, path, manifestOf(['clients', 2, '9']));

    expect(done.message).toBe(
      'Restore test finished; the scratch tables are rolled back.',
    );
    expect(done.rowsRestored).toBe(2);
    expect(done.problems).toEqual([]);
  });

  it('creates a scratch schema and copies of the live tables with defaults only', async () => {
    const { db, calls } = fakeDb({
      tables: ['clients'],
      summary: () => ({ rows: 1, checksum: '1' }),
    });
    const path = await fileOf(['clients\t{"id":"c1"}']);

    await run(db, path, manifestOf(['clients', 1, '1']));

    const sqls = calls.executed.map((c) => c.sql);
    expect(sqls[0]).toMatch(/^CREATE SCHEMA "restore_test_[0-9a-f]{12}"$/);
    expect(sqls[1]).toMatch(
      /^CREATE TABLE "restore_test_[0-9a-f]{12}"\."clients" \(LIKE public\."clients" INCLUDING DEFAULTS\)$/,
    );
    expect(calls.summaries[0]?.schema).toMatch(/^restore_test_/);
  });

  it('reports a table dropped since the backup and does not count it', async () => {
    const { db, calls } = fakeDb({
      tables: ['clients'],
      summary: () => ({ rows: 1, checksum: '1' }),
    });
    const path = await fileOf([
      'clients\t{"id":"c1"}',
      'old_table\t{"id":"o1"}',
    ]);

    const done = await run(
      db,
      path,
      manifestOf(['old_table', 1, '5'], ['clients', 1, '1']),
    );

    expect(done.problems).toEqual([
      'old_table: the table no longer exists, so it cannot be tested.',
    ]);
    expect(done.rowsRestored).toBe(1);
    expect(calls.executed.some((c) => c.sql.includes('"old_table"'))).toBe(
      false,
    );
  });

  it('inserts rows in batches of 500 and flushes the previous table on a switch', async () => {
    const { db, calls } = fakeDb({
      tables: ['a', 'b'],
      summary: (_s, t) => ({ rows: t === 'a' ? 501 : 1, checksum: '1' }),
    });
    const path = await fileOf([
      ...Array.from({ length: 501 }, (_, i) => `a\t{"n":${i}}`),
      'b\t{"n":1}',
    ]);

    await run(db, path, manifestOf(['a', 501, '1'], ['b', 1, '1']));

    const inserts = calls.executed.filter((c) =>
      c.sql.startsWith('INSERT INTO'),
    );
    expect(inserts).toHaveLength(3);
    expect(
      inserts.map((i) => (JSON.parse(String(i.args[0])) as unknown[]).length),
    ).toEqual([500, 1, 1]);
    expect(inserts[0]?.sql).toContain('jsonb_populate_recordset(NULL::');
    expect(inserts[0]?.sql).toContain('."a"');
    expect(inserts[2]?.sql).toContain('."b"');
  });

  it.each([
    ['a line of an unknown table', 'ghost\t{}'],
    ['a line without a tab', 'no tab here'],
    ['a line that starts with a tab', '\t{}'],
  ])('flags %s and stops reading', async (_label, bad) => {
    const { db, calls } = fakeDb({
      tables: ['clients'],
      summary: () => ({ rows: 1, checksum: '1' }),
    });
    const path = await fileOf([
      'clients\t{"id":"c1"}',
      bad,
      'clients\t{"id":"c2"}',
    ]);

    const done = await run(db, path, manifestOf(['clients', 2, '1']));

    expect(done.problems).toContain(
      'The file holds a line that is not a row of any table.',
    );
    const inserts = calls.executed.filter((c) =>
      c.sql.startsWith('INSERT INTO'),
    );
    expect(inserts).toHaveLength(1);
    expect(JSON.parse(String(inserts[0]?.args[0]))).toEqual([{ id: 'c1' }]);
  });

  it('reports a row-count mismatch and a checksum mismatch, and passes an exact match', async () => {
    const { db } = fakeDb({
      tables: ['short', 'changed', 'exact'],
      summary: (_s, t) =>
        t === 'short'
          ? { rows: 2, checksum: '1' }
          : t === 'changed'
            ? { rows: 3, checksum: '999' }
            : { rows: 3, checksum: '1' },
    });
    const path = await fileOf([]);

    const done = await run(
      db,
      path,
      manifestOf(['short', 3, '1'], ['changed', 3, '1'], ['exact', 3, '1']),
    );

    expect(done.problems).toEqual([
      'short: 2 rows came back, the backup holds 3.',
      'changed: the rows came back with different values.',
    ]);
    expect(done.rowsRestored).toBe(8);
  });

  describe('with an agency id', () => {
    const agencyDb = (foreign: number) =>
      fakeDb({
        tables: ['clients', 'platform_settings'],
        agencyCols: ['clients'],
        summary: (schema, _t, where) =>
          where.startsWith('NOT coalesce(')
            ? { rows: foreign, checksum: '0' }
            : { rows: 1, checksum: '1' },
      });

    it('flags rows that belong to another agency', async () => {
      const { db, calls } = agencyDb(1);
      const path = await fileOf(['clients\t{"id":"c1"}']);

      const done = await run(db, path, manifestOf(['clients', 1, '1']), AGENCY);

      expect(done.problems).toEqual([
        'clients: 1 rows belong to another agency, so this backup is not only yours.',
      ]);
      const check = calls.summaries.find((s) =>
        s.where.startsWith('NOT coalesce('),
      );
      expect(check?.where).toBe(
        `NOT coalesce(("agencyId" = '${AGENCY}'), false)`,
      );
      expect(check?.schema).toMatch(/^restore_test_/);
    });

    it('passes when no row is foreign', async () => {
      const { db } = agencyDb(0);
      const path = await fileOf(['clients\t{"id":"c1"}']);
      const done = await run(db, path, manifestOf(['clients', 1, '1']), AGENCY);
      expect(done.problems).toEqual([]);
    });

    it('skips a table that has no filter entry', async () => {
      const { db, calls } = agencyDb(5);
      const path = await fileOf(['platform_settings\t{"k":1}']);

      const done = await run(
        db,
        path,
        manifestOf(['platform_settings', 1, '1']),
        AGENCY,
      );

      expect(done.problems).toEqual([]);
      expect(
        calls.summaries.some((s) => s.where.startsWith('NOT coalesce(')),
      ).toBe(false);
    });

    it('does not run the agency check without an agency id', async () => {
      const { db, calls } = agencyDb(5);
      const path = await fileOf(['clients\t{"id":"c1"}']);
      await run(db, path, manifestOf(['clients', 1, '1']));
      expect(
        calls.summaries.some((s) => s.where.startsWith('NOT coalesce(')),
      ).toBe(false);
    });
  });
});

describe('agencyFilters parents that reach no agency', () => {
  it('drops a child whose only parent is itself in the backup but reaches no agency', async () => {
    const { db } = fakeDb({
      tables: ['orgs', 'links'],
      fks: [{ child: 'links', col: 'orgId', parent: 'orgs', pcol: 'id' }],
    });
    const out = await agencyFilters(db, AGENCY);
    expect(out.has('orgs')).toBe(false);
    expect(out.has('links')).toBe(false);
  });

  it('filters a child with two foreign keys on the one that reaches an agency, with no agree form', async () => {
    const { db } = fakeDb({
      tables: ['parent_a', 'parent_b', 'link'],
      agencyCols: ['parent_a'],
      fks: [
        { child: 'link', col: 'a', parent: 'parent_a', pcol: 'id' },
        { child: 'link', col: 'b', parent: 'parent_b', pcol: 'id' },
      ],
    });
    const out = await agencyFilters(db, AGENCY);
    expect(out.get('link')).toBe(
      `("a" IN (SELECT "id" FROM "public"."parent_a" WHERE "agencyId" = '${AGENCY}'))`,
    );
  });

  it('gives two children of one intermediate table the same clause (a diamond)', async () => {
    const { db } = fakeDb({
      tables: ['clients', 'requirements', 'items', 'notes'],
      agencyCols: ['clients'],
      fks: [
        {
          child: 'requirements',
          col: 'clientId',
          parent: 'clients',
          pcol: 'id',
        },
        {
          child: 'items',
          col: 'requirementId',
          parent: 'requirements',
          pcol: 'id',
        },
        {
          child: 'notes',
          col: 'requirementId',
          parent: 'requirements',
          pcol: 'id',
        },
      ],
    });
    const out = await agencyFilters(db, AGENCY);
    expect(out.get('items')).toBe(out.get('notes'));
    expect(out.get('items')).toContain(`"agencyId" = '${AGENCY}'`);
    expect(out.get('items')).toContain('FROM "public"."requirements"');
  });
});

describe('writeBackup with an agency that reaches no table', () => {
  it('writes an empty gzip and an empty manifest', async () => {
    const { db, calls } = fakeDb({ tables: ['platform_settings'] });
    const path = join(dir, 'none.part');

    await expect(writeBackup(db, path, AGENCY)).resolves.toEqual([]);

    expect(gunzipSync(await readFile(path)).toString('utf8')).toBe('');
    expect(calls.summaries).toEqual([]);
    expect(calls.dumpLast).toEqual([]);
  });
});

describe('restoreInScratch bad input', () => {
  it('rejects with the read error when the file is not a gzip archive', async () => {
    const { db } = fakeDb({ tables: ['clients'] });
    const path = join(dir, 'corrupt.gz');
    await writeFile(path, Buffer.from('this is not a gzip archive at all'));

    await expect(
      restoreInScratch(db, path, [{ name: 'clients', rows: 1, checksum: '1' }]),
    ).rejects.toThrow();
  });

  it('rejects with ENOENT when the file is missing', async () => {
    const { db } = fakeDb({ tables: ['clients'] });
    await expect(
      restoreInScratch(db, join(dir, 'gone.gz'), [
        { name: 'clients', rows: 1, checksum: '1' },
      ]),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('skips the agency check for a table that has a filter but no live copy', async () => {
    const { db, calls } = fakeDb({
      tables: ['agencies'],
      summary: () => ({ rows: 1, checksum: '1' }),
    });
    const path = join(dir, 'gone-table.gz');
    await writeFile(path, gzipSync('clients\t{"id":"c1"}\n'));

    try {
      await restoreInScratch(
        db,
        path,
        [{ name: 'clients', rows: 1, checksum: '1' }],
        AGENCY,
      );
    } catch (e) {
      if (!(e instanceof RestoreTestDone)) throw e;
      expect(e.problems).toEqual([
        'clients: the table no longer exists, so it cannot be tested.',
      ]);
    }
    expect(
      calls.summaries.some((s) => s.where.startsWith('NOT coalesce(')),
    ).toBe(false);
  });
});
