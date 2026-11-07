import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { TimesheetStatus } from '@fa/shared';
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
