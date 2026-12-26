import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  CONTACT_OUTCOMES,
  CONTACT_RETRY_OUTCOMES,
  REENGAGE_COOLDOWN_DAYS,
  REENGAGE_MAX_RETRIES,
  type ContactOutcome,
} from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { candidateScope, candidateWriteScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { ListReengagementQuery } from './dto/list-reengagement.query.js';
import { NO_CANDIDATE } from './candidate-visible.js';
import {
  ALREADY_REVERSED,
  answerBlock,
  blockReason,
  FINAL_OUTCOMES,
  NO_CONTACT,
  ReengagementService,
} from './reengagement.service.js';
import { ACTIVE_DO_NOT_CONTACT, coolingDown } from './contact-rule.js';
import {
  cappedCandidateIds,
  contactBlock,
  reengagementWhere,
} from './reengagement.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CAND = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CONTACT = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const caller = {
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: AGENCY,
};

function contactRow(extra: Record<string, unknown> = {}) {
  return {
    id: CONTACT,
    channel: 'CALL',
    outcome: 'INTERESTED',
    note: null,
    createdAt: new Date('2026-12-01T05:00:00.000Z'),
    contactedBy: { id: ME, name: 'Deepa' },
    reversal: null,
    ...extra,
  };
}

function build() {
  // The two row locks of `log`: the newest converted application (none by default, T-2542) and the candidate.
  const applicationLock = vi.fn(
    async (_candidateId: unknown) =>
      [] as {
        id: string;
        callStatus: string | null;
        pickedById: string | null;
      }[],
  );
  const candidateLock = vi.fn(async () => [{ id: CAND }] as { id: string }[]);
  const tx = {
    $queryRaw: vi.fn(async (sql: TemplateStringsArray, candidateId: unknown) =>
      sql.join('?').includes('"job_applications"')
        ? applicationLock(candidateId)
        : candidateLock(),
    ),
    jobApplication: { update: vi.fn(async (_args: unknown) => ({})) },
    jobApplicationCallChange: { create: vi.fn(async (_args: unknown) => ({})) },
    jobApplicationPick: { create: vi.fn(async (_args: unknown) => ({})) },
    candidate: {
      findUnique: vi.fn(
        async () =>
          ({ archivedAt: null, vendorId: null }) as {
            archivedAt: Date | null;
            vendorId: string | null;
          },
      ),
    },
    submission: { findFirst: vi.fn(async () => null) },
    candidateContact: {
      findFirst: vi.fn(async () => null as unknown),
      create: vi.fn(async () => contactRow()),
      groupBy: vi.fn(async () => [] as { candidateId: string }[]),
    },
  };
  const prisma = {
    candidate: {
      findFirst: vi.fn(async () => ({ id: CAND })),
      findMany: vi.fn(async () => [] as unknown[]),
      count: vi.fn(async () => 0),
      findUnique: tx.candidate.findUnique,
    },
    submission: tx.submission,
    candidateContact: {
      findMany: vi.fn(async () => [] as unknown[]),
      count: vi.fn(async () => 0),
      findFirst: tx.candidateContact.findFirst,
      groupBy: tx.candidateContact.groupBy,
      findUniqueOrThrow: vi.fn(async () => contactRow()),
    },
    candidateContactReversal: { create: vi.fn(async () => ({})) },
    $transaction: vi.fn(async (arg: unknown) => {
      if (typeof arg === 'function') return arg(tx);
      return Promise.all(arg as Promise<unknown>[]);
    }),
  };
  const service = new ReengagementService(prisma as unknown as PrismaService);
  return { prisma, tx, service, applicationLock, candidateLock };
}

const page = { page: 1, pageSize: 20 };

function candidateRow(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    code: 'CAND-0001',
    name: 'Deepa',
    phone: '9876543210',
    email: null,
    currentCompany: null,
    currentLocation: 'Pune',
    experienceMonths: 24,
    noticePeriodDays: 30,
    owner: { id: ME, name: 'Deepa' },
    submissions: [],
    contacts: [],
    _count: { contacts: 0 },
    ...extra,
  };
}

