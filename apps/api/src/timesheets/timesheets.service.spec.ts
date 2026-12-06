import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  type TimesheetDayStatus,
  type TimesheetStatus,
} from '@fa/shared';
import {
  deploymentTimesheetScope,
  employeeDeploymentScope,
} from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import { Prisma } from '../generated/prisma/client.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { TimesheetsService } from './timesheets.service.js';

const ID = '00000000-0000-4000-8000-0000000000a1';
const DEPLOYMENT = '00000000-0000-4000-8000-0000000000b1';
const CLIENT = '00000000-0000-4000-8000-0000000000c1';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'BOSS' as const,
};
const PDF = Buffer.from('%PDF-1.7\nDeepa\n%%EOF\n');
const file = (over: Record<string, unknown> = {}) => ({
  originalname: 'approval.pdf',
  size: PDF.length,
  buffer: PDF,
  ...over,
});

/** Today is 5 Nov 2026 (India), so October is over and November has begun. */
const NOW = new Date('2026-11-05T06:00:00Z');

function sheetRow(
  over: {
    status?: TimesheetStatus;
    month?: string;
    startsOn?: string;
    endsOn?: string | null;
  } = {},
) {
  return {
    status: over.status ?? 'DRAFT',
    month: new Date(`${over.month ?? '2026-10'}-01T00:00:00Z`),
    deployment: {
      clientId: CLIENT,
      startsOn: new Date(`${over.startsOn ?? '2026-10-01'}T00:00:00Z`),
      endsOn: over.endsOn ? new Date(`${over.endsOn}T00:00:00Z`) : null,
    },
  };
}

