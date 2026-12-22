import { BadRequestException } from '@nestjs/common';
import { AUDIT_EXPORT_MAX_ROWS, AUDIT_MAX_DAYS } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService, auditWindow } from './audit.service.js';
import { AUDIT_SOURCES, AUDIT_UNION } from './audit.sources.js';

// 2026-11-03 10:00 in India.
const now = new Date('2026-11-03T04:30:00.000Z');

const owner = { agencyId: 'agency-1' };

describe('auditWindow', () => {
  it('defaults to the last 30 days ending today in India', () => {
    expect(auditWindow({}, now)).toEqual({
      from: '2026-10-05',
      to: '2026-11-03',
    });
  });

  it('keeps both given days', () => {
    expect(auditWindow({ from: '2026-10-01', to: '2026-10-31' }, now)).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
  });

  it('derives the other end from one day', () => {
    expect(auditWindow({ from: '2026-10-01' }, now).to).toBe('2026-10-30');
    expect(auditWindow({ to: '2026-10-30' }, now).from).toBe('2026-10-01');
  });

  it('accepts exactly the widest window and refuses one day more', () => {
    const ok = auditWindow({ from: '2026-08-03', to: '2026-11-02' }, now);
    expect(ok.from).toBe('2026-08-03');
    expect(AUDIT_MAX_DAYS).toBe(92);
    expect(() =>
      auditWindow({ from: '2026-08-02', to: '2026-11-02' }, now),
    ).toThrow(`Pick at most ${AUDIT_MAX_DAYS} days at a time.`);
  });

  it('refuses a to before from and days that are not real', () => {
    expect(() =>
      auditWindow({ from: '2026-10-05', to: '2026-10-04' }, now),
    ).toThrow(BadRequestException);
    expect(() => auditWindow({ from: '2026-02-31' }, now)).toThrow(
      'Enter a real from date.',
    );
    expect(() => auditWindow({ to: '2026-13-01' }, now)).toThrow(
      'Enter a real to date.',
    );
  });
});

describe('AUDIT_SOURCES', () => {
  it('names each source once and reads every one in the union', () => {
    const keys = AUDIT_SOURCES.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    // One table is read once, except a table with a second event of its own (`at` and `where`, T-996).
    const plain = AUDIT_SOURCES.filter((s) => !s.at).map((s) => s.table);
    expect(new Set(plain).size).toBe(plain.length);
    for (const s of AUDIT_SOURCES.filter((s) => s.at))
      expect(s.where).toBeTruthy();
    for (const s of AUDIT_SOURCES) {
      expect(AUDIT_UNION.sql).toContain(`FROM "${s.table}"`);
    }
  });

  it('reads EMP ID changes under Joinings, from the old code to the new (T-2361)', () => {
    const source = AUDIT_SOURCES.find((s) => s.key === 'joining-employee-code');
    expect(source).toMatchObject({
      table: 'joining_employee_code_changes',
      area: 'JOININGS',
      action: `'EMP ID changed'`,
    });
    expect(source?.detail).toContain('"fromCode"');
    expect(source?.detail).toContain('"toCode"');
  });

  it('reads a vendor portal link to an existing candidate under Vendors, with no actor and the vendor agency (T-2483)', () => {
    const source = AUDIT_SOURCES.find((s) => s.key === 'vendor-candidate-link');
    expect(source).toMatchObject({
      table: 'vendor_candidate_links',
      area: 'VENDORS',
      actor: null,
      action: `'Vendor submit linked to existing candidate'`,
    });
    expect(source?.agency).toBe(
      `(SELECT "agencyId" FROM "vendors" WHERE "id" = t."vendorId")`,
    );
    expect(source?.subject).toContain('t."candidateId"');
    expect(source?.detail).toContain('t."vendorId"');
    expect(AUDIT_UNION.sql).toContain(
      `'Vendor submit linked to existing candidate' AS "action", NULL::text AS "actorId", (SELECT "agencyId" FROM "vendors" WHERE "id" = t."vendorId") AS "agencyId"`,
    );
  });

  it('a source with an actor column reads it from the row, and names no agency of its own', () => {
    const source = AUDIT_SOURCES.find((s) => s.key === 'job-application-pick');
    expect(source?.actor).toBe('"pickedById"');
    expect(source?.agency).toBeUndefined();
    expect(AUDIT_UNION.sql).toContain(
      `'Application picked' AS "action", t."pickedById" AS "actorId", NULL::text AS "agencyId"`,
    );
  });

  it('every source without an actor names its agency, so its rows stay in one tenant', () => {
    for (const s of AUDIT_SOURCES.filter((x) => x.actor === null)) {
      expect(s.agency).toBeTruthy();
    }
  });

  it('only reads: no write keyword reaches the SQL', () => {
    expect(AUDIT_UNION.sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP)\b/i);
  });
});