describe('ReengagementService.list', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T06:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('skips the block and cap queries when the page has no rows', async () => {
    const { prisma, service } = build();
    const out = await service.list(
      caller,
      Object.assign(new ListReengagementQuery(), page),
    );
    expect(out).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    expect(prisma.candidateContact.findMany).not.toHaveBeenCalled();
    // Only the global capped lookup ran (no `among`), none for the page.
    expect(prisma.candidateContact.groupBy).toHaveBeenCalledTimes(1);
  });

  it('reads the page and count in one read transaction with the scoped where, oldest first', async () => {
    const { prisma, service } = build();
    const q = Object.assign(new ListReengagementQuery(), {
      page: 3,
      pageSize: 10,
    });
    await service.list(caller, q);
    const now = new Date('2026-12-06T06:00:00.000Z');
    const where = reengagementWhere(caller, q, now, []);
    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: 20,
        take: 10,
      }),
    );
    expect(prisma.candidate.count).toHaveBeenCalledWith({ where });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Array),
      READ_TRANSACTION,
    );
    expect(JSON.stringify(where)).toContain(
      JSON.stringify({ archivedAt: null, vendorId: null }),
    );
  });

  it('maps the last submission and contact, and marks a blocked candidate as not contactable', async () => {
    const { prisma, service } = build();
    prisma.candidate.findMany.mockResolvedValue([
      candidateRow('c1', {
        submissions: [
          {
            stage: 'REJECTED',
            updatedAt: new Date('2026-11-01T00:00:00.000Z'),
            rejectionReason: null,
            requirement: { title: 'Accountant', client: { name: 'Acme' } },
          },
        ],
        contacts: [
          {
            channel: 'CALL',
            outcome: 'INTERESTED',
            contactedBy: { id: ME, name: 'Deepa' },
            createdAt: new Date('2026-12-01T05:00:00.000Z'),
          },
        ],
        _count: { contacts: 2 },
      }),
    ] as never);
    prisma.candidate.count.mockResolvedValue(1);
    prisma.candidateContact.findMany.mockResolvedValue([{ candidateId: 'c1' }]);
    const out = await service.list(
      caller,
      Object.assign(new ListReengagementQuery(), page),
    );
    expect(prisma.candidateContact.findMany).toHaveBeenCalledWith({
      where: {
        candidateId: { in: ['c1'] },
        ...contactBlock(new Date('2026-12-06T06:00:00.000Z')),
      },
      select: { candidateId: true },
      distinct: ['candidateId'],
    });
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({
      id: 'c1',
      lastSubmission: {
        requirementTitle: 'Accountant',
        clientName: 'Acme',
        stage: 'REJECTED',
        rejectionReason: null,
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
      lastContact: {
        channel: 'CALL',
        outcome: 'INTERESTED',
        createdAt: '2026-12-01T05:00:00.000Z',
      },
      contactCount: 2,
      canContact: false,
    });
    // The relation arrays and count never leak into the item.
    expect(out.items[0]).not.toHaveProperty('submissions');
    expect(out.items[0]).not.toHaveProperty('_count');
  });

  it('gives nulls and canContact true when there is no submission, contact or block', async () => {
    const { prisma, service } = build();
    prisma.candidate.findMany.mockResolvedValue([candidateRow('c1')] as never);
    const out = await service.list(
      caller,
      Object.assign(new ListReengagementQuery(), page),
    );
    expect(out.items[0]).toMatchObject({
      lastSubmission: null,
      lastContact: null,
      contactCount: 0,
      canContact: true,
    });
  });

  it('uses the rejection reason label when there is one', async () => {
    const { prisma, service } = build();
    prisma.candidate.findMany.mockResolvedValue([
      candidateRow('c1', {
        submissions: [
          {
            stage: 'REJECTED',
            updatedAt: new Date('2026-11-01T00:00:00.000Z'),
            rejectionReason: { label: 'Salary too high' },
            requirement: { title: 'A', client: { name: 'B' } },
          },
        ],
      }),
    ] as never);
    const out = await service.list(
      caller,
      Object.assign(new ListReengagementQuery(), page),
    );
    expect(out.items[0]?.lastSubmission?.rejectionReason).toBe(
      'Salary too high',
    );
  });

  it('marks a candidate capped on this page as not contactable, and leaves the others', async () => {
    const { prisma, service } = build();
    prisma.candidate.findMany.mockResolvedValue([
      candidateRow('c1'),
      candidateRow('c2'),
    ] as never);
    // 1st groupBy: global capped ids for the where; 2nd: capped among the page.
    prisma.candidateContact.groupBy
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ candidateId: 'c2' }]);
    const out = await service.list(
      caller,
      Object.assign(new ListReengagementQuery(), page),
    );
    expect(prisma.candidateContact.groupBy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ candidateId: { in: ['c1', 'c2'] } }),
      }),
    );
    expect(out.items.map((i) => [i.id, i.canContact])).toEqual([
      ['c1', true],
      ['c2', false],
    ]);
  });
});

describe('ReengagementService.contacts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T06:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('returns the log newest first with canContact true when nothing blocks', async () => {
    const { prisma, service } = build();
    prisma.candidateContact.findMany.mockResolvedValue([
      contactRow(),
      contactRow({
        id: 'x2',
        outcome: 'DO_NOT_CONTACT',
        reversal: { createdAt: new Date('2026-12-02T00:00:00.000Z') },
      }),
    ]);
    prisma.candidateContact.count.mockResolvedValue(2);
    const out = await service.contacts(caller, CAND, { page: 2, pageSize: 5 });
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CAND }, candidateScope(caller), {}] },
      select: { id: true },
    });
    expect(prisma.candidateContact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { candidateId: CAND },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 5,
        take: 5,
      }),
    );
    expect(out.canContact).toBe(true);
    expect(out.blockedReason).toBeNull();
    expect(out.allowedOutcomes).toEqual(CONTACT_OUTCOMES);
    expect(out.total).toBe(2);
    expect(out.items[0]).toMatchObject({
      createdAt: '2026-12-01T05:00:00.000Z',
      reversedAt: null,
    });
    expect(out.items[0]).not.toHaveProperty('reversal');
    expect(out.items[1]?.reversedAt).toBe('2026-12-02T00:00:00.000Z');
  });

  it('returns the block sentence when a block applies', async () => {
    const { prisma, service } = build();
    prisma.candidate.findUnique.mockResolvedValue({
      archivedAt: null,
      vendorId: 'v1',
    } as never);
    const out = await service.contacts(caller, CAND, page);
    expect(out.canContact).toBe(false);
    expect(out.allowedOutcomes).toEqual([]);
    expect(out.blockedReason).toBe(
      'This candidate belongs to a partner agency. Approach them through the vendor.',
    );
  });

  it('offers only an answer once the candidate was tried too often, and says why (T-2520)', async () => {
    const { prisma, service } = build();
    prisma.candidateContact.groupBy.mockResolvedValue([{ candidateId: CAND }]);
    const out = await service.contacts(caller, CAND, page);
    expect(out.canContact).toBe(true);
    expect(out.allowedOutcomes).toEqual(FINAL_OUTCOMES);
    expect(out.blockedReason).toContain('without an answer');
  });

  it('is 404 for an out-of-scope candidate and reads no contacts', async () => {
    const { prisma, service } = build();
    prisma.candidate.findFirst.mockResolvedValue(null as never);
    await expect(service.contacts(caller, CAND, page)).rejects.toThrow(
      new NotFoundException(NO_CANDIDATE),
    );
    expect(prisma.candidateContact.findMany).not.toHaveBeenCalled();
  });
});