function setup(row: ReturnType<typeof sheetRow> | null = sheetRow()) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    employeeDeployment: {
      findFirst: vi.fn().mockResolvedValue({
        id: DEPLOYMENT,
        clientId: CLIENT,
        startsOn: new Date('2026-10-01T00:00:00Z'),
        endsOn: null,
      }),
    },
    deploymentTimesheet: {
      findFirst: vi.fn().mockResolvedValue(row),
      create: vi.fn().mockResolvedValue({ id: ID }),
      update: vi.fn().mockResolvedValue({}),
    },
    deploymentTimesheetDay: {
      count: vi.fn().mockResolvedValue(31),
      upsert: vi.fn().mockResolvedValue({}),
    },
    deploymentTimesheetChange: { create: vi.fn().mockResolvedValue({}) },
    deploymentTimesheetEvidence: {
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue({
        id: ID,
        fileName: 'approval.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
        createdAt: new Date(),
      }),
    },
  };
  const prisma = {
    ...db,
    $transaction: vi.fn((fn: (tx: typeof db) => unknown) => fn(db)),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('key.pdf'),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
  };
  const service = new TimesheetsService(
    prisma as unknown as PrismaService,
    storage as unknown as FileStorageService,
    { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
  );
  // `create` and the writes end by reading the sheet back; the guards under test throw before that.
  vi.spyOn(service, 'get').mockResolvedValue({} as never);
  return { db, prisma, storage, service };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('create', () => {
  it('refuses a month that has not begun', async () => {
    const { service } = setup();
    await expect(
      service.create(caller, { deploymentId: DEPLOYMENT, month: '2026-12' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a month the deployment does not run', async () => {
    const { service } = setup();
    await expect(
      service.create(caller, { deploymentId: DEPLOYMENT, month: '2026-09' }),
    ).rejects.toThrow('does not run');
  });

  it('is 404 when the deployment is not visible', async () => {
    const { service, db } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(null);
    await expect(
      service.create(caller, { deploymentId: DEPLOYMENT, month: '2026-10' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('starts a draft for a past month with a change row', async () => {
    const { service, db } = setup();
    await service.create(caller, {
      deploymentId: DEPLOYMENT,
      month: '2026-10',
    });
    expect(db.deploymentTimesheet.create).toHaveBeenCalledOnce();
  });
});

describe('saveDays', () => {
  const save = (
    service: TimesheetsService,
    days: { day: string; status: 'PRESENT' | 'HOLIDAY' }[],
  ) => service.saveDays(caller, ID, { days });

  it('is 404 when the timesheet is not in scope', async () => {
    const { service } = setup(null);
    await expect(
      save(service, [{ day: '2026-10-01', status: 'PRESENT' }]),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each<TimesheetStatus>(['VERIFIED', 'CLIENT_APPROVED'])(
    'refuses a %s timesheet (NOT_DRAFT)',
    async (status) => {
      const { service } = setup(sheetRow({ status }));
      await expect(
        save(service, [{ day: '2026-10-01', status: 'PRESENT' }]),
      ).rejects.toThrow('Only a draft');
    },
  );

  it('refuses a day outside the deployment dates', async () => {
    const { service } = setup(sheetRow({ startsOn: '2026-10-10' }));
    await expect(
      save(service, [{ day: '2026-10-09', status: 'PRESENT' }]),
    ).rejects.toThrow('outside');
  });

  it('refuses a worked day that has not come, and allows a planned holiday', async () => {
    const row = sheetRow({ month: '2026-11', startsOn: '2026-11-01' });
    const { service, db } = setup(row);
    await expect(
      save(service, [{ day: '2026-11-20', status: 'PRESENT' }]),
    ).rejects.toThrow('has not come');
    await save(service, [{ day: '2026-11-20', status: 'HOLIDAY' }]);
    expect(db.deploymentTimesheetDay.upsert).toHaveBeenCalledOnce();
  });
});

describe('verify', () => {
  it('refuses anything but a draft', async () => {
    const { service } = setup(sheetRow({ status: 'VERIFIED' }));
    await expect(service.verify(caller, ID, {})).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('waits until every day is in the past', async () => {
    const { service } = setup(
      sheetRow({ month: '2026-11', startsOn: '2026-11-01' }),
    );
    await expect(service.verify(caller, ID, {})).rejects.toThrow('in the past');
  });

  it('counts only days the deployment runs, so stray days cannot hide a gap', async () => {
    const { service, db } = setup();
    db.deploymentTimesheetDay.count.mockResolvedValue(30);
    await expect(service.verify(caller, ID, {})).rejects.toThrow(
      '1 day is not recorded',
    );
    const where = db.deploymentTimesheetDay.count.mock.calls[0]?.[0].where;
    expect(where.day.in).toHaveLength(31);
  });

  it('verifies a complete past month and writes a change row', async () => {
    const { service, db } = setup();
    await service.verify(caller, ID, { note: 'Checked' });
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'VERIFIED' }),
      }),
    );
    expect(db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'DRAFT',
        toStatus: 'VERIFIED',
        note: 'Checked',
      }),
    });
  });
});

describe('reopen', () => {
  it.each<TimesheetStatus>(['DRAFT', 'CLIENT_APPROVED'])(
    'refuses a %s timesheet (NOT_VERIFIED)',
    async (status) => {
      const { service } = setup(sheetRow({ status }));
      await expect(
        service.reopen(caller, ID, { note: 'Wrong hours' }),
      ).rejects.toThrow('Only a verified');
    },
  );
});

describe('uploadEvidence', () => {
  it('refuses a draft before it looks at the file', async () => {
    const { service, storage } = setup();
    await expect(
      service.uploadEvidence(caller, ID, file()),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses a missing, empty or wrong-type file without storing it', async () => {
    const { service, storage } = setup(sheetRow({ status: 'VERIFIED' }));
    await expect(
      service.uploadEvidence(caller, ID, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.uploadEvidence(caller, ID, file({ size: 0 })),
    ).rejects.toThrow('empty');
    await expect(
      service.uploadEvidence(caller, ID, {
        ...file(),
        buffer: Buffer.from('plain text'),
      }),
    ).rejects.toThrow('PDF, JPG or PNG');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('stores a PDF on a verified timesheet', async () => {
    const { service, storage } = setup(sheetRow({ status: 'VERIFIED' }));
    const saved = await service.uploadEvidence(caller, ID, file());
    expect(saved.fileName).toBe('approval.pdf');
    expect(storage.write).toHaveBeenCalledWith('key.pdf', PDF);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('refuses a sixth file and removes the stored file', async () => {
    const { service, db, storage } = setup(sheetRow({ status: 'VERIFIED' }));
    db.deploymentTimesheetEvidence.count.mockResolvedValue(5);
    await expect(service.uploadEvidence(caller, ID, file())).rejects.toThrow(
      'at most 5',
    );
    expect(storage.remove).toHaveBeenCalledWith('key.pdf');
  });

  it('removes the stored file when the row cannot be written', async () => {
    const { service, db, storage } = setup(sheetRow({ status: 'VERIFIED' }));
    db.deploymentTimesheetEvidence.create.mockRejectedValue(new Error('db'));
    await expect(service.uploadEvidence(caller, ID, file())).rejects.toThrow(
      'db',
    );
    expect(storage.remove).toHaveBeenCalledWith('key.pdf');
  });
});

describe('approve', () => {
  const approval = (approvedOn: string) => ({
    approverName: 'Deepa',
    approvedOn,
  });

  it.each<TimesheetStatus>(['DRAFT', 'CLIENT_APPROVED'])(
    'refuses a %s timesheet',
    async (status) => {
      const { service } = setup(sheetRow({ status }));
      await expect(
        service.approve(caller, ID, approval('2026-11-04')),
      ).rejects.toThrow('Only a verified');
    },
  );

  it('refuses a date after today and a date before the month', async () => {
    const { service } = setup(sheetRow({ status: 'VERIFIED' }));
    await expect(
      service.approve(caller, ID, approval('2026-11-06')),
    ).rejects.toThrow('future');
    await expect(
      service.approve(caller, ID, approval('2026-09-30')),
    ).rejects.toThrow('before the timesheet month');
  });

  it('needs evidence', async () => {
    const { service, db } = setup(sheetRow({ status: 'VERIFIED' }));
    db.deploymentTimesheetEvidence.count.mockResolvedValue(0);
    await expect(
      service.approve(caller, ID, approval('2026-11-05')),
    ).rejects.toThrow('Attach the client approval');
  });

  it('records the approval and a change row', async () => {
    const { service, db } = setup(sheetRow({ status: 'VERIFIED' }));
    await service.approve(caller, ID, approval('2026-11-05'));
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'CLIENT_APPROVED',
          approverName: 'Deepa',
          clientApprovedById: caller.id,
        }),
      }),
    );
    expect(db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'VERIFIED',
        toStatus: 'CLIENT_APPROVED',
      }),
    });
  });
});

// ---- Deeper coverage: reads, scope, dates, money-free rules and cleanup ----

const D = (day: string) => new Date(`${day}T00:00:00.000Z`);
const unique = () =>
  new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });
const person = { id: 'p1', name: 'Deepa' };
const clientRef = { id: CLIENT, code: 'CL-1', name: 'Deepa Client' };

function headRow(
  over: {
    id?: string;
    month?: string;
    startsOn?: string;
    endsOn?: string | null;
  } = {},
) {
  return {
    id: over.id ?? ID,
    month: D(`${over.month ?? '2026-10'}-01`),
    status: 'DRAFT' as TimesheetStatus,
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
    deployment: {
      id: DEPLOYMENT,
      site: 'Head office',
      branch: 'Pune',
      startsOn: D(over.startsOn ?? '2026-10-01'),
      endsOn: over.endsOn ? D(over.endsOn) : null,
      user: person,
      client: clientRef,
    },
  };
}

function detailRow(over: Record<string, unknown> = {}) {
  return {
    ...headRow(),
    verifiedAt: null,
    verifiedBy: null,
    approverName: null,
    approvedOn: null,
    approvedNote: null,
    clientApprovedAt: null,
    clientApprovedBy: null,
    days: [],
    evidence: [],
    changes: [],
    ...over,
  };
}

function full(row: ReturnType<typeof sheetRow> | null = sheetRow()) {
  const base = setup(row);
  const extra = {
    deploymentTimesheet: {
      ...base.db.deploymentTimesheet,
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    deploymentTimesheetDay: {
      ...base.db.deploymentTimesheetDay,
      groupBy: vi.fn().mockResolvedValue([]),
    },
    deploymentTimesheetEvidence: {
      ...base.db.deploymentTimesheetEvidence,
      findFirst: vi.fn().mockResolvedValue(null),
    },
    employeeDeployment: {
      ...base.db.employeeDeployment,
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    invoice: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const db = { ...base.db, ...extra };
  const prisma = {
    ...db,
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof db) => unknown)(db),
    ),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new TimesheetsService(
    prisma as unknown as PrismaService,
    base.storage as unknown as FileStorageService,
    limits as never,
  );
  vi.spyOn(service, 'get').mockResolvedValue({} as never);
  return { ...base, db, prisma, service, limits };
}

/** Same as `full` but with the real `get`, so a read-back is a real read. */
function realGet(row: ReturnType<typeof sheetRow> | null = sheetRow()) {
  const s = full(row);
  const service = new TimesheetsService(
    s.prisma as unknown as PrismaService,
    s.storage as unknown as FileStorageService,
    s.limits as never,
  );
  return { ...s, service };
}

const listQuery = (over: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as never;

describe('list', () => {
  it('scopes to the caller and ignores filters that are absent', async () => {
    const { service, db } = full();
    await service.list(caller, listQuery());
    expect(db.deploymentTimesheet.findMany).toHaveBeenCalledWith({
      where: { AND: [deploymentTimesheetScope(caller), {}, {}, {}, {}, {}] },
      select: expect.any(Object),
      orderBy: [
        { month: 'desc' },
        { deployment: { user: { name: 'asc' } } },
        { id: 'asc' },
      ],
      skip: 0,
      take: 20,
    });
  });

  it('applies month, client, deployment, status and search, and counts with the same where', async () => {
    const { service, db } = full();
    await service.list(
      caller,
      listQuery({
        month: '2026-10',
        clientId: CLIENT,
        deploymentId: DEPLOYMENT,
        status: 'VERIFIED',
        q: 'pune',
        page: 2,
        pageSize: 5,
      }),
    );
    const where = {
      AND: [
        deploymentTimesheetScope(caller),
        { month: toDbDate('2026-10-01') },
        { deployment: { clientId: CLIENT } },
        { deploymentId: DEPLOYMENT },
        { status: 'VERIFIED' },
        {
          deployment: {
            OR: [
              { user: { name: { contains: 'pune', mode: 'insensitive' } } },
              { site: { contains: 'pune', mode: 'insensitive' } },
            ],
          },
        },
      ],
    };
    const args = db.deploymentTimesheet.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual(where);
    expect(args.skip).toBe(5);
    expect(args.take).toBe(5);
    expect(db.deploymentTimesheet.count).toHaveBeenCalledWith({ where });
  });

  it('a Manager list is scoped to the clients they run', async () => {
    const { service, db } = full();
    const manager = { ...caller, role: 'MANAGER' as const };
    await service.list(manager, listQuery());
    expect(
      db.deploymentTimesheet.findMany.mock.calls[0]?.[0].where.AND[0],
    ).toEqual({ deployment: { client: { managerId: manager.id } } });
  });

  it('attaches per-status counts to each row; a row without counts shows zeros and its gap', async () => {
    const { service, db } = full();
    db.deploymentTimesheet.findMany.mockResolvedValue([
      headRow({ id: 'A' }),
      headRow({ id: 'B' }),
    ]);
    db.deploymentTimesheet.count.mockResolvedValue(2);
    db.deploymentTimesheetDay.groupBy.mockResolvedValue([
      {
        timesheetId: 'A',
        status: 'PRESENT',
        _count: { _all: 20 },
        _sum: { workedMinutes: 9600 },
      },
      {
        timesheetId: 'A',
        status: 'ABSENT',
        _count: { _all: 2 },
        _sum: { workedMinutes: null },
      },
    ]);
    const out = await service.list(caller, listQuery());
    expect(out.items[0]?.summary).toEqual({
      present: 20,
      halfDays: 0,
      absent: 2,
      leave: 0,
      holiday: 0,
      weekOff: 0,
      workedMinutes: 9600,
      missing: 9,
    });
    expect(out.items[1]?.summary).toMatchObject({
      present: 0,
      workedMinutes: 0,
      missing: 31,
    });
    expect(out.items[0]).toMatchObject({
      month: '2026-10',
      deployment: { startsOn: '2026-10-01', endsOn: null },
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    expect(db.deploymentTimesheetDay.groupBy.mock.calls[0]?.[0].where).toEqual({
      OR: [
        {
          timesheetId: 'A',
          day: { gte: D('2026-10-01'), lte: D('2026-10-31') },
        },
        {
          timesheetId: 'B',
          day: { gte: D('2026-10-01'), lte: D('2026-10-31') },
        },
      ],
    });
    expect(out.total).toBe(2);
  });

  it('with no rows it skips the day-count query', async () => {
    const { service, db } = full();
    const out = await service.list(caller, listQuery());
    expect(out.items).toEqual([]);
    expect(db.deploymentTimesheetDay.groupBy).not.toHaveBeenCalled();
  });

  it('a deployment that does not run in the month has no window and no missing days', async () => {
    const { service, db } = full();
    db.deploymentTimesheet.findMany.mockResolvedValue([
      headRow({ startsOn: '2026-12-01' }),
    ]);
    const out = await service.list(caller, listQuery());
    expect(db.deploymentTimesheetDay.groupBy).not.toHaveBeenCalled();
    expect(out.items[0]?.summary.missing).toBe(0);
  });

  it('cuts the window to the deployment dates (a mid-month start and end)', async () => {
    const { service, db } = full();
    db.deploymentTimesheet.findMany.mockResolvedValue([
      headRow({ startsOn: '2026-10-10', endsOn: '2026-10-19' }),
    ]);
    const out = await service.list(caller, listQuery());
    expect(out.items[0]?.summary.missing).toBe(10);
    expect(db.deploymentTimesheetDay.groupBy.mock.calls[0]?.[0].where).toEqual({
      OR: [
        {
          timesheetId: ID,
          day: { gte: D('2026-10-10'), lte: D('2026-10-19') },
        },
      ],
    });
  });
});

describe('get', () => {
  it('404s outside the scope and looks the row up with the scope', async () => {
    const { service, db } = realGet();
    db.deploymentTimesheet.findFirst.mockResolvedValue(null);
    await expect(service.get(caller, ID)).rejects.toThrow(
      new NotFoundException('This timesheet was not found.'),
    );
    expect(db.deploymentTimesheet.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: ID }, deploymentTimesheetScope(caller)],
    });
  });

  it('keeps only days inside the deployment window and totals them', async () => {
    const { service, db } = realGet();
    db.deploymentTimesheet.findFirst.mockResolvedValue(
      detailRow({
        deployment: {
          ...headRow().deployment,
          startsOn: D('2026-10-10'),
          endsOn: D('2026-10-12'),
        },
        days: [
          {
            day: D('2026-10-09'),
            status: 'PRESENT',
            workedMinutes: 480,
            note: null,
          },
          {
            day: D('2026-10-10'),
            status: 'PRESENT',
            workedMinutes: 480,
            note: null,
          },
          {
            day: D('2026-10-11'),
            status: 'HALF_DAY',
            workedMinutes: null,
            note: 'x',
          },
          {
            day: D('2026-10-13'),
            status: 'ABSENT',
            workedMinutes: null,
            note: null,
          },
          {
            day: D('2026-11-01'),
            status: 'PRESENT',
            workedMinutes: 60,
            note: null,
          },
        ],
      }),
    );
    const out = await service.get(caller, ID);
    expect(out.days.map((d) => d.day)).toEqual(['2026-10-10', '2026-10-11']);
    expect(out.summary).toMatchObject({
      present: 1,
      halfDays: 1,
      absent: 0,
      workedMinutes: 480,
      missing: 1,
    });
  });

  it('shows verification and approval only when every field is present', async () => {
    const approvalFields = {
      approverName: 'Deepa Client',
      approvedOn: D('2026-11-02'),
      approvedNote: 'ok',
      clientApprovedAt: new Date('2026-11-03T05:00:00.000Z'),
      clientApprovedBy: person,
    };
    const { service, db } = realGet();
    db.deploymentTimesheet.findFirst.mockResolvedValue(
      detailRow({
        verifiedAt: new Date('2026-11-01T05:00:00.000Z'),
        verifiedBy: person,
        ...approvalFields,
      }),
    );
    const full1 = await service.get(caller, ID);
    expect(full1.verification).toEqual({
      at: '2026-11-01T05:00:00.000Z',
      by: person,
    });
    expect(full1.approval).toEqual({
      approverName: 'Deepa Client',
      approvedOn: '2026-11-02',
      note: 'ok',
      recordedAt: '2026-11-03T05:00:00.000Z',
      recordedBy: person,
    });

    for (const missingKey of Object.keys(approvalFields).filter(
      (k) => k !== 'approvedNote',
    )) {
      db.deploymentTimesheet.findFirst.mockResolvedValue(
        detailRow({ ...approvalFields, [missingKey]: null }),
      );
      expect((await service.get(caller, ID)).approval).toBeNull();
    }
    db.deploymentTimesheet.findFirst.mockResolvedValue(
      detailRow({ verifiedAt: new Date(), verifiedBy: null }),
    );
    expect((await service.get(caller, ID)).verification).toBeNull();
  });

  it('maps evidence and change times to ISO strings', async () => {
    const { service, db } = realGet();
    db.deploymentTimesheet.findFirst.mockResolvedValue(
      detailRow({
        evidence: [
          {
            id: 'e1',
            fileName: 'a.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 1,
            createdAt: new Date('2026-11-01T00:00:00.000Z'),
          },
        ],
        changes: [
          {
            fromStatus: null,
            toStatus: 'DRAFT',
            note: null,
            createdAt: new Date('2026-10-31T00:00:00.000Z'),
            changedBy: person,
          },
        ],
      }),
    );
    const out = await service.get(caller, ID);
    expect(out.evidence[0]?.createdAt).toBe('2026-11-01T00:00:00.000Z');
    expect(out.changes[0]?.createdAt).toBe('2026-10-31T00:00:00.000Z');
  });
});

describe('missing', () => {
  const q = (over: Record<string, unknown> = {}) =>
    ({ month: '2026-11', page: 1, pageSize: 20, ...over }) as never;

  it('refuses a month that has not begun and accepts the current India month', async () => {
    const { service, db } = full();
    await expect(
      service.missing(caller, q({ month: '2026-12' })),
    ).rejects.toThrow(
      new BadRequestException('Choose a month that has begun.'),
    );
    expect(db.employeeDeployment.findMany).not.toHaveBeenCalled();
    await expect(service.missing(caller, q())).resolves.toBeDefined();
  });

  it('the India month decides: 31 Oct 20:00 UTC is already November', async () => {
    vi.setSystemTime(new Date('2026-10-31T20:00:00Z'));
    const { service } = full();
    await expect(service.missing(caller, q())).resolves.toBeDefined();
    vi.setSystemTime(new Date('2026-10-31T10:00:00Z'));
    await expect(service.missing(caller, q())).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('selects deployments running in the month that lack an approved sheet, in scope', async () => {
    const { service, db } = full();
    await service.missing(
      caller,
      q({ clientId: CLIENT, q: 'pune', page: 2, pageSize: 5 }),
    );
    const month = D('2026-11-01');
    const where = {
      AND: [
        employeeDeploymentScope(caller),
        { client: { archivedAt: null } },
        { startsOn: { lte: D('2026-11-30') } },
        { OR: [{ endsOn: null }, { endsOn: { gte: month } }] },
        { timesheets: { none: { month, status: 'CLIENT_APPROVED' } } },
        { clientId: CLIENT },
        {
          OR: [
            { user: { name: { contains: 'pune', mode: 'insensitive' } } },
            { site: { contains: 'pune', mode: 'insensitive' } },
          ],
        },
      ],
    };
    const args = db.employeeDeployment.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual(where);
    expect(args.skip).toBe(5);
    expect(args.take).toBe(5);
    expect(args.orderBy).toEqual([
      { client: { name: 'asc' } },
      { user: { name: 'asc' } },
      { id: 'asc' },
    ]);
    expect(args.select.timesheets).toEqual({
      where: { month },
      select: { id: true, status: true },
    });
    expect(db.employeeDeployment.count).toHaveBeenCalledWith({ where });
  });

  it('adds no client or search filter when none is given', async () => {
    const { service, db } = full();
    await service.missing(caller, q());
    expect(
      db.employeeDeployment.findMany.mock.calls[0]?.[0].where.AND.slice(5),
    ).toEqual([{}, {}]);
  });

  it('maps the state: no sheet NONE, draft DRAFT, verified VERIFIED', async () => {
    const { service, db } = full();
    const dep = (id: string, endsOn: Date | null, timesheets: unknown[]) => ({
      id,
      site: 'Head office',
      branch: null,
      startsOn: D('2026-10-01'),
      endsOn,
      user: person,
      client: clientRef,
      timesheets,
    });
    db.employeeDeployment.findMany.mockResolvedValue([
      dep('d1', null, []),
      dep('d2', D('2026-11-20'), [{ id: 't2', status: 'DRAFT' }]),
      dep('d3', null, [{ id: 't3', status: 'VERIFIED' }]),
    ]);
    db.employeeDeployment.count.mockResolvedValue(3);
    const out = await service.missing(caller, q());
    expect(out.items.map((i) => [i.state, i.timesheetId])).toEqual([
      ['NONE', null],
      ['DRAFT', 't2'],
      ['VERIFIED', 't3'],
    ]);
    expect(out.items[0]?.deployment).toEqual({
      id: 'd1',
      site: 'Head office',
      branch: null,
      startsOn: '2026-10-01',
      endsOn: null,
    });
    expect(out.items[1]?.deployment.endsOn).toBe('2026-11-20');
    expect(out.total).toBe(3);
  });
});

describe('create (more)', () => {
  const dto = { deploymentId: DEPLOYMENT, month: '2026-10' };

  it('locks the client and writes the draft with its first change row', async () => {
    const { service, db } = setup();
    await service.create(caller, dto);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.deploymentTimesheet.create).toHaveBeenCalledWith({
      data: {
        deploymentId: DEPLOYMENT,
        month: D('2026-10-01'),
        createdById: caller.id,
        changes: {
          create: {
            fromStatus: null,
            toStatus: 'DRAFT',
            changedById: caller.id,
          },
        },
      },
      select: { id: true },
    });
  });

  it('looks the deployment up through the scope and the active-client rule', async () => {
    const { service, db } = setup();
    await service.create(caller, dto);
    expect(db.employeeDeployment.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { id: DEPLOYMENT },
        { client: { archivedAt: null } },
        employeeDeploymentScope(caller),
      ],
    });
  });

  it('404s for a deployment of an archived or out-of-scope client', async () => {
    const { service, db } = setup();
    db.employeeDeployment.findFirst.mockResolvedValue(null);
    await expect(service.create(caller, dto)).rejects.toThrow(
      new NotFoundException('This deployment was not found.'),
    );
  });

  it('accepts the current month and refuses next month', async () => {
    const ok = setup();
    ok.db.employeeDeployment.findFirst.mockResolvedValue({
      id: DEPLOYMENT,
      clientId: CLIENT,
      startsOn: D('2026-10-01'),
      endsOn: null,
    });
    await ok.service.create(caller, { ...dto, month: '2026-11' });
    expect(ok.db.deploymentTimesheet.create).toHaveBeenCalledTimes(1);
    const next = setup();
    await expect(
      next.service.create(caller, { ...dto, month: '2026-12' }),
    ).rejects.toThrow(
      new BadRequestException(
        'A timesheet cannot start for a month that has not begun.',
      ),
    );
  });

  it('maps a duplicate month to 409 and rethrows other errors', async () => {
    const dup = setup();
    dup.db.deploymentTimesheet.create.mockRejectedValue(unique());
    await expect(dup.service.create(caller, dto)).rejects.toThrow(
      new ConflictException(
        'This deployment already has a timesheet for that month.',
      ),
    );
    const other = setup();
    const boom = new Error('boom');
    other.db.deploymentTimesheet.create.mockRejectedValue(boom);
    await expect(other.service.create(caller, dto)).rejects.toBe(boom);
  });

  it('a Manager looks the deployment up with their own client scope', async () => {
    const { service, db } = setup();
    const manager = { ...caller, role: 'MANAGER' as const };
    await service.create(manager, dto);
    expect(
      db.employeeDeployment.findFirst.mock.calls[0]?.[0].where.AND[2],
    ).toEqual({ client: { managerId: manager.id } });
  });
});

describe('saveDays (more)', () => {
  type DayIn = {
    day: string;
    status: TimesheetDayStatus;
    workedMinutes?: number | null;
    note?: string | null;
  };
  const save = (service: TimesheetsService, days: DayIn[]) =>
    service.saveDays(caller, ID, { days } as never);

  it('refuses a day listed twice', async () => {
    const { service, db } = setup();
    await expect(
      save(service, [
        { day: '2026-10-05', status: 'PRESENT' },
        { day: '2026-10-05', status: 'ABSENT' },
      ]),
    ).rejects.toThrow(new BadRequestException('2026-10-05 is listed twice.'));
    expect(db.deploymentTimesheetDay.upsert).not.toHaveBeenCalled();
  });

  it.each<TimesheetDayStatus>(['ABSENT', 'HOLIDAY', 'WEEK_OFF', 'LEAVE'])(
    'refuses worked minutes on %s',
    async (status) => {
      const { service, db } = setup();
      await expect(
        save(service, [{ day: '2026-10-05', status, workedMinutes: 300 }]),
      ).rejects.toThrow(
        new BadRequestException(
          '2026-10-05: worked hours only go with Present or Half day.',
        ),
      );
      expect(db.deploymentTimesheetDay.upsert).not.toHaveBeenCalled();
    },
  );

  it('stores minutes on Present and Half day, and null when none are given', async () => {
    const { service, db } = setup();
    await save(service, [
      { day: '2026-10-05', status: 'PRESENT', workedMinutes: 480 },
      { day: '2026-10-06', status: 'HALF_DAY', workedMinutes: 240 },
      { day: '2026-10-07', status: 'PRESENT' },
      { day: '2026-10-08', status: 'PRESENT', workedMinutes: 0 },
    ]);
    const data = db.deploymentTimesheetDay.upsert.mock.calls.map(
      (c) => c[0].create.workedMinutes,
    );
    expect(data).toEqual([480, 240, null, 0]);
  });

  it('checks every day before writing any', async () => {
    const { service, db } = setup();
    await expect(
      save(service, [
        { day: '2026-10-05', status: 'PRESENT' },
        { day: '2026-09-30', status: 'PRESENT' },
      ]),
    ).rejects.toThrow('outside');
    expect(db.deploymentTimesheetDay.upsert).not.toHaveBeenCalled();
    expect(db.deploymentTimesheet.update).not.toHaveBeenCalled();
  });

  it('a future day takes Holiday and Week off only; today takes anything', async () => {
    const row = sheetRow({ month: '2026-11', startsOn: '2026-11-01' });
    const ok = setup(row);
    await save(ok.service, [
      { day: '2026-11-05', status: 'PRESENT' },
      { day: '2026-11-06', status: 'HOLIDAY' },
      { day: '2026-11-07', status: 'WEEK_OFF' },
    ]);
    expect(ok.db.deploymentTimesheetDay.upsert).toHaveBeenCalledTimes(3);
    for (const status of ['ABSENT', 'LEAVE', 'HALF_DAY'] as const) {
      const bad = setup(row);
      await expect(
        save(bad.service, [{ day: '2026-11-06', status }]),
      ).rejects.toThrow(
        '2026-11-06: Only Holiday and Week off can be recorded for a day that has not come yet.',
      );
    }
  });

  it('upserts each day on the composite key, then touches the sheet', async () => {
    const { service, db } = setup();
    await save(service, [
      {
        day: '2026-10-05',
        status: 'PRESENT',
        workedMinutes: 480,
        note: 'on site',
      },
    ]);
    expect(db.deploymentTimesheetDay.upsert).toHaveBeenCalledWith({
      where: { timesheetId_day: { timesheetId: ID, day: D('2026-10-05') } },
      create: {
        timesheetId: ID,
        day: D('2026-10-05'),
        status: 'PRESENT',
        workedMinutes: 480,
        note: 'on site',
      },
      update: { status: 'PRESENT', workedMinutes: 480, note: 'on site' },
    });
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {},
    });
    expect(service.get).toHaveBeenCalledWith(caller, ID);
  });

  it('stores a null note when none is given', async () => {
    const { service, db } = setup();
    await save(service, [{ day: '2026-10-05', status: 'HOLIDAY' }]);
    expect(
      db.deploymentTimesheetDay.upsert.mock.calls[0]?.[0].update.note,
    ).toBeNull();
  });

  it('refuses a day after the deployment ended', async () => {
    const { service } = setup(sheetRow({ endsOn: '2026-10-10' }));
    await expect(
      save(service, [{ day: '2026-10-11', status: 'PRESENT' }]),
    ).rejects.toThrow(
      "2026-10-11 is outside this month or the deployment's dates.",
    );
  });
});

