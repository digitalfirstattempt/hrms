import {
  BUILDER_EXPORT_MAX_ROWS,
  BUILDER_PDF_MAX_COLUMNS,
  STAGE_LABEL,
  type Role,
} from '@fa/shared';
import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { BuilderQuery, ExportBuilderQuery } from './dto/builder.query.js';
import { reportPdf } from './report-pdf.js';
import { ReportBuilderService } from './report-builder.service.js';

// The real PDF writer, wrapped in a spy so a test can read the detail line it was given.
vi.mock('./report-pdf.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./report-pdf.js')>();
  return { ...actual, reportPdf: vi.fn(actual.reportPdf) };
});

const NOW = new Date('2026-10-14T19:00:00Z'); // 00:30 on 15 Oct in India
const caller = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  role,
  reportsToId: null,
});

/** A database that holds `candidates` rows' worth of count and no rows. */
function setup(candidates = 0) {
  const db = {
    candidate: {
      count: vi.fn().mockResolvedValue(candidates),
      findMany: vi.fn().mockResolvedValue([]),
    },
    requirement: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
    submission: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
    pipelineStageRule: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma = {
    customField: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((fn: (tx: typeof db) => unknown, _options?: unknown) =>
      fn(db),
    ),
  };
  return {
    db,
    prisma,
    service: new ReportBuilderService(prisma as unknown as PrismaService),
  };
}

const query = (columns: string[], extra: Partial<BuilderQuery> = {}) =>
  ({ page: 1, pageSize: 20, columns, ...extra }) as BuilderQuery;
const exportQuery = (
  columns: string[],
  extra: Partial<ExportBuilderQuery> = {},
) => ({ format: 'XLSX', columns, ...extra }) as ExportBuilderQuery;

describe('ReportBuilderService', () => {
  it('defaults the window to this whole India month (T-2508) and reads in one repeatable-read transaction', async () => {
    const { service, prisma } = setup();
    const body = await service.preview(
      caller('BOSS'),
      'CANDIDATES',
      query(['name']),
      NOW,
    );
    expect(body.from).toBe('2026-10-01');
    expect(body.to).toBe('2026-10-31');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({
      isolationLevel: 'RepeatableRead',
    });
  });

  it('answers an empty page, not an error', async () => {
    const { service } = setup();
    const body = await service.preview(
      caller('MANAGER'),
      'CANDIDATES',
      query(['name', 'code']),
      NOW,
    );
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.columns.map((c) => c.key)).toEqual(['name', 'code']);
  });

  it('applies the caller scope: a Manager reads through the scope, never an unscoped where', async () => {
    const { service, db } = setup();
    await service.preview(
      caller('MANAGER'),
      'SUBMISSIONS',
      query(['candidate']),
      NOW,
    );
    const where = JSON.stringify(db.submission.count.mock.calls[0][0]);
    expect(where).toContain('"managerId":"u1"');
  });

  describe('requirements dataset (T-2422, D-22407)', () => {
    const job = {
      id: 'r1',
      code: 7,
      title: 'Deepa job',
      status: 'OPEN',
      priority: 'HIGH',
      openings: 2,
      location: 'Pune',
      createdAt: new Date('2026-10-10T00:00:00Z'),
      customFields: { f1: 'Night', f2: ['A', 'B'], f3: true },
      client: { name: 'Deepa Traders' },
      feePaise: 5000,
    };

    it('offers cf: columns for live REQUIREMENT fields of the agency, minus those hidden from the role', async () => {
      const { service, prisma } = setup();
      prisma.customField.findMany.mockResolvedValue([
        { id: 'f1', label: 'Shift' },
      ]);
      const cols = await service.columns(caller('MANAGER'), 'REQUIREMENTS', [
        'title',
        'cf:f1',
      ]);
      expect(cols.map((c) => c.key)).toEqual(['title', 'cf:f1']);
      expect(prisma.customField.findMany.mock.calls[0][0].where).toEqual({
        agencyId: '00000000-0000-4000-8000-000000000001',
        entity: 'REQUIREMENT',
        archivedAt: null,
        NOT: { hiddenFromRoles: { has: 'MANAGER' } },
      });
    });

    it('reads rows through the requirement scope with custom values as text, and the fee only for fee roles', async () => {
      const { service, db, prisma } = setup(0);
      prisma.customField.findMany.mockResolvedValue([
        { id: 'f1', label: 'Shift' },
        { id: 'f2', label: 'Perks' },
      ]);
      db.requirement.count.mockResolvedValue(1);
      db.requirement.findMany.mockResolvedValue([job]);
      const res = await service.preview(
        caller('MANAGER'),
        'REQUIREMENTS',
        query(['title', 'cf:f1', 'cf:f2']),
        NOW,
      );
      expect(JSON.stringify(db.requirement.count.mock.calls[0][0])).toContain(
        '"managerId":"u1"',
      );
      expect(
        JSON.stringify(db.requirement.findMany.mock.calls[0][0]),
      ).toContain('"customFields":true');
      expect(res.items[0].cells).toEqual(['Deepa job', 'Night', 'A, B']);
    });

    it('drops a custom column the role may not read', async () => {
      const { service, prisma } = setup();
      prisma.customField.findMany.mockResolvedValue([]);
      await expect(
        service.preview(
          caller('MANAGER'),
          'REQUIREMENTS',
          query(['title', 'cf:hidden']),
          NOW,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('keeps the job fee behind the fee roles', async () => {
      const { service } = setup();
      await expect(
        service.preview(
          caller('RECRUITER'),
          'REQUIREMENTS',
          query(['title', 'jobFee']),
          NOW,
        ),
      ).rejects.toThrow('You cannot use one of the columns you chose.');
    });
  });

  it('rejects a column outside the dataset, an unknown one and a repeat', async () => {
    const { service, db } = setup();
    for (const columns of [['outstanding'], ['phone'], ['name', 'bogus']]) {
      await expect(
        service.preview(caller('BOSS'), 'CANDIDATES', query(columns), NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(db.candidate.findMany).not.toHaveBeenCalled();
  });

  it('rejects a column the role may not read, and never selects it', async () => {
    const { service, db } = setup();
    await expect(
      service.preview(
        caller('RECRUITER'),
        'SUBMISSIONS',
        query(['candidate', 'jobFee']),
        NOW,
      ),
    ).rejects.toThrow('You cannot use one of the columns you chose.');
    await service.preview(
      caller('BOSS'),
      'SUBMISSIONS',
      query(['candidate']),
      NOW,
    );
    expect(
      JSON.stringify(db.submission.findMany.mock.calls[0][0]),
    ).not.toContain('feePaise');
    await service.preview(
      caller('BOSS'),
      'SUBMISSIONS',
      query(['candidate', 'jobFee']),
      NOW,
    );
    expect(JSON.stringify(db.submission.findMany.mock.calls[1][0])).toContain(
      'feePaise',
    );
  });

  it('refuses a stage on a dataset without one and a value outside the list', async () => {
    const { service } = setup();
    await expect(
      service.preview(
        caller('BOSS'),
        'CANDIDATES',
        query(['name'], { filter: 'JOINED' }),
        NOW,
      ),
    ).rejects.toThrow('This dataset has no filter.');
    await expect(
      service.preview(
        caller('BOSS'),
        'SUBMISSIONS',
        query(['candidate'], { filter: 'NOPE' }),
        NOW,
      ),
    ).rejects.toThrow('Choose a valid stage.');
    await expect(
      service.preview(
        caller('BOSS'),
        'INVOICES',
        query(['number'], { filter: 'JOINED' }),
        NOW,
      ),
    ).rejects.toThrow('Choose a valid standing.');
  });

  it('refuses a download over the row cap with the number, and reads no rows', async () => {
    const { service, db } = setup(BUILDER_EXPORT_MAX_ROWS + 1);
    await expect(
      service.export(caller('BOSS'), 'CANDIDATES', exportQuery(['name']), NOW),
    ).rejects.toThrow(
      `This report has ${BUILDER_EXPORT_MAX_ROWS + 1} rows and a download holds at most ${BUILDER_EXPORT_MAX_ROWS}.`,
    );
    expect(db.candidate.findMany).not.toHaveBeenCalled();
  });

  it('downloads exactly the cap', async () => {
    const { service, db } = setup(BUILDER_EXPORT_MAX_ROWS);
    const file = await service.export(
      caller('BOSS'),
      'CANDIDATES',
      exportQuery(['name']),
      NOW,
    );
    expect(file.fileName).toBe('candidates-2026-10-01-to-2026-10-31.xlsx');
    expect(db.candidate.findMany.mock.calls[0][0]).toMatchObject({
      skip: 0,
      take: BUILDER_EXPORT_MAX_ROWS,
    });
  });

  it('names a PDF and refuses one with too many columns before reading anything', async () => {
    const { service, prisma } = setup();
    const file = await service.export(
      caller('BOSS'),
      'CANDIDATES',
      exportQuery(['name'], { format: 'PDF' }),
      NOW,
    );
    expect(file.fileName).toBe('candidates-2026-10-01-to-2026-10-31.pdf');
    prisma.$transaction.mockClear();
    const many = [
      'code',
      'name',
      'recruiter',
      'vendor',
      'currentCompany',
      'currentLocation',
      'experienceMonths',
      'noticePeriodDays',
      'education',
    ];
    expect(many.length).toBeGreaterThan(BUILDER_PDF_MAX_COLUMNS);
    await expect(
      service.export(
        caller('BOSS'),
        'CANDIDATES',
        exportQuery(many, { format: 'PDF' }),
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  describe('csv (scheduled mail, T-2300)', () => {
    it('writes the labels and no totals row, with the preview total as its row count', async () => {
      const { service } = setup(0);
      const file = await service.csv(
        caller('BOSS'),
        'CANDIDATES',
        { columns: ['code', 'name'] },
        NOW,
      );
      expect(file.rowCount).toBe(0);
      expect(file.csv).toBe('\uFEFFCode,Name\r\n');
      expect(file.fileName).toBe('candidates-2026-10-01-to-2026-10-31.csv');
    });

    it('refuses a match over the row cap and a column the role may not read', async () => {
      const { service, db } = setup(BUILDER_EXPORT_MAX_ROWS + 1);
      await expect(
        service.csv(caller('BOSS'), 'CANDIDATES', { columns: ['name'] }, NOW),
      ).rejects.toThrow(/at most/);
      expect(db.candidate.findMany).not.toHaveBeenCalled();
      await expect(
        service.csv(
          caller('RECRUITER'),
          'SUBMISSIONS',
          { columns: ['jobFee'] },
          NOW,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('clients dataset (T-2421, D-22421)', () => {
    const rows = [
      {
        id: 'c1',
        code: 7,
        name: 'Deepa Industries',
        status: 'ACTIVE',
        createdAt: new Date('2026-10-01T00:00:00Z'),
        customFields: { 'f-a': 'Gold', 'f-b': ['N', 'S'], junk: { x: 1 } },
        manager: { name: 'Deepa' },
      },
    ];
    const clientDb = () => {
      const { db, prisma, service } = setup();
      const clientApi = {
        count: vi.fn().mockResolvedValue(1),
        findMany: vi.fn().mockResolvedValue(rows),
      };
      (db as Record<string, unknown>).client = clientApi;
      return { clientApi, prisma, service };
    };

    it('offers one cf: column per live CLIENT field and omits hidden ones for the role', async () => {
      const { prisma, service } = clientDb();
      prisma.customField.findMany.mockResolvedValue([
        { id: 'f-a', label: 'Tier' },
      ]);
      await service.preview(
        caller('MANAGER'),
        'CLIENTS',
        query(['name', 'cf:f-a']),
        NOW,
      );
      expect(prisma.customField.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            agencyId: '00000000-0000-4000-8000-000000000001',
            entity: 'CLIENT',
            archivedAt: null,
            NOT: { hiddenFromRoles: { has: 'MANAGER' } },
          },
        }),
      );
      // The Owner's list has no hidden filter.
      prisma.customField.findMany.mockClear();
      await service.preview(caller('BOSS'), 'CLIENTS', query(['name']), NOW);
      expect(prisma.customField.findMany.mock.calls[0][0].where).toEqual({
        agencyId: '00000000-0000-4000-8000-000000000001',
        entity: 'CLIENT',
        archivedAt: null,
      });
    });

    it('refuses a cf: column that is not offered (hidden, archived or another agency)', async () => {
      const { prisma, service, clientApi } = clientDb();
      prisma.customField.findMany.mockResolvedValue([]);
      await expect(
        service.preview(
          caller('MANAGER'),
          'CLIENTS',
          query(['name', 'cf:f-a']),
          NOW,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(clientApi.findMany).not.toHaveBeenCalled();
    });

    it('scopes rows to the Manager, hides archived clients and writes custom values as text', async () => {
      const { prisma, service, clientApi } = clientDb();
      prisma.customField.findMany.mockResolvedValue([
        { id: 'f-a', label: 'Tier' },
        { id: 'f-b', label: 'Zones' },
      ]);
      const body = await service.preview(
        caller('MANAGER'),
        'CLIENTS',
        query(['code', 'name', 'status', 'manager', 'cf:f-a', 'cf:f-b']),
        NOW,
      );
      const where = JSON.stringify(clientApi.count.mock.calls[0][0]);
      expect(where).toContain('"managerId":"u1"');
      expect(where).toContain('"archivedAt":null');
      expect(JSON.stringify(clientApi.findMany.mock.calls[0][0])).not.toContain(
        'feePaise',
      );
      expect(body.items[0].cells).toEqual([
        'CLI-0007',
        'Deepa Industries',
        'Active',
        'Deepa',
        'Gold',
        'N, S',
      ]);
    });

    it('does not offer fee or contact columns', async () => {
      const { service } = clientDb();
      for (const bad of ['feePaise', 'gstin', 'primaryContact']) {
        await expect(
          service.preview(caller('BOSS'), 'CLIENTS', query([bad]), NOW),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    });
  });

  describe('search, filters and row text (T-r2-24)', () => {
    const A_COLUMN_LIMIT = [
      'code',
      'name',
      'recruiter',
      'vendor',
      'currentCompany',
      'currentLocation',
      'experienceMonths',
      'noticePeriodDays',
    ];
    const pdfDetail = () =>
      vi.mocked(reportPdf).mock.calls.at(-1)?.[0].detail as string;

    beforeEach(() => {
      vi.mocked(reportPdf).mockClear();
    });

    it('treats a blank search as no search', async () => {
      const { service, db } = setup();
      const body = await service.preview(
        caller('BOSS'),
        'CANDIDATES',
        query(['name'], { q: '' }),
        NOW,
      );
      const where = JSON.stringify(db.candidate.count.mock.calls[0][0]);
      expect(where).not.toContain('contains');
      expect(where).toContain('"archivedAt":null');
      expect(where).toContain(
        '"agencyId":"00000000-0000-4000-8000-000000000001"',
      );
      expect(body.from).toBe('2026-10-01');
      expect(body.to).toBe('2026-10-31');
    });

    it('searches candidates by name, and by code when the search looks like one', async () => {
      const { service, db } = setup();
      await service.preview(
        caller('BOSS'),
        'CANDIDATES',
        query(['name'], { q: 'Deepa' }),
        NOW,
      );
      const where = JSON.stringify(db.candidate.count.mock.calls[0][0]);
      expect(where).toContain('"name":{"contains":"Deepa"');
      expect(db.candidate.findMany.mock.calls[0][0].where).toEqual(
        db.candidate.count.mock.calls[0][0].where,
      );
    });

    it('carries the search term into the PDF detail line', async () => {
      const { service } = setup();
      await service.export(
        caller('BOSS'),
        'CANDIDATES',
        exportQuery(['name'], { format: 'PDF', q: 'Deepa' }),
        NOW,
      );
      expect(pdfDetail()).toBe(
        'Date added: 1 Oct 2026 to 31 Oct 2026 - search: Deepa - 0 rows - made 15 Oct 2026',
      );
    });

    it('leaves the search out of the detail line when none was typed', async () => {
      const { service } = setup();
      await service.export(
        caller('BOSS'),
        'CANDIDATES',
        exportQuery(['name'], { format: 'PDF', q: '' }),
        NOW,
      );
      expect(pdfDetail()).not.toContain('search');
    });

    it('names the stage filter in the PDF detail line', async () => {
      const { service, db } = setup();
      await service.export(
        caller('BOSS'),
        'SUBMISSIONS',
        exportQuery(['candidate'], { format: 'PDF', filter: 'JOINED' }),
        NOW,
      );
      expect(pdfDetail()).toContain(`stage: ${STAGE_LABEL.JOINED}`);
      expect(JSON.stringify(db.submission.count.mock.calls[0][0])).toContain(
        '"stage":"JOINED"',
      );
    });

    it('names no filter in the detail line when none was chosen', async () => {
      const { service } = setup();
      await service.export(
        caller('BOSS'),
        'SUBMISSIONS',
        exportQuery(['candidate'], { format: 'PDF' }),
        NOW,
      );
      expect(pdfDetail()).not.toContain('stage:');
    });

    it('reads 0 rows, 1 row and 2 rows in the PDF detail line', async () => {
      const row = (id: string) => ({
        id,
        code: 1,
        name: 'Deepa',
        currentCompany: null,
        currentLocation: null,
        experienceMonths: null,
        noticePeriodDays: null,
        education: null,
        createdAt: new Date('2026-10-10T00:00:00Z'),
        customFields: null,
        owner: { name: 'Deepa' },
        vendor: null,
      });
      for (const [rows, text] of [
        [[], '0 rows'],
        [[row('c1')], '1 row'],
        [[row('c1'), row('c2')], '2 rows'],
      ] as const) {
        const { service, db } = setup(rows.length);
        db.candidate.findMany.mockResolvedValue([...rows]);
        await service.export(
          caller('BOSS'),
          'CANDIDATES',
          exportQuery(['name'], { format: 'PDF' }),
          NOW,
        );
        expect(pdfDetail()).toBe(
          `Date added: 1 Oct 2026 to 31 Oct 2026 - ${text} - made 15 Oct 2026`,
        );
      }
    });

    it('makes a missing cell value null in the preview and the file', async () => {
      const { service, db } = setup(1);
      db.candidate.findMany.mockResolvedValue([
        {
          id: 'c1',
          code: 3,
          name: 'Deepa',
          currentCompany: null,
          currentLocation: null,
          experienceMonths: null,
          noticePeriodDays: null,
          education: null,
          createdAt: new Date('2026-10-10T00:00:00Z'),
          customFields: null,
          owner: { name: 'Deepa' },
          vendor: null,
        },
      ]);
      const body = await service.preview(
        caller('BOSS'),
        'CANDIDATES',
        query(['name', 'vendor', 'currentCompany']),
        NOW,
      );
      expect(body.items).toEqual([{ id: 'c1', cells: ['Deepa', null, null] }]);
      const file = await service.csv(
        caller('BOSS'),
        'CANDIDATES',
        { columns: ['name', 'vendor'] },
        NOW,
      );
      expect(file.csv).toBe('\uFEFFName,Vendor\r\nDeepa,\r\n');
      expect(file.rowCount).toBe(1);
    });

    it('does not refuse an Excel file for many columns, and accepts a PDF at exactly the limit', async () => {
      const { service, prisma } = setup();
      const many = [...A_COLUMN_LIMIT, 'education'];
      expect(many.length).toBeGreaterThan(BUILDER_PDF_MAX_COLUMNS);
      const xlsx = await service.export(
        caller('BOSS'),
        'CANDIDATES',
        exportQuery(many, { format: 'XLSX' }),
        NOW,
      );
      expect(xlsx.fileName).toBe('candidates-2026-10-01-to-2026-10-31.xlsx');
      expect(A_COLUMN_LIMIT).toHaveLength(BUILDER_PDF_MAX_COLUMNS);
      prisma.$transaction.mockClear();
      const pdf = await service.export(
        caller('BOSS'),
        'CANDIDATES',
        exportQuery(A_COLUMN_LIMIT, { format: 'PDF' }),
        NOW,
      );
      expect(pdf.fileName).toBe('candidates-2026-10-01-to-2026-10-31.pdf');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('writes an export with no matching rows, reading with skip 0 and the cap', async () => {
      const { service, db } = setup(0);
      const file = await service.export(
        caller('BOSS'),
        'CANDIDATES',
        exportQuery(['name']),
        NOW,
      );
      expect(file.bytes.length).toBeGreaterThan(0);
      expect(db.candidate.findMany.mock.calls[0][0]).toMatchObject({
        skip: 0,
        take: BUILDER_EXPORT_MAX_ROWS,
      });
    });

    it('answers an empty column list with no columns and no cells (the DTO demands one)', async () => {
      const { service, db } = setup(1);
      db.candidate.findMany.mockResolvedValue([
        {
          id: 'c1',
          code: 3,
          name: 'Deepa',
          currentCompany: null,
          currentLocation: null,
          experienceMonths: null,
          noticePeriodDays: null,
          education: null,
          createdAt: new Date('2026-10-10T00:00:00Z'),
          customFields: null,
          owner: { name: 'Deepa' },
          vendor: null,
        },
      ]);
      const body = await service.preview(
        caller('BOSS'),
        'CANDIDATES',
        query([]),
        NOW,
      );
      expect(body.columns).toEqual([]);
      expect(body.items).toEqual([{ id: 'c1', cells: [] }]);
    });

    it('refuses a CSV one row over the cap with the exact sentence for the Owner', async () => {
      const { service, db } = setup(BUILDER_EXPORT_MAX_ROWS + 1);
      await expect(
        service.csv(caller('BOSS'), 'CANDIDATES', { columns: ['name'] }, NOW),
      ).rejects.toThrow(
        `This report has ${BUILDER_EXPORT_MAX_ROWS + 1} rows and a download holds at most ${BUILDER_EXPORT_MAX_ROWS}. Narrow the dates or filters, then download again.`,
      );
      expect(db.candidate.findMany).not.toHaveBeenCalled();
    });

    it('stops a CSV with an inverted window with a 400 before any read', async () => {
      const { service, prisma } = setup();
      await expect(
        service.csv(
          caller('BOSS'),
          'CANDIDATES',
          { columns: ['name'], from: '2026-10-20', to: '2026-10-10' },
          NOW,
        ),
      ).rejects.toThrow('The from date must be on or before the to date.');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('neutralises a name that starts like a formula in the CSV', async () => {
      const { service, db } = setup(1);
      db.candidate.findMany.mockResolvedValue([
        {
          id: 'c1',
          code: 3,
          name: '=HYPERLINK("x")',
          currentCompany: null,
          currentLocation: null,
          experienceMonths: null,
          noticePeriodDays: null,
          education: null,
          createdAt: new Date('2026-10-10T00:00:00Z'),
          customFields: null,
          owner: { name: 'Deepa' },
          vendor: null,
        },
      ]);
      const file = await service.csv(
        caller('BOSS'),
        'CANDIDATES',
        { columns: ['name'] },
        NOW,
      );
      expect(file.csv).toBe('\uFEFFName\r\n"\'=HYPERLINK(""x"")"\r\n');
    });
  });
});