describe('AuditService.list', () => {
  function setup(rows: object[], total: number, people: object[] = []) {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([{ total }]);
    const findMany = vi.fn().mockResolvedValue(people);
    const db = { $queryRaw: queryRaw, user: { findMany } };
    const prisma = {
      $transaction: (fn: (d: typeof db) => unknown) => fn(db),
    } as unknown as PrismaService;
    return { service: new AuditService(prisma), queryRaw, findMany };
  }
  const query = { page: 2, pageSize: 10 };

  it('returns the page, the window and the actor of each row', async () => {
    const actor = {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: 'u1',
      name: 'Deepa',
      role: 'BOSS',
    };
    const { service, findMany } = setup(
      [
        {
          id: 'stage:1',
          at: new Date('2026-11-02T05:00:00.000Z'),
          area: 'PIPELINE',
          action: 'Stage moved',
          actorId: 'u1',
          subject: 'CAND-0001',
          detail: 'Submitted → Shortlisted',
        },
        {
          id: 'login:2',
          at: new Date('2026-11-01T05:00:00.000Z'),
          area: 'ACCESS',
          action: 'Sign-in: Wrong Password',
          actorId: null,
          subject: null,
          detail: 'x@example.com from 1.1.1.1',
        },
      ],
      25,
      [actor],
    );
    const page = await service.list(owner, query as never, now);
    expect(page).toMatchObject({
      total: 12,
      page: 2,
      pageSize: 10,
      from: '2026-10-05',
      to: '2026-11-03',
    });
    expect(page.items[0]).toMatchObject({
      actor,
      at: '2026-11-02T05:00:00.000Z',
    });
    expect(page.items[1].actor).toBeNull();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['u1'] }, agencyId: owner.agencyId },
      }),
    );
  });

  it('puts the filters and the page in the query as parameters', async () => {
    const { service, queryRaw } = setup([], 0);
    await service.list(
      owner,
      {
        ...query,
        area: 'FINANCE' as const,
        actorId: 'u9',
        q: "50%'; DROP TABLE users;--",
      } as never,
      now,
    );
    const [strings, ...values] = queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const sql = strings.join('?');
    expect(sql).not.toContain('DROP TABLE');
    // The filters sit in the nested query as bound values, not as text in the SQL.
    const bound = JSON.stringify(values);
    for (const value of ['FINANCE', 'u9', "50%'; DROP TABLE users;--"]) {
      expect(bound).toContain(JSON.stringify(value).slice(1, -1));
    }
  });
});

describe('AuditService.list totals', () => {
  function run(rows: object[], counted: number, query: object) {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([{ total: counted }]);
    const db = {
      $queryRaw: queryRaw,
      user: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: (fn: (d: typeof db) => unknown) => fn(db),
    } as unknown as PrismaService;
    return new AuditService(prisma)
      .list(owner, query as never, now)
      .then((page) => ({ page, calls: queryRaw.mock.calls.length }));
  }
  const row = {
    id: 'a:1',
    at: new Date(),
    area: 'PEOPLE',
    action: 'x',
    actorId: null,
    subject: null,
    detail: null,
  };

  it('does not count when a page is short or the first page is empty', async () => {
    const short = await run([row, row], 99, { page: 2, pageSize: 10 });
    expect(short.page.total).toBe(12);
    expect(short.calls).toBe(1);
    const empty = await run([], 99, { page: 1, pageSize: 10 });
    expect(empty.page.total).toBe(0);
    expect(empty.calls).toBe(1);
  });

  it('counts when a page is full or a later page is empty', async () => {
    const rows = Array.from({ length: 10 }, () => row);
    const full = await run(rows, 57, { page: 1, pageSize: 10 });
    expect(full.page.total).toBe(57);
    expect(full.calls).toBe(2);
    const past = await run([], 30, { page: 5, pageSize: 10 });
    expect(past.page.total).toBe(30);
    expect(past.calls).toBe(2);
  });
});

describe('AuditService.export (T-2154, D-22154a)', () => {
  const caller = { ...owner, id: 'u1' };
  function setup(total: number, pages: object[][]) {
    const queryRaw = vi.fn().mockResolvedValueOnce([{ total }]);
    for (const page of pages) queryRaw.mockResolvedValueOnce(page);
    const create = vi.fn().mockResolvedValue({});
    const db = {
      $queryRaw: queryRaw,
      user: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'u1', name: 'Deepa', role: 'BOSS' }]),
      },
      sensitiveRead: { create },
    };
    const prisma = {
      $transaction: (fn: (d: typeof db) => unknown) => fn(db),
    } as unknown as PrismaService;
    return { service: new AuditService(prisma), queryRaw, create };
  }
  const row = {
    id: 'setting:1',
    at: new Date('2026-11-02T05:00:00.000Z'),
    atIndia: '2026-11-02 10:30:00',
    area: 'SETTINGS',
    action: 'Setting changed',
    actorId: 'u1',
    subject: null,
    detail: '=HYPERLINK("x")',
  };

  it('refuses more rows than a file holds, before reading any or recording', async () => {
    const { service, queryRaw, create } = setup(AUDIT_EXPORT_MAX_ROWS + 1, []);
    await expect(service.export(caller, {} as never, now)).rejects.toThrow(
      BadRequestException,
    );
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });

  it('writes one line per row with formula cells escaped, and records the row count', async () => {
    const { service, create } = setup(1, [[row]]);
    const file = await service.export(caller, {} as never, now);
    expect(file.fileName).toBe('audit-log-2026-10-05-to-2026-11-03.csv');
    expect(file.csv).toBe(
      '﻿At (India time),Area,Action,Whose,Detail,By,Event id\r\n' +
        `2026-11-02 10:30:00,Settings and policies,Setting changed,,"'=HYPERLINK(""x"")",Deepa,setting:1\r\n`,
    );
    expect(create).toHaveBeenCalledWith({
      data: { kind: 'AUDIT_EXPORT', actorId: 'u1', rowCount: 1 },
    });
  });
});

describe('status words in the audit log (T-2507)', () => {
  it('writes an enum value in sentence case, as the app labels it, never in title case', () => {
    const stage = AUDIT_SOURCES.find((s) =>
      s.detail?.includes('"fromStage"'),
    )?.detail;
    expect(stage).toContain(
      `upper(left("toStage"::text, 1)) || lower(substr(replace("toStage"::text, '_', ' '), 2))`,
    );
    expect(stage).not.toContain('initcap');
  });
});