describe('ReengagementService.log', () => {
  it('locks the candidate row then writes the contact as the caller', async () => {
    const { prisma, tx, service, candidateLock } = build();
    const out = await service.log(caller, CAND, {
      channel: 'CALL',
      outcome: 'INTERESTED',
      note: 'Open to move',
    });
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: CAND }, candidateWriteScope(caller), { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(candidateLock).toHaveBeenCalledTimes(1);
    expect(tx.candidateContact.create).toHaveBeenCalledWith({
      data: {
        candidateId: CAND,
        contactedById: ME,
        channel: 'CALL',
        outcome: 'INTERESTED',
        note: 'Open to move',
      },
      select: expect.any(Object),
    });
    expect(out.reversedAt).toBeNull();
    expect(out.createdAt).toBe('2026-12-01T05:00:00.000Z');
  });

  it('stores a missing note as null', async () => {
    const { tx, service } = build();
    await service.log(caller, CAND, {
      channel: 'CALL',
      outcome: 'NO_RESPONSE',
    });
    expect(tx.candidateContact.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: null }),
      }),
    );
  });

  it('is 404 and writes nothing when the lock finds no live candidate', async () => {
    const { tx, service, applicationLock, candidateLock } = build();
    applicationLock.mockResolvedValue([
      { id: 'app-1', callStatus: null, pickedById: null },
    ]);
    candidateLock.mockResolvedValue([]);
    await expect(
      service.log(caller, CAND, { channel: 'CALL', outcome: 'INTERESTED' }),
    ).rejects.toThrow(new NotFoundException(NO_CANDIDATE));
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
    expect(tx.jobApplication.update).not.toHaveBeenCalled();
  });

  it('is 404 before any lock when the candidate is out of write scope', async () => {
    const { prisma, tx, service } = build();
    prisma.candidate.findFirst.mockResolvedValue(null as never);
    await expect(
      service.log(caller, CAND, { channel: 'CALL', outcome: 'INTERESTED' }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('is 409 with the block sentence and writes nothing when a block applies', async () => {
    const { tx, service } = build();
    tx.candidate.findUnique.mockResolvedValue({
      archivedAt: null,
      vendorId: 'v1',
    });
    await expect(
      service.log(caller, CAND, { channel: 'CALL', outcome: 'INTERESTED' }),
    ).rejects.toThrow(
      new ConflictException(
        'This candidate belongs to a partner agency. Approach them through the vendor.',
      ),
    );
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });
});

describe('ReengagementService.log on a converted application (T-2542, D-22542)', () => {
  const application = {
    id: 'app-1',
    callStatus: 'INTERESTED' as string | null,
    pickedById: 'u-9' as string | null,
  };

  it('sets the call status on the application they were last converted from, with its call log row', async () => {
    const { tx, service, applicationLock, candidateLock } = build();
    applicationLock.mockResolvedValue([application]);
    await service.log(caller, CAND, {
      channel: 'WHATSAPP',
      outcome: 'NOT_INTERESTED',
      note: 'Took another job',
    });
    expect(applicationLock).toHaveBeenCalledWith(CAND);
    expect(tx.jobApplication.update.mock.calls).toEqual([
      [
        {
          where: { id: 'app-1' },
          data: {
            callStatus: 'NOT_INTERESTED',
            callStatusAt: expect.any(Date),
            callStatusById: ME,
          },
        },
      ],
    ]);
    expect(tx.jobApplicationCallChange.create.mock.calls).toEqual([
      [
        {
          data: {
            applicationId: 'app-1',
            fromStatus: 'INTERESTED',
            toStatus: 'NOT_INTERESTED',
            note: 'Took another job',
            changedById: ME,
          },
        },
      ],
    ]);
    // One contact only, and whoever picked the application stays.
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
    expect(tx.jobApplicationPick.create).not.toHaveBeenCalled();
    // The application is locked before the candidate, as when the call is logged on the application.
    expect(applicationLock.mock.invocationCallOrder[0]).toBeLessThan(
      candidateLock.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it.each([
    'NOT_CONNECTED',
    'CONTACTED',
    'INTERESTED',
    'NOT_INTERESTED',
  ] as const)(
    'copies %s onto an application nobody called',
    async (outcome) => {
      const { tx, service, applicationLock } = build();
      applicationLock.mockResolvedValue([{ ...application, callStatus: null }]);
      await service.log(caller, CAND, { channel: 'CALL', outcome });
      expect(tx.jobApplicationCallChange.create).toHaveBeenCalledWith({
        data: {
          applicationId: 'app-1',
          fromStatus: null,
          toStatus: outcome,
          note: null,
          changedById: ME,
        },
      });
    },
  );

  it.each(['CALL_BACK_LATER', 'NO_RESPONSE', 'DO_NOT_CONTACT'] as const)(
    '%s is no application call status: the application is neither locked nor changed',
    async (outcome) => {
      const { tx, service, applicationLock } = build();
      applicationLock.mockResolvedValue([application]);
      await service.log(caller, CAND, { channel: 'CALL', outcome });
      expect(applicationLock).not.toHaveBeenCalled();
      expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
      expect(tx.jobApplication.update).not.toHaveBeenCalled();
      expect(tx.jobApplicationCallChange.create).not.toHaveBeenCalled();
    },
  );

  it('the status the application already has logs the contact and changes nothing there', async () => {
    const { tx, service, applicationLock } = build();
    applicationLock.mockResolvedValue([application]);
    await service.log(caller, CAND, { channel: 'CALL', outcome: 'INTERESTED' });
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
    expect(tx.jobApplication.update).not.toHaveBeenCalled();
    expect(tx.jobApplicationCallChange.create).not.toHaveBeenCalled();
  });

  it('a candidate who came another way has no application to change', async () => {
    const { tx, service } = build();
    await service.log(caller, CAND, { channel: 'CALL', outcome: 'INTERESTED' });
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
    expect(tx.jobApplication.update).not.toHaveBeenCalled();
  });

  it('a refused contact (409) leaves the application as it was', async () => {
    const { tx, service, applicationLock } = build();
    applicationLock.mockResolvedValue([application]);
    tx.submission.findFirst.mockResolvedValue({ id: 's-1' } as never);
    tx.candidateContact.findFirst.mockResolvedValue({ outcome: 'INTERESTED' });
    await expect(
      service.log(caller, CAND, { channel: 'CALL', outcome: 'NOT_INTERESTED' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
    expect(tx.jobApplication.update).not.toHaveBeenCalled();
    expect(tx.jobApplicationCallChange.create).not.toHaveBeenCalled();
  });

  it('logMany copies it for each candidate', async () => {
    const C2 = '4f6c9d5e-7a81-4ca3-8def-5a6b7c8d9e0f';
    const { tx, service, applicationLock } = build();
    applicationLock.mockImplementation(async (candidateId) => [
      { ...application, id: `app-of-${String(candidateId)}` },
    ]);
    await service.logMany(caller, {
      candidateIds: [CAND, C2],
      channel: 'CALL',
      outcome: 'NOT_CONNECTED',
      note: 'Switched off',
    });
    expect(
      tx.jobApplication.update.mock.calls.map(
        ([args]) => (args as { where: { id: string } }).where.id,
      ),
    ).toEqual([`app-of-${CAND}`, `app-of-${C2}`]);
  });
});

describe('ReengagementService on a candidate already on a job (T-2548, D-22548)', () => {
  /** On a live job, over an in-memory contact log and a row lock that serves one transaction at a time. */
  function onAJob(log: ContactOutcome[] = []) {
    const built = build();
    const { prisma, tx } = built;
    tx.submission.findFirst.mockResolvedValue({ id: 's1' } as never);
    tx.candidateContact.findFirst.mockImplementation((async (args: {
      where: object;
    }) => {
      const last = log.at(-1);
      // The newest contact; the caller's own answers never cool down, and nothing here is do not contact.
      return !('outcome' in args.where) && last ? { outcome: last } : null;
    }) as never);
    tx.candidateContact.create.mockImplementation((async (args: {
      data: { outcome: ContactOutcome };
    }) => {
      log.push(args.data.outcome);
      return contactRow({ outcome: args.data.outcome });
    }) as never);
    let queue: Promise<unknown> = Promise.resolve();
    prisma.$transaction.mockImplementation((arg: unknown) => {
      const run = queue.then(() =>
        (arg as (t: typeof tx) => Promise<unknown>)(tx),
      );
      queue = run.catch(() => undefined);
      return run as never;
    });
    return { ...built, log };
  }
  const call = (outcome: ContactOutcome) =>
    ({ channel: 'CALL', outcome, note: 'Rang' }) as const;

  it.each(['BOSS', 'MANAGER', 'TL', 'RECRUITER'] as const)(
    '%s logs the first call, a retry and then Interested on a candidate they may write; the next is 409',
    async (role) => {
      const { prisma, service, log } = onAJob();
      const who = { ...caller, role };
      await service.log(who, CAND, call('NOT_CONNECTED'));
      await service.log(who, CAND, call('NOT_CONNECTED'));
      await service.log(who, CAND, call('INTERESTED'));
      await expect(
        service.log(who, CAND, call('CONTACTED')),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(log).toEqual(['NOT_CONNECTED', 'NOT_CONNECTED', 'INTERESTED']);
      expect(prisma.candidate.findFirst).toHaveBeenLastCalledWith({
        where: {
          AND: [{ id: CAND }, candidateWriteScope(who), { archivedAt: null }],
        },
        select: { id: true },
      });
    },
  );

  it('is 404 for a recruiter outside the write scope, who learns nothing of the job', async () => {
    const { prisma, tx, service, log } = onAJob();
    prisma.candidate.findFirst.mockResolvedValue(null as never);
    await expect(
      service.log({ ...caller, role: 'RECRUITER' }, CAND, call('INTERESTED')),
    ).rejects.toThrow(new NotFoundException(NO_CANDIDATE));
    expect(tx.submission.findFirst).not.toHaveBeenCalled();
    expect(log).toEqual([]);
  });

  it('two Interested calls logged at once: one is saved, the other is 409', async () => {
    const { service, log } = onAJob();
    const both = await Promise.allSettled([
      service.log(caller, CAND, call('INTERESTED')),
      service.log(caller, CAND, call('INTERESTED')),
    ]);
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((both[1] as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    expect(log).toEqual(['INTERESTED']);
  });

  it('two Not connected calls logged at once are two calls', async () => {
    const { service, log } = onAJob();
    await Promise.all([
      service.log(caller, CAND, call('NOT_CONNECTED')),
      service.log(caller, CAND, call('NOT_CONNECTED')),
    ]);
    expect(log).toEqual(['NOT_CONNECTED', 'NOT_CONNECTED']);
  });

  it('a Not interested call writes the contact and moves no stage', async () => {
    const { tx, service, log } = onAJob();
    await service.log(caller, CAND, call('NOT_INTERESTED'));
    expect(log).toEqual(['NOT_INTERESTED']);
    // The transaction has no submission write at all: a stage move would throw here.
    expect(Object.keys(tx.submission)).toEqual(['findFirst']);
  });

  it('the bulk log follows the same rule', async () => {
    const body = {
      candidateIds: [CAND],
      channel: 'CALL' as const,
      outcome: 'NOT_CONNECTED' as const,
      note: 'Rang',
    };
    expect((await onAJob().service.logMany(caller, body)).logged).toBe(1);
    expect(
      (await onAJob(['INTERESTED']).service.logMany(caller, body)).results,
    ).toEqual([
      {
        candidateId: CAND,
        error:
          'This candidate is in a live pipeline. Work them through their requirement.',
      },
    ]);
  });

  it.each([null, ...CONTACT_OUTCOMES])(
    'the contact page says the same as the write when the last contact is %s',
    async (last) => {
      const { service } = onAJob(last ? [last] : []);
      const out = await service.contacts(caller, CAND, page);
      const open = last !== 'INTERESTED';
      expect(out.canContact).toBe(open);
      expect(out.allowedOutcomes).toEqual(open ? CONTACT_OUTCOMES : []);
      expect(out.blockedReason === null).toBe(open);
    },
  );
});

describe('ReengagementService.logMany (T-2458, D-22458a)', () => {
  const C2 = '4f6c9d5e-7a81-4ca3-8def-5a6b7c8d9e0f';
  const C3 = '5a7dae6f-8b92-4db4-9e0a-6b7c8d9e0f1a';
  const body = {
    candidateIds: [CAND, C2],
    channel: 'CALL' as const,
    outcome: 'NO_RESPONSE' as const,
    note: 'Switched off',
  };

  it('logs the same contact for each candidate as the caller, each under the write scope', async () => {
    const { prisma, tx, service } = build();
    const out = await service.logMany(caller, body);
    expect(out).toEqual({
      logged: 2,
      failed: 0,
      results: [
        { candidateId: CAND, error: null },
        { candidateId: C2, error: null },
      ],
    });
    expect(prisma.candidate.findFirst).toHaveBeenNthCalledWith(2, {
      where: {
        AND: [{ id: C2 }, candidateWriteScope(caller), { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(2);
    expect(tx.candidateContact.create).toHaveBeenLastCalledWith({
      data: {
        candidateId: C2,
        contactedById: ME,
        channel: 'CALL',
        outcome: 'NO_RESPONSE',
        note: 'Switched off',
      },
      select: expect.any(Object),
    });
  });

  it('logs a repeated id once', async () => {
    const { tx, service } = build();
    const out = await service.logMany(caller, {
      ...body,
      candidateIds: [CAND, CAND],
    });
    expect(out.results).toEqual([{ candidateId: CAND, error: null }]);
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
  });

  it('reports an out-of-scope candidate as not found and goes on with the rest', async () => {
    const { prisma, tx, service } = build();
    prisma.candidate.findFirst
      .mockResolvedValueOnce(null as never)
      .mockResolvedValue({ id: C2 });
    const out = await service.logMany(caller, body);
    expect(out).toEqual({
      logged: 1,
      failed: 1,
      results: [
        { candidateId: CAND, error: NO_CANDIDATE },
        { candidateId: C2, error: null },
      ],
    });
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
  });

  it('reports a blocked candidate (409) with the block sentence', async () => {
    const { tx, service } = build();
    tx.candidate.findUnique
      .mockResolvedValueOnce({ archivedAt: null, vendorId: null })
      .mockResolvedValueOnce({ archivedAt: null, vendorId: 'v1' })
      .mockResolvedValue({ archivedAt: null, vendorId: null });
    const out = await service.logMany(caller, {
      ...body,
      candidateIds: [CAND, C2, C3],
    });
    expect(out.logged).toBe(2);
    expect(out.failed).toBe(1);
    expect(out.results[1]).toEqual({
      candidateId: C2,
      error:
        'This candidate belongs to a partner agency. Approach them through the vendor.',
    });
  });

  it('reports a candidate archived before the lock as not found', async () => {
    const { service, candidateLock } = build();
    candidateLock.mockResolvedValueOnce([]);
    const out = await service.logMany(caller, body);
    expect(out.results[0]).toEqual({ candidateId: CAND, error: NO_CANDIDATE });
    expect(out.results[1].error).toBeNull();
  });

  it('applies the Recruiter write scope (own candidates only)', async () => {
    const { prisma, service } = build();
    const recruiter = { ...caller, role: 'RECRUITER' as const };
    prisma.candidate.findFirst.mockResolvedValue(null as never);
    const out = await service.logMany(recruiter, body);
    expect(out.failed).toBe(2);
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: CAND },
          candidateWriteScope(recruiter),
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
  });

  it('rethrows an unexpected error instead of reporting it', async () => {
    const { tx, service } = build();
    tx.candidateContact.create.mockRejectedValueOnce(new Error('db down'));
    await expect(service.logMany(caller, body)).rejects.toThrow('db down');
  });
});

describe('blockReason', () => {
  /** The caller logging an answer, and one more try without one. */
  const ANSWER = { callerId: ME, outcome: 'INTERESTED' as const };
  const TRY = { callerId: ME, outcome: 'NO_RESPONSE' as const };
  const OTHER = { id: 'someone-else', name: 'Deepa' };
  /** The two contact reads in order: an active do not contact, then an answer inside the cool-down. */
  const contacts = (
    tx: ReturnType<typeof build>['tx'],
    doNotContact: object | null,
    answered: object | null = null,
  ) =>
    tx.candidateContact.findFirst
      .mockResolvedValueOnce(doNotContact)
      .mockResolvedValueOnce(answered);

  const NOW = new Date('2026-12-06T06:00:00.000Z');

  it('is NO_CANDIDATE for a missing or an archived candidate', async () => {
    const { tx } = build();
    tx.candidate.findUnique.mockResolvedValueOnce(null as never);
    expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toBe(
      NO_CANDIDATE,
    );
    tx.candidate.findUnique.mockResolvedValueOnce({
      archivedAt: new Date(),
      vendorId: null,
    } as never);
    expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toBe(
      NO_CANDIDATE,
    );
    expect(tx.submission.findFirst).not.toHaveBeenCalled();
  });

  it('refuses a partner agency candidate before looking at the pipeline', async () => {
    const { tx } = build();
    tx.candidate.findUnique.mockResolvedValue({
      archivedAt: null,
      vendorId: 'v1',
    });
    expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toContain(
      'partner agency',
    );
    expect(tx.submission.findFirst).not.toHaveBeenCalled();
  });

  const IN_PIPELINE =
    'This candidate is in a live pipeline. Work them through their requirement.';
  /** On a live job, with this newest contact (null = nobody ever called), and nothing else that blocks. */
  const onAJob = (
    tx: ReturnType<typeof build>['tx'],
    last: ContactOutcome | null,
  ) => {
    tx.submission.findFirst.mockResolvedValue({ id: 's1' } as never);
    tx.candidateContact.findFirst.mockResolvedValueOnce(
      last && { outcome: last },
    );
  };

  it('refuses a candidate in a live pipeline outside Dropped once their last contact is Interested', async () => {
    const { tx } = build();
    onAJob(tx, 'INTERESTED');
    expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toBe(IN_PIPELINE);
    expect(tx.submission.findFirst).toHaveBeenCalledWith({
      where: {
        candidateId: CAND,
        AND: [LIVE_SUBMISSION, { stage: { not: 'DROPPED' } }],
      },
      select: { id: true },
    });
    expect(tx.candidateContact.findFirst.mock.calls).toEqual([
      [
        {
          where: { candidateId: CAND },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { outcome: true },
        },
      ],
    ]);
  });

  describe('a candidate put on a job without a call (T-2548, D-22548)', () => {
    it.each(CONTACT_OUTCOMES)(
      'may log %s as the first call',
      async (outcome) => {
        const { tx } = build();
        onAJob(tx, null);
        expect(
          await blockReason(tx as never, CAND, NOW, { callerId: ME, outcome }),
        ).toBeNull();
      },
    );

    it.each(CONTACT_OUTCOMES.filter((o) => o !== 'INTERESTED'))(
      'may log a call when the last contact is %s',
      async (last) => {
        const { tx } = build();
        onAJob(tx, last);
        expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toBeNull();
      },
    );

    it.each(CONTACT_OUTCOMES)(
      'is refused %s once Interested is logged, also to whoever logged it',
      async (outcome) => {
        const { tx } = build();
        onAJob(tx, 'INTERESTED');
        expect(
          await blockReason(tx as never, CAND, NOW, { callerId: ME, outcome }),
        ).toBe(IN_PIPELINE);
      },
    );

    it('still waits out the cool-down after a Not interested someone else logged', async () => {
      const { tx } = build();
      onAJob(tx, 'NOT_INTERESTED');
      contacts(tx, null, { createdAt: NOW, contactedBy: OTHER });
      expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toContain(
        'Deepa contacted this candidate on 6 Dec 2026.',
      );
    });

    it('still stops at do not contact', async () => {
      const { tx } = build();
      onAJob(tx, 'DO_NOT_CONTACT');
      contacts(tx, { createdAt: NOW, contactedBy: OTHER });
      expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toContain(
        'do not contact',
      );
    });

    it('still stops one more try at the retry cap, never an answer', async () => {
      const { tx } = build();
      tx.candidateContact.groupBy.mockResolvedValue([{ candidateId: CAND }]);
      onAJob(tx, 'NO_RESPONSE');
      expect(await blockReason(tx as never, CAND, NOW, TRY)).toContain(
        'without an answer',
      );
      onAJob(tx, 'NO_RESPONSE');
      expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toBeNull();
    });

    it("still refuses a partner agency's candidate on a job, whatever the last contact is", async () => {
      const { tx } = build();
      tx.candidate.findUnique.mockResolvedValue({
        archivedAt: null,
        vendorId: 'v1',
      });
      onAJob(tx, null);
      expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toContain(
        'partner agency',
      );
      expect(tx.candidateContact.findFirst).not.toHaveBeenCalled();
    });

    it('a put forward that logs no contact is refused whatever the last contact is, without reading it', async () => {
      const { tx } = build();
      tx.submission.findFirst.mockResolvedValue({ id: 's1' } as never);
      expect(
        await blockReason(tx as never, CAND, NOW, { ...ANSWER, logged: false }),
      ).toBe(IN_PIPELINE);
      expect(tx.candidateContact.findFirst).not.toHaveBeenCalled();
    });

    it('a put forward that logs no contact passes for a candidate on no job', async () => {
      const { tx } = build();
      expect(
        await blockReason(tx as never, CAND, NOW, { ...ANSWER, logged: false }),
      ).toBeNull();
    });
  });

  it('names who and when for a cooldown block, with the India day', async () => {
    const { tx } = build();
    // 18:30Z on 5 Dec is 00:00 on 6 Dec in India.
    contacts(tx, null, {
      createdAt: new Date('2026-12-05T18:30:00.000Z'),
      contactedBy: OTHER,
    });
    const text = await blockReason(tx as never, CAND, NOW, ANSWER);
    expect(text).toBe(
      `Deepa contacted this candidate on 6 Dec 2026. Wait ${REENGAGE_COOLDOWN_DAYS} days after an interested or not interested contact.`,
    );
    const select = {
      createdAt: true,
      contactedBy: { select: { id: true, name: true } },
    };
    expect(tx.candidateContact.findFirst.mock.calls).toEqual([
      [
        {
          where: { candidateId: CAND, ...ACTIVE_DO_NOT_CONTACT },
          orderBy: { createdAt: 'desc' },
          select,
        },
      ],
      [
        {
          where: { candidateId: CAND, ...coolingDown(NOW) },
          orderBy: { createdAt: 'desc' },
          select,
        },
      ],
    ]);
  });

  it('uses the previous India day one minute before India midnight', async () => {
    const { tx } = build();
    contacts(tx, null, {
      createdAt: new Date('2026-12-05T18:29:00.000Z'),
      contactedBy: OTHER,
    });
    expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toContain(
      'on 5 Dec 2026.',
    );
  });

  it.each(['INTERESTED', 'NOT_INTERESTED', 'NO_RESPONSE'] as const)(
    'lets whoever logged the latest answer log %s after it (T-2520)',
    async (outcome) => {
      const { tx } = build();
      contacts(tx, null, {
        createdAt: new Date('2026-12-05T18:30:00.000Z'),
        contactedBy: { id: ME, name: 'Deepa' },
      });
      expect(
        await blockReason(tx as never, CAND, NOW, { callerId: ME, outcome }),
      ).toBeNull();
    },
  );

  it('blocks a contact with no known caller inside the cool-down (T-2520)', async () => {
    const { tx } = build();
    contacts(tx, null, {
      createdAt: new Date('2026-12-05T18:30:00.000Z'),
      contactedBy: OTHER,
    });
    expect(
      await blockReason(tx as never, CAND, NOW, {
        callerId: null,
        outcome: null,
      }),
    ).toContain('Deepa contacted this candidate');
  });

  it('says only the Owner can reverse a do-not-contact, even to whoever logged it', async () => {
    const { tx } = build();
    contacts(tx, {
      createdAt: new Date('2026-12-05T18:30:00.000Z'),
      contactedBy: { id: ME, name: 'Deepa' },
    });
    expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toBe(
      'This candidate was marked do not contact by Deepa on 6 Dec 2026. Only the Owner can reverse it.',
    );
  });

  it.each(CONTACT_RETRY_OUTCOMES)(
    'refuses one more %s for a candidate tried too often without an answer',
    async (outcome) => {
      const { tx } = build();
      tx.candidateContact.groupBy.mockResolvedValue([{ candidateId: CAND }]);
      expect(
        await blockReason(tx as never, CAND, NOW, { ...TRY, outcome }),
      ).toBe(
        `This candidate was tried ${REENGAGE_MAX_RETRIES} times in ${REENGAGE_COOLDOWN_DAYS} days without an answer. You can still log Interested, Not interested or Do not contact.`,
      );
      expect(await cappedCandidateIds(tx as never, NOW, [CAND])).toEqual([
        CAND,
      ]);
    },
  );

  it.each(['INTERESTED', 'NOT_INTERESTED', 'DO_NOT_CONTACT'] as const)(
    'never stops the answer %s at the retry cap (T-2520)',
    async (outcome) => {
      const { tx } = build();
      tx.candidateContact.groupBy.mockResolvedValue([{ candidateId: CAND }]);
      expect(
        await blockReason(tx as never, CAND, NOW, { callerId: ME, outcome }),
      ).toBeNull();
      expect(FINAL_OUTCOMES).toContain(outcome);
    },
  );

  it('is null for a clean candidate', async () => {
    const { tx } = build();
    expect(await blockReason(tx as never, CAND, NOW, ANSWER)).toBeNull();
  });
});

describe('answerBlock (T-2527, D-22523)', () => {
  const NOW = new Date('2026-12-06T06:00:00.000Z');
  const at = new Date('2026-12-05T18:30:00.000Z');
  const OTHER = { id: 'someone-else', name: 'Deepa' };

  it('gives the sentences of blockReason for do not contact, even to whoever logged it', async () => {
    const { tx } = build();
    tx.candidateContact.findFirst.mockResolvedValueOnce({
      createdAt: at,
      contactedBy: { id: ME, name: 'Deepa' },
    } as never);
    expect(await answerBlock(tx as never, CAND, NOW, ME)).toBe(
      'This candidate was marked do not contact by Deepa on 6 Dec 2026. Only the Owner can reverse it.',
    );
    expect(tx.candidateContact.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { candidateId: CAND, ...ACTIVE_DO_NOT_CONTACT },
      }),
    );
  });

  it.each([
    ['someone else', ME, true],
    ['an unknown caller', null, true],
    ['whoever logged that answer', OTHER.id, false],
  ])(
    'inside the cool-down it stops %s as D-22520 says',
    async (_who, callerId, stopped) => {
      const { tx } = build();
      tx.candidateContact.findFirst
        .mockResolvedValueOnce(null as never)
        .mockResolvedValueOnce({ createdAt: at, contactedBy: OTHER } as never);
      const reason = await answerBlock(tx as never, CAND, NOW, callerId);
      expect(reason).toBe(
        stopped
          ? `Deepa contacted this candidate on 6 Dec 2026. Wait ${REENGAGE_COOLDOWN_DAYS} days after an interested or not interested contact.`
          : null,
      );
      expect(tx.candidateContact.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { candidateId: CAND, ...coolingDown(NOW) },
          orderBy: { createdAt: 'desc' },
        }),
      );
    },
  );

  it('does not ask about the pipeline, the partner agency or the retry cap', async () => {
    const { tx } = build();
    tx.submission.findFirst.mockResolvedValue({ id: 's1' } as never);
    tx.candidateContact.groupBy.mockResolvedValue([{ candidateId: CAND }]);
    expect(await answerBlock(tx as never, CAND, NOW, ME)).toBeNull();
    expect(tx.submission.findFirst).not.toHaveBeenCalled();
    expect(tx.candidate.findUnique).not.toHaveBeenCalled();
    expect(tx.candidateContact.groupBy).not.toHaveBeenCalled();
  });
});

describe('ReengagementService.reverse', () => {
  const dto = { reason: 'Candidate asked to be called again' };

  it('writes a reversal row and returns the contact with reversedAt', async () => {
    const { prisma, service } = build();
    prisma.candidateContact.findFirst.mockResolvedValue({
      id: CONTACT,
      reversal: null,
    } as never);
    prisma.candidateContact.findUniqueOrThrow.mockResolvedValue(
      contactRow({
        outcome: 'DO_NOT_CONTACT',
        reversal: { createdAt: new Date('2026-12-06T07:00:00.000Z') },
      }),
    );
    const out = await service.reverse(caller, CAND, CONTACT, dto);
    expect(prisma.candidateContact.findFirst).toHaveBeenCalledWith({
      where: { id: CONTACT, candidateId: CAND, outcome: 'DO_NOT_CONTACT' },
      select: { id: true, reversal: { select: { id: true } } },
    });
    expect(prisma.candidateContactReversal.create).toHaveBeenCalledWith({
      data: { contactId: CONTACT, reversedById: ME, reason: dto.reason },
    });
    expect(out.reversedAt).toBe('2026-12-06T07:00:00.000Z');
  });

  it('is 404 for another outcome, another candidate or an unknown contact', async () => {
    const { prisma, service } = build();
    prisma.candidateContact.findFirst.mockResolvedValue(null);
    await expect(service.reverse(caller, CAND, CONTACT, dto)).rejects.toThrow(
      new NotFoundException(NO_CONTACT),
    );
    expect(prisma.candidateContactReversal.create).not.toHaveBeenCalled();
  });

  it('is 409 before any write when already reversed', async () => {
    const { prisma, service } = build();
    prisma.candidateContact.findFirst.mockResolvedValue({
      id: CONTACT,
      reversal: { id: 'r1' },
    } as never);
    await expect(service.reverse(caller, CAND, CONTACT, dto)).rejects.toThrow(
      new ConflictException(ALREADY_REVERSED),
    );
    expect(prisma.candidateContactReversal.create).not.toHaveBeenCalled();
  });

  it('is 409 when a second reversal loses the race on the unique index', async () => {
    const { prisma, service } = build();
    prisma.candidateContact.findFirst.mockResolvedValue({
      id: CONTACT,
      reversal: null,
    } as never);
    prisma.candidateContactReversal.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(service.reverse(caller, CAND, CONTACT, dto)).rejects.toThrow(
      new ConflictException(ALREADY_REVERSED),
    );
  });

  it('rethrows any other database error unchanged', async () => {
    const { prisma, service } = build();
    prisma.candidateContact.findFirst.mockResolvedValue({
      id: CONTACT,
      reversal: null,
    } as never);
    const boom = new Error('connection lost');
    prisma.candidateContactReversal.create.mockRejectedValue(boom);
    await expect(service.reverse(caller, CAND, CONTACT, dto)).rejects.toBe(
      boom,
    );
  });

  it('is 404 for a candidate outside scope and reads no contact', async () => {
    const { prisma, service } = build();
    prisma.candidate.findFirst.mockResolvedValue(null as never);
    await expect(service.reverse(caller, CAND, CONTACT, dto)).rejects.toThrow(
      new NotFoundException(NO_CANDIDATE),
    );
    expect(prisma.candidateContact.findFirst).not.toHaveBeenCalled();
  });
});
