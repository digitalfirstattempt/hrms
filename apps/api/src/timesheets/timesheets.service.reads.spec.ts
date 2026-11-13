import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import {
  deploymentTimesheetScope,
  employeeDeploymentScope,
} from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { TimesheetsService } from './timesheets.service.js';

const ID = '00000000-0000-4000-8000-0000000000a1';
const DEPLOYMENT = '00000000-0000-4000-8000-0000000000b1';
const CLIENT = '00000000-0000-4000-8000-0000000000c1';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const };

/** Today is 5 Nov 2026 (India). */
const NOW = new Date('2026-11-05T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

const PERSON = { id: 'u1', name: 'Deepa' };

function headRow(
  over: { startsOn?: string; endsOn?: string | null; month?: string } = {},
) {
  return {
    id: ID,
    month: d(`${over.month ?? '2026-10'}-01`),
    status: 'DRAFT' as const,
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    deployment: {
      id: DEPLOYMENT,
      site: 'Pune',
      branch: null,
      startsOn: d(over.startsOn ?? '2026-10-01'),
      endsOn: over.endsOn ? d(over.endsOn) : null,
      user: PERSON,
      client: { id: CLIENT, code: 1, name: 'Acme' },
    },
  };
}

function build(row: unknown = { status: 'DRAFT' }) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    employeeDeployment: {
      findFirst: vi.fn().mockResolvedValue({
        id: DEPLOYMENT,
        clientId: CLIENT,
        startsOn: d('2026-10-01'),
        endsOn: null,
      }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    deploymentTimesheet: {
      findFirst: vi.fn().mockResolvedValue(row),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: ID }),
      update: vi.fn().mockResolvedValue({}),
    },
    deploymentTimesheetDay: {
      count: vi.fn().mockResolvedValue(0),
      upsert: vi.fn().mockResolvedValue({}),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    deploymentTimesheetChange: { create: vi.fn().mockResolvedValue({}) },
    deploymentTimesheetEvidence: {
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn(),
    },
    invoice: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const prisma = {
    ...db,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: typeof db) => unknown)(db)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const storage = { read: vi.fn() };
  const service = new TimesheetsService(
    prisma as unknown as PrismaService,
    storage as unknown as FileStorageService,
    { assertWithin: vi.fn() } as never,
  );
  return { db, prisma, storage, service };
}

const query = { page: 1, pageSize: 20 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('TimesheetsService.list', () => {
  it('ANDs the caller scope with every filter and the name or site search', async () => {
    const { service, db } = build();
    await service.list(manager, {
      ...query,
      q: 'pun',
      month: '2026-10',
      clientId: CLIENT,
      deploymentId: DEPLOYMENT,
      status: 'VERIFIED',
    });
    const args = db.deploymentTimesheet.findMany.mock.calls[0]![0] as {
      where: { AND: unknown[] };
    };
    expect(args.where.AND).toEqual([
      deploymentTimesheetScope(manager),
      { month: d('2026-10-01') },
      { deployment: { clientId: CLIENT } },
      { deploymentId: DEPLOYMENT },
      { status: 'VERIFIED' },
      {
        deployment: {
          OR: [
            { user: { name: { contains: 'pun', mode: 'insensitive' } } },
            { site: { contains: 'pun', mode: 'insensitive' } },
          ],
        },
      },
    ]);
    expect(db.deploymentTimesheet.count).toHaveBeenCalledWith({
      where: args.where,
    });
  });

  it('leaves out filters that are not given', async () => {
    const { service, db } = build();
    await service.list(owner, query);
    const args = db.deploymentTimesheet.findMany.mock.calls[0]![0] as {
      where: { AND: unknown[] };
    };
    expect(args.where.AND.slice(1)).toEqual([{}, {}, {}, {}, {}]);
  });

  it('counts days inside each sheet window and reports what is still missing', async () => {
    const { service, db } = build();
    db.deploymentTimesheet.findMany.mockResolvedValue([
      headRow(),
      // a deployment that ended before the month: no window, so no counts and no groupBy entry
      headRow({ startsOn: '2026-01-01', endsOn: '2026-09-15' }),
    ]);
    db.deploymentTimesheet.count.mockResolvedValue(2);
    db.deploymentTimesheetDay.groupBy.mockResolvedValue([
      {
        timesheetId: ID,
        status: 'PRESENT',
        _count: { _all: 20 },
        _sum: { workedMinutes: 9600 },
      },
      {
        timesheetId: ID,
        status: 'HOLIDAY',
        _count: { _all: 2 },
        _sum: { workedMinutes: null },
      },
    ]);
    const page = await service.list(owner, query);
    expect(page.total).toBe(2);
    expect(page.items[0]?.summary).toMatchObject({
      present: 20,
      holiday: 2,
      workedMinutes: 9600,
      missing: 9,
    });
    expect(page.items[0]?.month).toBe('2026-10');
    expect(page.items[0]?.updatedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(page.items[1]?.summary.missing).toBe(0);
    expect(db.deploymentTimesheetDay.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            {
              timesheetId: ID,
              day: { gte: d('2026-10-01'), lte: d('2026-10-31') },
            },
          ],
        },
      }),
    );
  });

  it('does not query day counts when no sheet has a window', async () => {
    const { service, db } = build();
    await service.list(owner, query);
    expect(db.deploymentTimesheetDay.groupBy).not.toHaveBeenCalled();
  });
});