describe('verify (more)', () => {
  it('locks the client first and looks the sheet up in scope on an active client', async () => {
    const { service, db } = setup();
    await service.verify(caller, ID, {});
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.deploymentTimesheet.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { id: ID },
        { deployment: { client: { archivedAt: null } } },
        deploymentTimesheetScope(caller),
      ],
    });
  });

  it('404s outside the scope without a transaction', async () => {
    const { service, prisma } = setup(null);
    await expect(service.verify(caller, ID, {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('a window that ends yesterday passes the past check; today does not', async () => {
    const ok = setup(
      sheetRow({
        month: '2026-11',
        startsOn: '2026-11-01',
        endsOn: '2026-11-04',
      }),
    );
    ok.db.deploymentTimesheetDay.count.mockResolvedValue(4);
    await ok.service.verify(caller, ID, {});
    expect(ok.db.deploymentTimesheet.update).toHaveBeenCalledTimes(1);

    const bad = setup(
      sheetRow({
        month: '2026-11',
        startsOn: '2026-11-01',
        endsOn: '2026-11-05',
      }),
    );
    await expect(bad.service.verify(caller, ID, {})).rejects.toThrow(
      'Every day must be in the past before you verify. Try again after the last day.',
    );
    expect(bad.db.deploymentTimesheetDay.count).not.toHaveBeenCalled();
  });

  it('says one missing day in the singular and several in the plural', async () => {
    const one = setup();
    one.db.deploymentTimesheetDay.count.mockResolvedValue(30);
    await expect(one.service.verify(caller, ID, {})).rejects.toThrow(
      new ConflictException(
        '1 day is not recorded yet. Record every day before you verify.',
      ),
    );
    const many = setup();
    many.db.deploymentTimesheetDay.count.mockResolvedValue(28);
    await expect(many.service.verify(caller, ID, {})).rejects.toThrow(
      new ConflictException(
        '3 days are not recorded yet. Record every day before you verify.',
      ),
    );
    expect(
      many.db.deploymentTimesheetDay.count.mock.calls[0]?.[0].where.timesheetId,
    ).toBe(ID);
  });

  it('writes VERIFIED with the time and the caller, and a null note when none is given', async () => {
    const { service, db } = setup();
    await service.verify(caller, ID, {});
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { status: 'VERIFIED', verifiedAt: NOW, verifiedById: caller.id },
    });
    expect(db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: {
        timesheetId: ID,
        fromStatus: 'DRAFT',
        toStatus: 'VERIFIED',
        changedById: caller.id,
        note: null,
      },
    });
  });
});

