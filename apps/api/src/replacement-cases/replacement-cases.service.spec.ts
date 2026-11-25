import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { joiningWriteScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  NO_DEADLINE_DAYS,
  NOT_DROPPED,
  ReplacementCasesService,
} from './replacement-cases.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-26T06:00:00.000Z');
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

const caller = (role: Role = 'MANAGER') => ({
  id: 'me',
  role,
  reportsToId: null,
  agencyId: AGENCY,
  recordScope: null,
  branch: null,
});

function joining(over: Record<string, unknown> = {}) {
  return {
    id: 'j1',
    joiningDate: day('2026-11-01'),
    droppedOn: day('2026-11-20'),
    rateSnapshotAt: null,
    rateFeePaise: null,
    rateFeePercentBp: null,
    rateReplacementDays: null,
    submission: {
      stage: 'DROPPED',
      requirement: {
        approvalStatus: 'APPROVED',
        feePaise: null,
        feePercentBp: null,
        replacementDays: 90,
        client: { replacementDeadlineDays: 30 },
      },
      stageChanges: [],
    },
    ...over,
  };
}

const brief = {
  id: 'j1',
  joiningDate: day('2026-11-01'),
  submission: {
    candidate: { id: 'c', code: 'CAND-0001', name: 'Deepa' },
    requirement: { client: { id: 'cl', code: 'CL-1', name: 'Acme' } },
  },
};

function mock(
  over: { joining?: ReturnType<typeof joining> | null; existing?: object } = {},
) {
  const prisma = {
    joining: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.joining === undefined ? joining() : over.joining,
        ),
    },
    replacementCase: {
      findFirst: vi.fn().mockResolvedValue(over.existing ?? null),
      create: vi.fn().mockResolvedValue({ id: 'case1' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: 'case1',
        status: 'OPEN',
        deadlineOn: day('2027-02-24'),
        note: null,
        createdAt: NOW,
        closedAt: null,
        openedBy: { id: 'me', name: 'Deepa' },
        reminderEmails: [],
        originalJoining: { ...brief, vendorPayouts: [] },
        replacementJoining: null,
      }),
    },
  };
  const service = new ReplacementCasesService(
    prisma as unknown as PrismaService,
  );
  return { prisma, service };
}

describe('ReplacementCasesService.open after T-2365', () => {
  it('looks the joining up under the write scope and the live rule, 404 outside it', async () => {
    const { prisma, service } = mock({ joining: null });
    await expect(service.open(caller('TL'), 'j1', NOW)).rejects.toThrow(
      new NotFoundException('This joining was not found.'),
    );
    expect(prisma.joining.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { id: 'j1' },
        joiningWriteScope(caller('TL')),
        { submission: LIVE_SUBMISSION },
      ],
    });
    expect(prisma.replacementCase.create).not.toHaveBeenCalled();
  });

  it('opens the case: deadline today plus the JD days, opened by the caller, and returns it', async () => {
    const { prisma, service } = mock();
    const res = await service.open(caller(), 'j1', NOW);
    expect(prisma.replacementCase.create).toHaveBeenCalledWith({
      data: {
        originalJoiningId: 'j1',
        deadlineOn: day('2027-02-24'),
        openedById: 'me',
      },
      select: { id: true },
    });
    expect(
      prisma.replacementCase.findUniqueOrThrow.mock.calls[0]?.[0].where,
    ).toEqual({ id: 'case1' });
    expect(res).toMatchObject({
      id: 'case1',
      status: 'OPEN',
      deadlineOn: '2027-02-24',
      daysLeft: 90,
      overdue: false,
    });
  });

  it('is 400 for a candidate who has not dropped', async () => {
    const j = joining();
    j.submission.stage = 'JOINED';
    const { prisma, service } = mock({ joining: j });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      new BadRequestException(NOT_DROPPED),
    );
    expect(prisma.replacementCase.create).not.toHaveBeenCalled();
  });

  it('is 400 with the clause reason outside the replacement period', async () => {
    const { service } = mock({
      joining: joining({ droppedOn: day('2027-02-15') }),
    });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      'No replacement is owed: the candidate dropped on 15 Feb 2027, after the 90-day replacement period ended on 30 Jan 2027.',
    );
  });

  it('takes the drop day from the move to Dropped when the joining has none', async () => {
    const j = joining({ droppedOn: null });
    j.submission.stageChanges = [
      { createdAt: new Date('2027-03-01T05:00:00.000Z') },
    ] as never;
    const { service } = mock({ joining: j });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      /dropped on 1 Mar 2027/,
    );
  });

  it('is 400 without deadline days', async () => {
    const j = joining({ rateSnapshotAt: NOW, rateReplacementDays: 60 });
    j.submission.requirement.replacementDays = null as unknown as number;
    j.submission.requirement.client.replacementDeadlineDays =
      null as unknown as number;
    const { service } = mock({ joining: j });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      new BadRequestException(NO_DEADLINE_DAYS),
    );
  });

  it('is 409 on a second open while a case not cancelled exists', async () => {
    const { prisma, service } = mock({ existing: { id: 'old' } });
    await expect(service.open(caller(), 'j1', NOW)).rejects.toThrow(
      new ConflictException(
        'A replacement case is already open for this joining.',
      ),
    );
    expect(prisma.replacementCase.create).not.toHaveBeenCalled();
  });
});