describe('TimesheetsService.missing', () => {
  it('refuses a month that has not begun', async () => {
    const { service } = build();
    await expect(
      service.missing(owner, { ...query, month: '2026-12' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('asks for deployments running in the month with no approved sheet, under the deployment scope', async () => {
    const { service, db } = build();
    await service.missing(manager, {
      ...query,
      month: '2026-10',
      clientId: CLIENT,
      q: 'dee',
    });
    const args = db.employeeDeployment.findMany.mock.calls[0]![0] as {
      where: { AND: unknown[] };
    };
    expect(args.where.AND).toEqual([
      employeeDeploymentScope(manager),
      { startsOn: { lte: d('2026-10-31') } },
      { OR: [{ endsOn: null }, { endsOn: { gte: d('2026-10-01') } }] },
      {
        timesheets: {
          none: { month: d('2026-10-01'), status: 'CLIENT_APPROVED' },
        },
      },
      { clientId: CLIENT },
      {
        OR: [
          { user: { name: { contains: 'dee', mode: 'insensitive' } } },
          { site: { contains: 'dee', mode: 'insensitive' } },
        ],
      },
    ]);
  });

  it('says NONE with no sheet and the sheet status when one is still open', async () => {
    const { service, db } = build();
    const base = {
      site: 'Pune',
      branch: null,
      startsOn: d('2026-01-01'),
      endsOn: null,
      user: PERSON,
      client: { id: CLIENT, code: 1, name: 'Acme' },
    };
    db.employeeDeployment.findMany.mockResolvedValue([
      { ...base, id: 'dep1', timesheets: [] },
      {
        ...base,
        id: 'dep2',
        endsOn: d('2026-12-31'),
        timesheets: [{ id: 'ts2', status: 'VERIFIED' }],
      },
    ]);
    db.employeeDeployment.count.mockResolvedValue(2);
    const page = await service.missing(owner, { ...query, month: '2026-10' });
    expect(page.items.map((i) => [i.state, i.timesheetId])).toEqual([
      ['NONE', null],
      ['VERIFIED', 'ts2'],
    ]);
    expect(page.items[1]?.deployment.endsOn).toBe('2026-12-31');
    expect(page.items[0]?.deployment.startsOn).toBe('2026-01-01');
    expect(page.total).toBe(2);
  });

  it('shows a client-approved sheet that slips through as NONE', async () => {
    const { service, db } = build();
    db.employeeDeployment.findMany.mockResolvedValue([
      {
        id: 'dep1',
        site: null,
        branch: null,
        startsOn: d('2026-01-01'),
        endsOn: null,
        user: PERSON,
        client: { id: CLIENT, code: 1, name: 'Acme' },
        timesheets: [{ id: 'ts1', status: 'CLIENT_APPROVED' }],
      },
    ]);
    const page = await service.missing(owner, { ...query, month: '2026-10' });
    expect(page.items[0]?.state).toBe('NONE');
  });
});

describe('TimesheetsService.get', () => {
  it('answers 404 outside the scope', async () => {
    const { service } = build(null);
    await expect(service.get(manager, ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('keeps only the days inside the deployment window and counts them by status', async () => {
    const { service } = build({
      ...headRow({ startsOn: '2026-10-05' }),
      verifiedAt: new Date('2026-11-02T00:00:00Z'),
      verifiedBy: PERSON,
      approverName: 'Client HR',
      approvedOn: d('2026-11-03'),
      approvedNote: 'ok',
      clientApprovedAt: new Date('2026-11-03T05:00:00Z'),
      clientApprovedBy: PERSON,
      days: [
        { day: d('2026-10-01'), status: 'PRESENT', workedMinutes: 480, note: null },
        { day: d('2026-10-05'), status: 'PRESENT', workedMinutes: 480, note: null },
        { day: d('2026-10-06'), status: 'PRESENT', workedMinutes: null, note: 'x' },
        { day: d('2026-10-07'), status: 'LEAVE', workedMinutes: null, note: null },
      ],
      evidence: [
        {
          id: 'e1',
          fileName: 'a.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 9,
          createdAt: new Date('2026-11-03T04:00:00Z'),
        },
      ],
      changes: [
        {
          fromStatus: null,
          toStatus: 'DRAFT',
          note: null,
          createdAt: new Date('2026-11-01T00:00:00Z'),
          changedBy: PERSON,
        },
      ],
    });
    const t = await service.get(owner, ID);
    expect(t.days.map((x) => x.day)).toEqual([
      '2026-10-05',
      '2026-10-06',
      '2026-10-07',
    ]);
    expect(t.summary).toMatchObject({
      present: 2,
      leave: 1,
      workedMinutes: 480,
      missing: 27 - 3,
    });
    expect(t.verification).toEqual({
      at: '2026-11-02T00:00:00.000Z',
      by: PERSON,
    });
    expect(t.approval).toEqual({
      approverName: 'Client HR',
      approvedOn: '2026-11-03',
      note: 'ok',
      recordedAt: '2026-11-03T05:00:00.000Z',
      recordedBy: PERSON,
    });
    expect(t.evidence[0]?.createdAt).toBe('2026-11-03T04:00:00.000Z');
    expect(t.changes[0]?.createdAt).toBe('2026-11-01T00:00:00.000Z');
  });

  it('has no verification or approval block until both halves are set', async () => {
    const { service } = build({
      ...headRow(),
      verifiedAt: new Date('2026-11-02T00:00:00Z'),
      verifiedBy: null,
      approverName: 'Client HR',
      approvedOn: null,
      approvedNote: null,
      clientApprovedAt: null,
      clientApprovedBy: null,
      days: [],
      evidence: [],
      changes: [],
    });
    const t = await service.get(owner, ID);
    expect(t.verification).toBeNull();
    expect(t.approval).toBeNull();
  });
});

describe('TimesheetsService.create (races)', () => {
  it('answers 409 when the month already has a timesheet (unique index)', async () => {
    const { service, db } = build();
    db.deploymentTimesheet.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(
      service.create(owner, { deploymentId: DEPLOYMENT, month: '2026-10' }),
    ).rejects.toThrow('already has a timesheet');
  });

  it('rethrows other errors untouched', async () => {
    const { service, db } = build();
    db.deploymentTimesheet.create.mockRejectedValue(new Error('boom'));
    await expect(
      service.create(owner, { deploymentId: DEPLOYMENT, month: '2026-10' }),
    ).rejects.toThrow('boom');
  });
});

describe('TimesheetsService.saveDays', () => {
  const writableRow = (status = 'DRAFT', startsOn = '2026-10-01') => ({
    status,
    month: d('2026-10-01'),
    deployment: { clientId: CLIENT, startsOn: d(startsOn), endsOn: null },
  });

  function setup(status = 'DRAFT') {
    const b = build(writableRow(status));
    vi.spyOn(b.service, 'get').mockResolvedValue({} as never);
    return b;
  }

  it('refuses a non-draft timesheet with 409', async () => {
    const { service } = setup('VERIFIED');
    await expect(
      service.saveDays(owner, ID, {
        days: [{ day: '2026-10-01', status: 'PRESENT' }],
      }),
    ).rejects.toThrow('Only a draft');
  });

  it('refuses the same day listed twice', async () => {
    const { service, db } = setup();
    await expect(
      service.saveDays(owner, ID, {
        days: [
          { day: '2026-10-01', status: 'PRESENT' },
          { day: '2026-10-01', status: 'ABSENT' },
        ],
      }),
    ).rejects.toThrow('2026-10-01 is listed twice');
    expect(db.deploymentTimesheetDay.upsert).not.toHaveBeenCalled();
  });

  it('refuses worked minutes on a day that is not Present or Half day', async () => {
    const { service } = setup();
    await expect(
      service.saveDays(owner, ID, {
        days: [{ day: '2026-10-01', status: 'ABSENT', workedMinutes: 60 }],
      }),
    ).rejects.toThrow('worked hours only go with Present or Half day');
  });

  it('refuses an absence on a future day but takes a planned week off', async () => {
    const b = build({
      status: 'DRAFT',
      month: d('2026-11-01'),
      deployment: { clientId: CLIENT, startsOn: d('2026-10-01'), endsOn: null },
    });
    vi.spyOn(b.service, 'get').mockResolvedValue({} as never);
    await expect(
      b.service.saveDays(owner, ID, {
        days: [{ day: '2026-11-20', status: 'LEAVE' }],
      }),
    ).rejects.toThrow('Only Holiday and Week off');
    await b.service.saveDays(owner, ID, {
      days: [{ day: '2026-11-20', status: 'WEEK_OFF' }],
    });
    expect(b.db.deploymentTimesheetDay.upsert).toHaveBeenCalledOnce();
  });

  it('upserts each day by timesheet and day, defaulting hours and note to null, and touches the sheet', async () => {
    const { service, db } = setup();
    await service.saveDays(owner, ID, {
      days: [
        { day: '2026-10-01', status: 'PRESENT', workedMinutes: 480, note: 'ok' },
        { day: '2026-10-02', status: 'HOLIDAY' },
      ],
    });
    expect(db.deploymentTimesheetDay.upsert).toHaveBeenNthCalledWith(1, {
      where: { timesheetId_day: { timesheetId: ID, day: d('2026-10-01') } },
      create: {
        timesheetId: ID,
        day: d('2026-10-01'),
        status: 'PRESENT',
        workedMinutes: 480,
        note: 'ok',
      },
      update: { status: 'PRESENT', workedMinutes: 480, note: 'ok' },
    });
    expect(db.deploymentTimesheetDay.upsert).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        update: { status: 'HOLIDAY', workedMinutes: null, note: null },
      }),
    );
    expect(db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {},
    });
  });
});

describe('TimesheetsService.verify', () => {
  it('says one day is not recorded in the singular and many in the plural', async () => {
    const row = {
      status: 'DRAFT',
      month: d('2026-10-01'),
      deployment: { clientId: CLIENT, startsOn: d('2026-10-01'), endsOn: null },
    };
    const b = build(row);
    b.db.deploymentTimesheetDay.count.mockResolvedValue(30);
    await expect(b.service.verify(owner, ID, {})).rejects.toThrow(
      '1 day is not recorded yet',
    );
    b.db.deploymentTimesheetDay.count.mockResolvedValue(20);
    await expect(b.service.verify(owner, ID, {})).rejects.toThrow(
      '11 days are not recorded yet',
    );
  });

  it('verifies a complete month, stamping who and keeping the optional note', async () => {
    const row = {
      status: 'DRAFT',
      month: d('2026-10-01'),
      deployment: { clientId: CLIENT, startsOn: d('2026-10-01'), endsOn: null },
    };
    const b = build(row);
    vi.spyOn(b.service, 'get').mockResolvedValue({} as never);
    b.db.deploymentTimesheetDay.count.mockResolvedValue(31);
    await b.service.verify(owner, ID, { note: 'checked' });
    expect(b.db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {
        status: 'VERIFIED',
        verifiedAt: NOW,
        verifiedById: 'owner1',
      },
    });
    expect(b.db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: {
        timesheetId: ID,
        fromStatus: 'DRAFT',
        toStatus: 'VERIFIED',
        changedById: 'owner1',
        note: 'checked',
      },
    });
  });

  it('writes a null note when none is given', async () => {
    const row = {
      status: 'DRAFT',
      month: d('2026-10-01'),
      deployment: { clientId: CLIENT, startsOn: d('2026-10-01'), endsOn: null },
    };
    const b = build(row);
    vi.spyOn(b.service, 'get').mockResolvedValue({} as never);
    b.db.deploymentTimesheetDay.count.mockResolvedValue(31);
    await b.service.verify(owner, ID, {});
    expect(b.db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ note: null }),
    });
  });
});