describe('reopen (more)', () => {
  it('moves a verified sheet back to draft and clears the verification', async () => {
    const { service, db } = setup(sheetRow({ status: 'VERIFIED' }));
    await service.reopen(caller, ID, { note: 'Wrong hours' });
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { status: 'DRAFT', verifiedAt: null, verifiedById: null },
    });
    expect(db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: {
        timesheetId: ID,
        fromStatus: 'VERIFIED',
        toStatus: 'DRAFT',
        changedById: caller.id,
        note: 'Wrong hours',
      },
    });
    expect(service.get).toHaveBeenCalledWith(caller, ID);
  });

  it('404s outside the scope without a transaction', async () => {
    const { service, prisma } = setup(null);
    await expect(service.reopen(caller, ID, { note: 'x' })).rejects.toThrow(
      new NotFoundException('This timesheet was not found.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('uploadEvidence (more)', () => {
  it('404s out of scope before looking at the file', async () => {
    const { service, storage } = setup(null);
    await expect(
      service.uploadEvidence(caller, ID, file()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('takes a file of exactly the cap and refuses one byte more', async () => {
    const ok = setup(sheetRow({ status: 'VERIFIED' }));
    await ok.service.uploadEvidence(
      caller,
      ID,
      file({ size: EMPLOYEE_DOCUMENT_MAX_BYTES }),
    );
    expect(ok.storage.write).toHaveBeenCalledTimes(1);

    const big = setup(sheetRow({ status: 'VERIFIED' }));
    await expect(
      big.service.uploadEvidence(
        caller,
        ID,
        file({ size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 }),
      ),
    ).rejects.toThrow(new BadRequestException(DOCUMENT_TOO_LARGE));
    expect(big.storage.write).not.toHaveBeenCalled();
  });

  it('writes the row with approval naming and checks the agency storage quota inside the transaction', async () => {
    const { db, storage } = setup(sheetRow({ status: 'VERIFIED' }));
    const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
    const own = new TimesheetsService(
      {
        ...db,
        $transaction: (fn: (t: typeof db) => unknown) => fn(db),
      } as never,
      storage as never,
      limits as never,
    );
    const out = await own.uploadEvidence(
      caller,
      ID,
      file({ originalname: 'C:\\scans\\Signed copy.pdf' }),
    );
    expect(storage.newKey).toHaveBeenCalledWith('.pdf');
    expect(limits.assertWithin).toHaveBeenCalledWith(
      db,
      caller.agencyId,
      'STORAGE_BYTES',
      PDF.length,
    );
    expect(db.deploymentTimesheetEvidence.create).toHaveBeenCalledWith({
      data: {
        timesheetId: ID,
        key: 'key.pdf',
        fileName: 'Signed copy.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
        uploadedById: caller.id,
      },
      select: expect.any(Object),
    });
    expect(typeof out.createdAt).toBe('string');
  });

  it('removes the stored file when the quota refuses and rethrows the same error', async () => {
    const { db, storage } = setup(sheetRow({ status: 'VERIFIED' }));
    const quota = new Error('quota');
    const limits = { assertWithin: vi.fn().mockRejectedValue(quota) };
    const own = new TimesheetsService(
      {
        ...db,
        $transaction: (fn: (t: typeof db) => unknown) => fn(db),
      } as never,
      storage as never,
      limits as never,
    );
    await expect(own.uploadEvidence(caller, ID, file())).rejects.toBe(quota);
    expect(storage.remove).toHaveBeenCalledWith('key.pdf');
    expect(db.deploymentTimesheetEvidence.create).not.toHaveBeenCalled();
  });

  it('a failing cleanup does not hide the real error', async () => {
    const { service, db, storage } = setup(sheetRow({ status: 'VERIFIED' }));
    db.deploymentTimesheetEvidence.count.mockResolvedValue(5);
    storage.remove.mockRejectedValue(new Error('disk'));
    await expect(
      service.uploadEvidence(caller, ID, file()),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('downloadEvidence', () => {
  const row = {
    id: 'e1',
    key: 'k.pdf',
    fileName: 'approval.pdf',
    mimeType: 'application/pdf',
  };

  it('404s when the file is on another timesheet or out of scope, without reading storage', async () => {
    const { service, db, storage } = full();
    await expect(service.downloadEvidence(caller, ID, 'e1')).rejects.toThrow(
      new NotFoundException('This file was not found.'),
    );
    expect(db.deploymentTimesheetEvidence.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'e1',
        timesheetId: ID,
        timesheet: deploymentTimesheetScope(caller),
      },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('answers a server error for a stored type it does not know', async () => {
    const { service, db, storage } = full();
    db.deploymentTimesheetEvidence.findFirst.mockResolvedValue({
      ...row,
      mimeType: 'text/html',
    });
    await expect(service.downloadEvidence(caller, ID, 'e1')).rejects.toThrow(
      'Timesheet evidence e1 has an unknown type.',
    );
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('404s when the stored bytes are gone', async () => {
    const { service, db, storage } = full();
    db.deploymentTimesheetEvidence.findFirst.mockResolvedValue(row);
    storage.read.mockResolvedValue(null);
    await expect(
      service.downloadEvidence(caller, ID, 'e1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns the stream with its metadata', async () => {
    const { service, db, storage } = full();
    const stream = {} as never;
    db.deploymentTimesheetEvidence.findFirst.mockResolvedValue(row);
    storage.read.mockResolvedValue({ stream, size: 2048 });
    await expect(service.downloadEvidence(caller, ID, 'e1')).resolves.toEqual({
      stream,
      fileName: 'approval.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    });
    expect(storage.read).toHaveBeenCalledWith('k.pdf');
  });
});

describe('approve (more)', () => {
  const verified = () => setup(sheetRow({ status: 'VERIFIED' }));

  it('accepts the first day of the timesheet month and today', async () => {
    const { service, db } = verified();
    await service.approve(caller, ID, {
      approverName: 'Deepa',
      approvedOn: '2026-10-01',
    });
    await service.approve(caller, ID, {
      approverName: 'Deepa',
      approvedOn: '2026-11-05',
    });
    expect(db.deploymentTimesheet.update).toHaveBeenCalledTimes(2);
  });

  it('the India day decides: 20:00 UTC on 5 Nov is already 6 Nov', async () => {
    vi.setSystemTime(new Date('2026-11-05T20:00:00Z'));
    const { service } = verified();
    await expect(
      service.approve(caller, ID, {
        approverName: 'Deepa',
        approvedOn: '2026-11-06',
      }),
    ).resolves.toBeDefined();
  });

  it('writes the approval fields and appends the note to the change row', async () => {
    const { service, db } = verified();
    await service.approve(caller, ID, {
      approverName: 'Deepa',
      approvedOn: '2026-11-04',
      note: 'Signed copy',
    });
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {
        status: 'CLIENT_APPROVED',
        approverName: 'Deepa',
        approvedOn: D('2026-11-04'),
        approvedNote: 'Signed copy',
        clientApprovedAt: NOW,
        clientApprovedById: caller.id,
      },
    });
    expect(db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: {
        timesheetId: ID,
        fromStatus: 'VERIFIED',
        toStatus: 'CLIENT_APPROVED',
        changedById: caller.id,
        note: 'Approved by Deepa on 2026-11-04. Signed copy',
      },
    });
  });

  it('leaves the note off the change row and stores null when none is given', async () => {
    const { service, db } = verified();
    await service.approve(caller, ID, {
      approverName: 'Deepa',
      approvedOn: '2026-11-04',
    });
    expect(
      db.deploymentTimesheet.update.mock.calls[0]?.[0].data.approvedNote,
    ).toBeNull();
    expect(
      db.deploymentTimesheetChange.create.mock.calls[0]?.[0].data.note,
    ).toBe('Approved by Deepa on 2026-11-04');
  });

  it('404s outside the scope', async () => {
    const { service } = setup(null);
    await expect(
      service.approve(caller, ID, {
        approverName: 'D',
        approvedOn: '2026-11-04',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('reverseApproval', () => {
  const approved = () => full(sheetRow({ status: 'CLIENT_APPROVED' }));

  it('404s outside the scope without a transaction', async () => {
    const { service, prisma } = full(null);
    await expect(
      service.reverseApproval(caller, ID, { note: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each<TimesheetStatus>(['DRAFT', 'VERIFIED'])(
    'refuses a %s timesheet before looking at invoices',
    async (status) => {
      const { service, db } = full(sheetRow({ status }));
      await expect(
        service.reverseApproval(caller, ID, { note: 'x' }),
      ).rejects.toThrow(
        new ConflictException(
          'Only a client-approved timesheet can be reversed.',
        ),
      );
      expect(db.invoice.findFirst).not.toHaveBeenCalled();
      expect(db.deploymentTimesheet.update).not.toHaveBeenCalled();
    },
  );

  it('is blocked by a live staffing invoice for the same client and month', async () => {
    const { service, db } = approved();
    db.invoice.findFirst.mockResolvedValue({ number: 'INV-0042' });
    await expect(
      service.reverseApproval(caller, ID, { note: 'x' }),
    ).rejects.toThrow(
      new ConflictException(
        'Staffing invoice INV-0042 already bills this month. Void it first, then reverse the approval.',
      ),
    );
    expect(db.invoice.findFirst).toHaveBeenCalledWith({
      where: {
        clientId: CLIENT,
        kind: 'STAFFING',
        status: 'ISSUED',
        billingMonth: D('2026-10-01'),
      },
      select: { number: true },
    });
    expect(db.deploymentTimesheet.update).not.toHaveBeenCalled();
  });

  it('clears the approval fields, keeps the evidence and writes the reversal note', async () => {
    const { service, db } = approved();
    await service.reverseApproval(caller, ID, { note: 'Hours were wrong' });
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {
        status: 'VERIFIED',
        approverName: null,
        approvedOn: null,
        approvedNote: null,
        clientApprovedAt: null,
        clientApprovedById: null,
      },
    });
    expect(db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: {
        timesheetId: ID,
        fromStatus: 'CLIENT_APPROVED',
        toStatus: 'VERIFIED',
        changedById: caller.id,
        note: 'Approval reversed: Hours were wrong',
      },
    });
    expect(db.deploymentTimesheetEvidence).not.toHaveProperty('deleteMany');
  });
});

describe('missing (more)', () => {
  const q = (over: Record<string, unknown> = {}) =>
    ({ month: '2026-11', page: 1, pageSize: 20, ...over }) as never;

  it('leaves out the deployments of archived clients, as create and the writes do', async () => {
    const { service, db } = full();
    await service.missing(caller, q());
    const where = db.employeeDeployment.findMany.mock.calls[0]?.[0].where;
    expect(where.AND).toContainEqual({ client: { archivedAt: null } });
    expect(db.employeeDeployment.count).toHaveBeenCalledWith({ where });
  });

  it('a Manager is scoped to the clients they run, and a TL gets the nothing scope', async () => {
    const manager = { ...caller, role: 'MANAGER' as const };
    const m = full();
    await m.service.missing(manager, q());
    expect(
      m.db.employeeDeployment.findMany.mock.calls[0]?.[0].where.AND[0],
    ).toEqual(employeeDeploymentScope(manager));
    const tl = { ...caller, role: 'TL' as const };
    const t = full();
    await t.service.missing(tl, q());
    expect(
      t.db.employeeDeployment.findMany.mock.calls[0]?.[0].where.AND[0],
    ).toEqual({
      client: { id: { in: [] } },
    });
  });

  it('a page past the end is empty and keeps the total', async () => {
    const { service, db } = full();
    db.employeeDeployment.count.mockResolvedValue(3);
    const out = await service.missing(caller, q({ page: 9, pageSize: 20 }));
    expect(db.employeeDeployment.findMany.mock.calls[0]?.[0]).toMatchObject({
      skip: 160,
      take: 20,
    });
    expect(out).toMatchObject({ items: [], total: 3, page: 9, pageSize: 20 });
  });
});

describe('verify (no days in the month)', () => {
  it('refuses a draft whose deployment no longer runs in the month, so nothing is verified with zero days', async () => {
    // The deployment now ends before the timesheet month began (a date edit after the sheet was made).
    const { service, db } = setup(
      sheetRow({
        month: '2026-10',
        startsOn: '2026-08-01',
        endsOn: '2026-09-30',
      }),
    );
    db.deploymentTimesheetDay.count.mockResolvedValue(0);
    await expect(service.verify(caller, ID, {})).rejects.toThrow(
      new ConflictException('This deployment does not run in that month.'),
    );
    expect(db.deploymentTimesheet.update).not.toHaveBeenCalled();
    expect(db.deploymentTimesheetChange.create).not.toHaveBeenCalled();
  });
});

describe('step guards (more)', () => {
  it('reopen refuses a draft: no update and no change row', async () => {
    const { service, db } = setup(sheetRow({ status: 'DRAFT' }));
    await expect(service.reopen(caller, ID, { note: 'x' })).rejects.toThrow(
      new ConflictException('Only a verified timesheet can take this step.'),
    );
    expect(db.deploymentTimesheet.update).not.toHaveBeenCalled();
    expect(db.deploymentTimesheetChange.create).not.toHaveBeenCalled();
  });

  it('approve refuses a draft before it counts the evidence', async () => {
    const { service, db } = setup(sheetRow({ status: 'DRAFT' }));
    await expect(
      service.approve(caller, ID, {
        approvedOn: '2026-11-04',
        approverName: 'Deepa',
      }),
    ).rejects.toThrow(
      new ConflictException('Only a verified timesheet can take this step.'),
    );
    expect(db.deploymentTimesheetEvidence.count).not.toHaveBeenCalled();
  });

  it('a voided staffing invoice does not block the reversal: the lookup asks for ISSUED only', async () => {
    const { service, db } = full(sheetRow({ status: 'CLIENT_APPROVED' }));
    db.invoice.findFirst.mockResolvedValue(null);
    await service.reverseApproval(caller, ID, { note: 'Fix' });
    expect(db.invoice.findFirst.mock.calls[0]?.[0].where).toMatchObject({
      status: 'ISSUED',
      kind: 'STAFFING',
    });
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: expect.objectContaining({ status: 'VERIFIED', approverName: null }),
    });
  });

  it.each(['ABSENT', 'HOLIDAY'] as const)(
    'saveDays refuses worked minutes on a past %s day and upserts nothing',
    async (status) => {
      const { service, db } = setup();
      await expect(
        service.saveDays(caller, ID, {
          days: [{ day: '2026-10-05', status, workedMinutes: 480 }],
        } as never),
      ).rejects.toThrow(
        new BadRequestException(
          '2026-10-05: worked hours only go with Present or Half day.',
        ),
      );
      expect(db.deploymentTimesheetDay.upsert).not.toHaveBeenCalled();
    },
  );
});