describe('TimesheetsService.reopen', () => {
  it('moves a verified sheet back to draft and clears who verified it', async () => {
    const b = build({
      status: 'VERIFIED',
      month: d('2026-10-01'),
      deployment: { clientId: CLIENT, startsOn: d('2026-10-01'), endsOn: null },
    });
    vi.spyOn(b.service, 'get').mockResolvedValue({} as never);
    await b.service.reopen(owner, ID, { note: 'wrong hours' });
    expect(b.db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { status: 'DRAFT', verifiedAt: null, verifiedById: null },
    });
    expect(b.db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: {
        timesheetId: ID,
        fromStatus: 'VERIFIED',
        toStatus: 'DRAFT',
        changedById: 'owner1',
        note: 'wrong hours',
      },
    });
  });
});

describe('TimesheetsService.downloadEvidence', () => {
  const row = {
    id: 'e1',
    key: 'k.pdf',
    fileName: 'approval.pdf',
    mimeType: 'application/pdf',
  };

  it('looks the file up by timesheet and scope, 404 when absent', async () => {
    const { service, db } = build();
    db.deploymentTimesheetEvidence.findFirst.mockResolvedValue(null);
    await expect(
      service.downloadEvidence(manager, ID, 'e1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.deploymentTimesheetEvidence.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'e1',
        timesheetId: ID,
        timesheet: deploymentTimesheetScope(manager),
      },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
  });

  it('fails loudly on a stored type that is not an allowed document type', async () => {
    const { service, db } = build();
    db.deploymentTimesheetEvidence.findFirst.mockResolvedValue({
      ...row,
      mimeType: 'text/html',
    });
    await expect(service.downloadEvidence(owner, ID, 'e1')).rejects.toThrow(
      'unknown type',
    );
  });

  it('answers 404 when the bytes are missing from storage', async () => {
    const { service, db, storage } = build();
    db.deploymentTimesheetEvidence.findFirst.mockResolvedValue(row);
    storage.read.mockResolvedValue(null);
    await expect(
      service.downloadEvidence(owner, ID, 'e1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('streams the stored file with its name, type and size', async () => {
    const { service, db, storage } = build();
    db.deploymentTimesheetEvidence.findFirst.mockResolvedValue(row);
    const stream = {};
    storage.read.mockResolvedValue({ stream, size: 42 });
    await expect(service.downloadEvidence(owner, ID, 'e1')).resolves.toEqual({
      stream,
      fileName: 'approval.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 42,
    });
  });
});

describe('TimesheetsService.approve (note formatting)', () => {
  it('writes the approver, day and note into the change row and the approval columns', async () => {
    const b = build({
      status: 'VERIFIED',
      month: d('2026-10-01'),
      deployment: { clientId: CLIENT, startsOn: d('2026-10-01'), endsOn: null },
    });
    vi.spyOn(b.service, 'get').mockResolvedValue({} as never);
    await b.service.approve(owner, ID, {
      approverName: 'Client HR',
      approvedOn: '2026-11-03',
      note: 'signed',
    });
    expect(b.db.deploymentTimesheet.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: {
        status: 'CLIENT_APPROVED',
        approverName: 'Client HR',
        approvedOn: d('2026-11-03'),
        approvedNote: 'signed',
        clientApprovedAt: NOW,
        clientApprovedById: 'owner1',
      },
    });
    expect(b.db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        note: 'Approved by Client HR on 2026-11-03. signed',
      }),
    });
  });

  it('writes no trailing note and a null approvedNote when none is given', async () => {
    const b = build({
      status: 'VERIFIED',
      month: d('2026-10-01'),
      deployment: { clientId: CLIENT, startsOn: d('2026-10-01'), endsOn: null },
    });
    vi.spyOn(b.service, 'get').mockResolvedValue({} as never);
    await b.service.approve(owner, ID, {
      approverName: 'Client HR',
      approvedOn: '2026-11-05',
    });
    expect(b.db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        note: 'Approved by Client HR on 2026-11-05',
      }),
    });
    expect(b.db.deploymentTimesheet.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ approvedNote: null }),
      }),
    );
  });
});

describe('TimesheetsService.reverseApproval', () => {
  const approved = {
    status: 'CLIENT_APPROVED',
    month: d('2026-10-01'),
    deployment: { clientId: CLIENT, startsOn: d('2026-10-01'), endsOn: null },
  };

  it('only reverses a client-approved sheet', async () => {
    const b = build({ ...approved, status: 'VERIFIED' });
    await expect(
      b.service.reverseApproval(owner, ID, { note: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses while a live staffing invoice bills the month, naming its number', async () => {
    const b = build(approved);
    b.db.invoice.findFirst.mockResolvedValue({ number: 'FA/26-27/0007' });
    await expect(
      b.service.reverseApproval(owner, ID, { note: 'x' }),
    ).rejects.toThrow('Staffing invoice FA/26-27/0007 already bills this month');
    expect(b.db.deploymentTimesheet.update).not.toHaveBeenCalled();
  });

  it('clears the approval, keeps the evidence and logs the reason', async () => {
    const b = build(approved);
    vi.spyOn(b.service, 'get').mockResolvedValue({} as never);
    await b.service.reverseApproval(owner, ID, { note: 'wrong month' });
    expect(b.db.invoice.findFirst).toHaveBeenCalledWith({
      where: {
        clientId: CLIENT,
        kind: 'STAFFING',
        status: 'ISSUED',
        billingMonth: d('2026-10-01'),
      },
      select: { number: true },
    });
    expect(b.db.deploymentTimesheet.update).toHaveBeenCalledWith({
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
    expect(b.db.deploymentTimesheetChange.create).toHaveBeenCalledWith({
      data: {
        timesheetId: ID,
        fromStatus: 'CLIENT_APPROVED',
        toStatus: 'VERIFIED',
        changedById: 'owner1',
        note: 'Approval reversed: wrong month',
      },
    });
  });
});
