import { matchesRow } from '../common/vendor-scope-spec.js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { RecordScope, Role } from '@fa/shared';
import {
  partnerSubmissionScope,
  submissionScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrescreeningService } from '../prescreening/prescreening.service.js';
import {
  carryPartnerCallStatus,
  mayLogPartnerCall,
  PARTNER_CALL_FORBIDDEN,
  partnerCallLog,
  partnerCallPeople,
  partnerCallRights,
  setPartnerCallStatus,
  type PartnerCallRow,
} from './partner-call-status.js';
import { NO_SUBMISSION } from './submission-messages.js';
import { SubmissionsService } from './submissions.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const REQUIREMENT = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';
const VENDOR_ID = '5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const CANDIDATE = '8d9e0f1a-2b3c-4d5e-8f6a-7b8c9d0e1f2a';
const as = (role: Role, id = ME) => ({ agencyId: AGENCY, id, role });
const VENDOR_ORIGIN = { candidate: { vendorId: { not: null } } };
const AT = new Date('2026-12-15T06:00:00Z');

const partnerRow = (over: Partial<PartnerCallRow> = {}): PartnerCallRow => ({
  id: SUBMISSION,
  owner: { id: OTHER },
  requirement: { id: REQUIREMENT },
  candidate: { vendor: { id: VENDOR_ID } },
  ...over,
});

describe('mayLogPartnerCall (T-2474, D-22475 line 4)', () => {
  const none = new Set<string>();
  const onJob = new Set([REQUIREMENT]);

  it.each<Role>(['BOSS', 'MANAGER'])(
    'lets %s log on any partner row they read',
    (role) => {
      expect(mayLogPartnerCall(as(role), partnerRow(), none)).toBe(true);
    },
  );

  it.each<Role>(['TL', 'RECRUITER'])('lets a %s who owns it log', (role) => {
    expect(
      mayLogPartnerCall(as(role), partnerRow({ owner: { id: ME } }), none),
    ).toBe(true);
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'lets a %s put on its requirement log',
    (role) => {
      expect(mayLogPartnerCall(as(role), partnerRow(), onJob)).toBe(true);
    },
  );

  it.each<Role>(['TL', 'RECRUITER'])(
    'refuses a %s who reads it but neither owns it nor is on its job',
    (role) => {
      expect(mayLogPartnerCall(as(role), partnerRow(), none)).toBe(false);
      expect(
        mayLogPartnerCall(
          as(role),
          partnerRow(),
          new Set(['another-requirement']),
        ),
      ).toBe(false);
    },
  );

  it('refuses Accounts and any other role', () => {
    expect(mayLogPartnerCall(as('ACCOUNTS'), partnerRow(), onJob)).toBe(false);
    expect(
      mayLogPartnerCall(
        as('ACCOUNTS'),
        partnerRow({ owner: { id: ME } }),
        none,
      ),
    ).toBe(false);
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'refuses %s on a staff submission (no vendor)',
    (role) => {
      expect(
        mayLogPartnerCall(
          as(role),
          partnerRow({ owner: { id: ME }, candidate: { vendor: null } }),
          onJob,
        ),
      ).toBe(false);
    },
  );
});

describe('partnerCallRights (T-2474)', () => {
  const db = (assigned: string[] = []) => ({
    requirementAssignment: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          assigned.map((requirementId) => ({ requirementId })),
        ),
    },
  });

  it('reads nothing for an empty page', async () => {
    const prisma = db();
    const rights = await partnerCallRights(
      prisma as unknown as PrismaService,
      as('RECRUITER'),
      [],
    );
    expect(rights.size).toBe(0);
    expect(prisma.requirementAssignment.findMany).not.toHaveBeenCalled();
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'gives %s every partner row without reading assignments',
    async (role) => {
      const prisma = db();
      const rights = await partnerCallRights(
        prisma as unknown as PrismaService,
        as(role),
        [partnerRow(), partnerRow({ id: 's-2', candidate: { vendor: null } })],
      );
      expect([...rights]).toEqual([SUBMISSION]);
      expect(prisma.requirementAssignment.findMany).not.toHaveBeenCalled();
    },
  );

  it('skips the assignment read when a Recruiter owns every partner row', async () => {
    const prisma = db();
    const rights = await partnerCallRights(
      prisma as unknown as PrismaService,
      as('RECRUITER'),
      [partnerRow({ owner: { id: ME } })],
    );
    expect(rights.has(SUBMISSION)).toBe(true);
    expect(prisma.requirementAssignment.findMany).not.toHaveBeenCalled();
  });

  it('reads the caller’s own assignments on the page’s jobs, once per job', async () => {
    const prisma = db([REQUIREMENT]);
    const rights = await partnerCallRights(
      prisma as unknown as PrismaService,
      as('TL'),
      [
        partnerRow(),
        partnerRow({ id: 's-2' }),
        partnerRow({ id: 's-3', requirement: { id: 'r-2' } }),
      ],
    );
    expect(prisma.requirementAssignment.findMany).toHaveBeenCalledWith({
      where: {
        userId: ME,
        requirementId: { in: [REQUIREMENT, 'r-2'] }, // Not the jobs they only cover for a while (T-2486a).
        requirement: { covers: { none: { status: 'ACTIVE', toUserId: ME } } },
      },
      select: { requirementId: true },
    });
    expect([...rights].sort()).toEqual([SUBMISSION, 's-2'].sort());
  });
});

describe('partnerCallPeople (T-2474)', () => {
  it('reads who set and who picked only the called rows', async () => {
    const prisma = {
      submission: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: SUBMISSION,
            callStatusBy: { id: ME, name: 'Deepa' },
            pickedBy: { id: OTHER, name: 'Deepa TL' },
          },
        ]),
      },
    };
    const people = await partnerCallPeople(prisma as unknown as PrismaService, [
      { id: SUBMISSION, callStatusAt: AT, pickedAt: AT },
      { id: 's-2', callStatusAt: null, pickedAt: null },
    ]);
    expect(prisma.submission.findMany).toHaveBeenCalledWith({
      where: { id: { in: [SUBMISSION] } },
      select: {
        id: true,
        callStatusBy: { select: { id: true, name: true } },
        pickedBy: { select: { id: true, name: true } },
      },
    });
    expect(people.get(SUBMISSION)).toEqual({
      callStatusBy: { id: ME, name: 'Deepa' },
      pickedBy: { id: OTHER, name: 'Deepa TL' },
    });
    expect(people.has('s-2')).toBe(false);
  });

  it('reads nothing when no row was ever called', async () => {
    const prisma = { submission: { findMany: vi.fn() } };
    const people = await partnerCallPeople(prisma as unknown as PrismaService, [
      { id: SUBMISSION, callStatusAt: null, pickedAt: null },
    ]);
    expect(people.size).toBe(0);
    expect(prisma.submission.findMany).not.toHaveBeenCalled();
  });
});

/**
 * A transaction client holding one submission with `status` and `pickedById`, whose live candidate's newest contact
 * has `lastOutcome` (none by default; T-2494), marked do not contact or not (T-2510a).
 */
function txMock(
  status: string | null,
  pickedById: string | null = null,
  lastOutcome: string | null = null,
  doNotContact = false,
) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(1),
    // The candidate lock of `recordCallOutcome`: the candidate is live in the caller's agency.
    $queryRaw: vi.fn().mockResolvedValue([{ id: CANDIDATE }]),
    submission: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ callStatus: status, pickedById }),
      update: vi.fn().mockResolvedValue({}),
    },
    submissionCallChange: { create: vi.fn().mockResolvedValue({}) },
    candidateContact: {
      findFirst: vi.fn(({ where }: { where: { outcome?: string } }) => {
        if (where.outcome) {
          return Promise.resolve(doNotContact ? { id: 'dnc' } : null);
        }
        return Promise.resolve(lastOutcome ? { outcome: lastOutcome } : null);
      }),
      create: vi.fn().mockResolvedValue({}),
    },
  };
}

function dbWith(tx: ReturnType<typeof txMock>) {
  return {
    $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  } as unknown as PrismaService;
}

describe('setPartnerCallStatus (T-2474, D-22472 pattern)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(AT);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('locks the row, sets the status with who and when, picks on the first call, and logs from, to, note', async () => {
    const tx = txMock(null);
    const changed = await setPartnerCallStatus(dbWith(tx), {
      submissionId: SUBMISSION,
      candidateId: CANDIDATE,
      agencyId: AGENCY,
      to: 'INTERESTED',
      changedById: ME,
      note: 'Wants Pune',
    });
    expect(changed).toBe(true);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.calls[0]?.[0].join('?')).toContain('FOR UPDATE');
    expect(tx.submission.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: SUBMISSION },
      select: { callStatus: true, pickedById: true },
    });
    expect(tx.submission.update).toHaveBeenCalledWith({
      where: { id: SUBMISSION },
      data: {
        callStatus: 'INTERESTED',
        callStatusAt: AT,
        callStatusById: ME,
        pickedById: ME,
        pickedAt: AT,
      },
    });
    expect(tx.submissionCallChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStatus: null,
        toStatus: 'INTERESTED',
        note: 'Wants Pune',
        changedById: ME,
      },
    });
    // T-2494, T-2542aa: the call is copied to the candidate's contact log, after the submission lock: the one order.
    const first = tx.$executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(first[0].join('?')).toContain('FROM "submissions"');
    expect(first.slice(1)).toEqual([SUBMISSION]);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const lock = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(lock[0].join('?')).toContain('FROM "candidates"');
    expect(lock[0].join('?')).toContain('FOR UPDATE');
    expect(lock.slice(1)).toEqual([CANDIDATE, AGENCY]);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0] ?? 0,
    );
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
    expect(tx.candidateContact.create).toHaveBeenCalledWith({
      data: {
        candidateId: CANDIDATE,
        contactedById: ME,
        channel: 'CALL',
        outcome: 'INTERESTED',
        note: 'Wants Pune',
      },
    });
  });

  it('keeps the first picker on a later call by someone else', async () => {
    const tx = txMock('NOT_CONNECTED', OTHER);
    await setPartnerCallStatus(dbWith(tx), {
      submissionId: SUBMISSION,
      candidateId: CANDIDATE,
      agencyId: AGENCY,
      to: 'CONTACTED',
      changedById: ME,
      note: null,
    });
    expect(tx.submission.update).toHaveBeenCalledWith({
      where: { id: SUBMISSION },
      data: { callStatus: 'CONTACTED', callStatusAt: AT, callStatusById: ME },
    });
    expect(tx.submissionCallChange.create.mock.calls[0]?.[0].data).toEqual({
      submissionId: SUBMISSION,
      fromStatus: 'NOT_CONNECTED',
      toStatus: 'CONTACTED',
      note: null,
      changedById: ME,
    });
  });

  it.each([null, 'Called again'])(
    'changes nothing and logs nothing for the same status (note %j)',
    async (note) => {
      const tx = txMock('CONTACTED', OTHER);
      const changed = await setPartnerCallStatus(dbWith(tx), {
        submissionId: SUBMISSION,
        candidateId: CANDIDATE,
        agencyId: AGENCY,
        to: 'CONTACTED',
        changedById: ME,
        note,
      });
      expect(changed).toBe(false);
      expect(tx.submission.update).not.toHaveBeenCalled();
      expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
      // Nor any candidate contact (T-2494): the candidate is not even locked.
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.candidateContact.create).not.toHaveBeenCalled();
    },
  );

  it('logs the call but no contact when the candidate’s newest outcome is already the same (T-2494)', async () => {
    const tx = txMock('NOT_CONNECTED', OTHER, 'CONTACTED');
    const changed = await setPartnerCallStatus(dbWith(tx), {
      submissionId: SUBMISSION,
      candidateId: CANDIDATE,
      agencyId: AGENCY,
      to: 'CONTACTED',
      changedById: ME,
      note: 'Picked up',
    });
    expect(changed).toBe(true);
    expect(tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
    expect(tx.candidateContact.findFirst).toHaveBeenCalledWith({
      where: { candidateId: CANDIDATE },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { outcome: true },
    });
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });

  it('writes a contact when the newest outcome differs, carrying a null note (T-2494)', async () => {
    const tx = txMock('INTERESTED', OTHER, 'INTERESTED');
    await setPartnerCallStatus(dbWith(tx), {
      submissionId: SUBMISSION,
      candidateId: CANDIDATE,
      agencyId: AGENCY,
      to: 'NOT_INTERESTED',
      changedById: ME,
      note: null,
    });
    expect(tx.candidateContact.create.mock.calls[0]?.[0].data).toEqual({
      candidateId: CANDIDATE,
      contactedById: ME,
      channel: 'CALL',
      outcome: 'NOT_INTERESTED',
      note: null,
    });
  });

  it('logs the call and the status but no contact on a candidate marked do not contact (T-2510a, D-22516)', async () => {
    const tx = txMock('NOT_CONNECTED', null, 'DO_NOT_CONTACT', true);
    const changed = await setPartnerCallStatus(dbWith(tx), {
      submissionId: SUBMISSION,
      candidateId: CANDIDATE,
      agencyId: AGENCY,
      to: 'INTERESTED',
      changedById: ME,
      note: 'Called back',
    });
    expect(changed).toBe(true);
    expect(tx.submission.update.mock.calls[0]?.[0].data).toEqual({
      callStatus: 'INTERESTED',
      callStatusAt: AT,
      callStatusById: ME,
      pickedById: ME,
      pickedAt: AT,
    });
    expect(tx.submissionCallChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStatus: 'NOT_CONNECTED',
        toStatus: 'INTERESTED',
        note: 'Called back',
        changedById: ME,
      },
    });
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });

  it('writes no contact when the candidate is archived or of another agency (T-2494)', async () => {
    const tx = txMock(null);
    tx.$queryRaw.mockResolvedValueOnce([]);
    const changed = await setPartnerCallStatus(dbWith(tx), {
      submissionId: SUBMISSION,
      candidateId: CANDIDATE,
      agencyId: AGENCY,
      to: 'INTERESTED',
      changedById: ME,
      note: null,
    });
    expect(changed).toBe(true);
    expect(tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
    expect(tx.candidateContact.findFirst).not.toHaveBeenCalled();
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });
});

describe('carryPartnerCallStatus (T-2543, D-22543)', () => {
  const FIRST = new Date('2026-12-10T06:00:00Z');
  const LAST = new Date('2026-12-12T06:00:00Z');
  const FOUR = {
    in: ['NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED'],
  };
  const setup = (
    calls: { outcome: string; createdAt: Date; contactedById: string }[],
    other: { id: string } | null = null,
  ) => {
    const base = txMock(null);
    const tx = {
      ...base,
      submission: {
        ...base.submission,
        findFirst: vi.fn().mockResolvedValue(other),
      },
      candidateContact: {
        findFirst: vi.fn(
          ({ orderBy }: { orderBy: { createdAt?: string }[] }) => {
            const call =
              orderBy[0]?.createdAt === 'desc' ? calls.at(-1) : calls[0];
            return Promise.resolve(
              call ? { note: `note of ${call.contactedById}`, ...call } : null,
            );
          },
        ),
        create: vi.fn(),
      },
    };
    return {
      tx,
      carry: () =>
        carryPartnerCallStatus(tx as never, {
          id: SUBMISSION,
          candidateId: CANDIDATE,
        }),
    };
  };

  it('writes the last call with its own caller and time, and the first caller as Picked by', async () => {
    const { tx, carry } = setup([
      { outcome: 'NOT_CONNECTED', createdAt: FIRST, contactedById: OTHER },
      { outcome: 'INTERESTED', createdAt: LAST, contactedById: ME },
    ]);
    expect(await carry()).toBe(true);
    expect(tx.candidateContact.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { candidateId: CANDIDATE, outcome: FOUR },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    expect(tx.candidateContact.findFirst.mock.calls[1]?.[0]).toMatchObject({
      where: { candidateId: CANDIDATE, outcome: FOUR },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(tx.submission.update).toHaveBeenCalledWith({
      where: { id: SUBMISSION },
      data: {
        callStatus: 'INTERESTED',
        callStatusAt: LAST,
        callStatusById: ME,
        pickedById: OTHER,
        pickedAt: FIRST,
      },
    });
    expect(tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
    expect(tx.submissionCallChange.create).toHaveBeenCalledWith({
      data: {
        submissionId: SUBMISSION,
        fromStatus: null,
        toStatus: 'INTERESTED',
        note: `note of ${ME}`,
        changedById: ME,
        createdAt: LAST,
      },
    });
    // The contact is where the call came from, so no second one is written.
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });

  it('one call is both the status and the pick', async () => {
    const { tx, carry } = setup([
      { outcome: 'CONTACTED', createdAt: LAST, contactedById: ME },
    ]);
    expect(await carry()).toBe(true);
    expect(tx.submission.update.mock.calls[0]?.[0].data).toMatchObject({
      callStatusById: ME,
      pickedById: ME,
      pickedAt: LAST,
    });
  });

  it('writes nothing when nobody called', async () => {
    const { tx, carry } = setup([]);
    expect(await carry()).toBe(false);
    expect(tx.submission.update).not.toHaveBeenCalled();
    expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
  });

  it('writes nothing while another live submission stands: those calls are that row’s', async () => {
    const { tx, carry } = setup(
      [{ outcome: 'INTERESTED', createdAt: LAST, contactedById: ME }],
      { id: 'other' },
    );
    expect(await carry()).toBe(false);
    expect(tx.submission.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          LIVE_SUBMISSION,
          { candidateId: CANDIDATE, id: { not: SUBMISSION } },
        ],
      },
      select: { id: true },
    });
    expect(tx.submission.update).not.toHaveBeenCalled();
  });
});

describe('partnerCallLog (T-2474)', () => {
  it('pages the calls newest first, one where for rows and count', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'c-2',
        fromStatus: 'NOT_CONNECTED',
        toStatus: 'INTERESTED',
        note: 'Second try',
        createdAt: AT,
        changedBy: { id: ME, name: 'Deepa' },
      },
      {
        id: 'c-1',
        fromStatus: null,
        toStatus: 'NOT_CONNECTED',
        note: null,
        createdAt: new Date('2026-12-14T06:00:00Z'),
        changedBy: { id: OTHER, name: 'Deepa TL' },
      },
    ]);
    const count = vi.fn().mockResolvedValue(12);
    const $transaction = vi.fn((ops: Promise<unknown>[], _options?: unknown) =>
      Promise.all(ops),
    );
    const prisma = {
      submissionCallChange: { findMany, count },
      $transaction,
    } as unknown as PrismaService;
    const page = await partnerCallLog(prisma, SUBMISSION, {
      page: 2,
      pageSize: 10,
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { submissionId: SUBMISSION },
      select: {
        id: true,
        fromStatus: true,
        toStatus: true,
        note: true,
        createdAt: true,
        changedBy: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 10,
      take: 10,
    });
    expect(count).toHaveBeenCalledWith({ where: { submissionId: SUBMISSION } });
    expect($transaction.mock.calls[0]?.[1]).toEqual(READ_TRANSACTION);
    expect(page).toEqual({
      items: [
        {
          id: 'c-2',
          fromStatus: 'NOT_CONNECTED',
          toStatus: 'INTERESTED',
          note: 'Second try',
          createdAt: AT.toISOString(),
          changedBy: { id: ME, name: 'Deepa' },
        },
        {
          id: 'c-1',
          fromStatus: null,
          toStatus: 'NOT_CONNECTED',
          note: null,
          createdAt: '2026-12-14T06:00:00.000Z',
          changedBy: { id: OTHER, name: 'Deepa TL' },
        },
      ],
      total: 12,
      page: 2,
      pageSize: 10,
    });
  });

  it('answers an empty page past the end', async () => {
    const prisma = {
      submissionCallChange: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(3),
      },
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    expect(
      await partnerCallLog(prisma, SUBMISSION, { page: 9, pageSize: 20 }),
    ).toEqual({ items: [], total: 3, page: 9, pageSize: 20 });
  });
});

describe('SubmissionsService partner call status (T-2474, D-22474)', () => {
  const row = (
    over: { ownerId?: string; callStatus?: string | null } = {},
  ) => ({
    id: SUBMISSION,
    stage: 'SCREENING',
    status: null,
    postInterviewStatus: null,
    callStatus: over.callStatus ?? null,
    callStatusAt: over.callStatus ? AT : null,
    pickedAt: over.callStatus ? AT : null,
    createdAt: new Date('2026-10-09T10:00:00Z'),
    candidate: {
      id: 'c',
      code: 1,
      name: 'Deepa',
      currentCompany: null,
      vendor: { id: VENDOR_ID, code: 4, name: 'Deepa Staffing' },
    },
    requirement: {
      id: REQUIREMENT,
      code: 3,
      title: 'Telecaller',
      client: {
        id: OTHER,
        name: 'Deepa Textiles',
        managerId: OTHER,
        manager: { id: OTHER, name: 'Deepa Manager' },
        onboardingOwner: null,
        agency: { onboardingOwner: null },
        submissionCustomFields: [],
      },
    },
    owner: { id: over.ownerId ?? OTHER, name: 'Deepa' },
    clientFieldAnswers: null,
    _count: { stageChanges: 0 },
    stageChanges: [],
    stageRequests: [],
    interviews: [] as { id: string }[],
  });

  function setup(
    opts: {
      found?: boolean;
      ownerId?: string;
      before?: string | null;
      assigned?: string[];
    } = {},
  ) {
    const tx = txMock(opts.before ?? null);
    const prisma = {
      submission: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(
            opts.found === false
              ? null
              : row({ ownerId: opts.ownerId, callStatus: opts.before ?? null }),
          )
          .mockResolvedValue(
            row({ ownerId: opts.ownerId, callStatus: 'INTERESTED' }),
          ),
        // The people of the called row (`partnerCallPeople`).
        findMany: vi.fn().mockResolvedValue([
          {
            id: SUBMISSION,
            callStatusBy: { id: ME, name: 'Deepa' },
            pickedBy: { id: ME, name: 'Deepa' },
          },
        ]),
      },
      requirementAssignment: {
        findMany: vi
          .fn()
          .mockResolvedValue(
            (opts.assigned ?? []).map((requirementId) => ({ requirementId })),
          ),
      },
      submissionPostInterviewChange: { findMany: vi.fn() },
      submissionCallChange: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof tx) => Promise<unknown>)(tx),
      ),
    };
    const service = new SubmissionsService(
      prisma as unknown as PrismaService,
      {} as PrescreeningService,
      {} as FeeRevisionsService,
      { get: vi.fn().mockResolvedValue(30) } as never,
    );
    return { prisma, tx, service };
  }

  const whereFor = (role: Role) => ({
    AND: [
      { id: SUBMISSION },
      partnerSubmissionScope(as(role)),
      VENDOR_ORIGIN,
      LIVE_SUBMISSION,
    ],
  });

  it.each<Role>(['BOSS', 'MANAGER'])(
    'lets %s log a call on any partner application in partner scope',
    async (role) => {
      const { prisma, tx, service } = setup();
      const res = await service.setCallStatus(as(role), SUBMISSION, {
        status: 'INTERESTED',
        note: 'Wants Pune',
      });
      expect(prisma.submission.findFirst.mock.calls[0]?.[0].where).toEqual(
        whereFor(role),
      );
      expect(tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
      expect(prisma.requirementAssignment.findMany).not.toHaveBeenCalled();
      expect(res).toMatchObject({
        callStatus: 'INTERESTED',
        callStatusBy: { id: ME, name: 'Deepa' },
        pickedBy: { id: ME, name: 'Deepa' },
        canLogCall: true,
      });
    },
  );

  it('the Manager’s lookup reaches the rows of the vendors they own', () => {
    expect(whereFor('MANAGER').AND[1]).toEqual({
      OR: [
        { requirement: { client: { managerId: ME } } },
        { candidate: { vendor: { ownerId: ME } } },
      ],
    });
  });

  it.each<Role>(['TL', 'RECRUITER'])(
    'lets a %s who owns the row log a call',
    async (role) => {
      const { tx, service } = setup({ ownerId: ME });
      await service.setCallStatus(as(role), SUBMISSION, {
        status: 'NOT_CONNECTED',
      });
      expect(tx.submissionCallChange.create.mock.calls[0]?.[0].data).toEqual({
        submissionId: SUBMISSION,
        fromStatus: null,
        toStatus: 'NOT_CONNECTED',
        note: null,
        changedById: ME,
      });
    },
  );

  it.each<Role>(['TL', 'RECRUITER'])(
    'lets a %s put on the requirement log a call',
    async (role) => {
      const { prisma, tx, service } = setup({ assigned: [REQUIREMENT] });
      await service.setCallStatus(as(role), SUBMISSION, {
        status: 'CONTACTED',
      });
      expect(prisma.requirementAssignment.findMany).toHaveBeenCalledWith({
        where: {
          userId: ME,
          requirementId: { in: [REQUIREMENT] },
          requirement: { covers: { none: { status: 'ACTIVE', toUserId: ME } } },
        },
        select: { requirementId: true },
      });
      expect(tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
    },
  );

  it.each<Role>(['TL', 'RECRUITER'])(
    'refuses (403) a %s who reads the row but neither owns it nor is on its job',
    async (role) => {
      const { tx, service } = setup();
      await expect(
        service.setCallStatus(as(role), SUBMISSION, { status: 'CONTACTED' }),
      ).rejects.toThrow(new ForbiddenException(PARTNER_CALL_FORBIDDEN));
      expect(tx.submission.update).not.toHaveBeenCalled();
      expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
    },
  );

  it('refuses (403) Accounts even on a row it could somehow read', async () => {
    const { tx, service } = setup({ ownerId: ME, assigned: [REQUIREMENT] });
    await expect(
      service.setCallStatus(as('ACCOUNTS'), SUBMISSION, {
        status: 'CONTACTED',
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'answers 404 to %s for a staff, out-of-scope or archived submission',
    async (role) => {
      const { tx, service } = setup({ found: false });
      await expect(
        service.setCallStatus(as(role), SUBMISSION, { status: 'CONTACTED' }),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
    },
  );

  it('the same status again writes nothing and answers the row', async () => {
    const { tx, service } = setup({ before: 'INTERESTED' });
    const res = await service.setCallStatus(as('BOSS'), SUBMISSION, {
      status: 'INTERESTED',
      note: 'again',
    });
    expect(tx.submission.update).not.toHaveBeenCalled();
    expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
    expect(res.callStatus).toBe('INTERESTED');
  });

  it('an Interested call copies one INTERESTED contact to the row’s candidate, bound to the caller’s agency (T-2494)', async () => {
    const { tx, service } = setup();
    await service.setCallStatus(as('BOSS'), SUBMISSION, {
      status: 'INTERESTED',
      note: 'Wants Pune',
    });
    const lock = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(lock[0].join('?')).toContain('"archivedAt" IS NULL');
    expect(lock.slice(1)).toEqual(['c', AGENCY]);
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
    expect(tx.candidateContact.create).toHaveBeenCalledWith({
      data: {
        candidateId: 'c',
        contactedById: ME,
        channel: 'CALL',
        outcome: 'INTERESTED',
        note: 'Wants Pune',
      },
    });
  });

  it('a refused (403) or out-of-scope (404) call writes no contact (T-2494)', async () => {
    const refused = setup();
    await expect(
      refused.service.setCallStatus(as('RECRUITER'), SUBMISSION, {
        status: 'INTERESTED',
      }),
    ).rejects.toThrow(ForbiddenException);
    const missing = setup({ found: false });
    await expect(
      missing.service.setCallStatus(as('BOSS'), SUBMISSION, {
        status: 'INTERESTED',
      }),
    ).rejects.toThrow(NotFoundException);
    for (const { tx } of [refused, missing]) {
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.candidateContact.create).not.toHaveBeenCalled();
    }
  });

  it('pages the call log in partner scope', async () => {
    const { prisma, service } = setup();
    const page = await service.callLog(as('RECRUITER'), SUBMISSION, {
      page: 1,
      pageSize: 20,
    });
    expect(prisma.submission.findFirst.mock.calls[0]?.[0].where).toEqual(
      whereFor('RECRUITER'),
    );
    expect(
      prisma.submissionCallChange.findMany.mock.calls[0]?.[0].where,
    ).toEqual({ submissionId: SUBMISSION });
    expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
  });

  it('answers 404 for the call log of a row outside partner scope', async () => {
    const { prisma, service } = setup({ found: false });
    await expect(
      service.callLog(as('TL'), SUBMISSION, { page: 1, pageSize: 20 }),
    ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
    expect(prisma.submissionCallChange.findMany).not.toHaveBeenCalled();
  });

  describe('the assigned recruiter reads the row (T-2483, D-22483)', () => {
    type StoredOpts = {
      ownerId?: string;
      assigned?: string[];
      agencyId?: string;
      vendorId?: string | null;
      /** The row owner's line and branch (a TL's team member, a branch colleague; T-2486). */
      ownerReportsToId?: string | null;
      ownerBranch?: string | null;
      /** The vendor's Manager and the client's Manager (default OTHER). */
      vendorOwnerId?: string;
      clientManagerId?: string;
    };

    /** The stored submission: a vendor's candidate on OTHER's client, owned by `ownerId`, with these people on the job. */
    const stored = (opts: StoredOpts = {}) => ({
      id: SUBMISSION,
      archivedAt: null,
      ownerId: opts.ownerId ?? OTHER,
      owner: {
        id: opts.ownerId ?? OTHER,
        reportsToId: opts.ownerReportsToId ?? null,
        branch: opts.ownerBranch ?? null,
        agencyId: AGENCY,
      },
      candidate: {
        archivedAt: null,
        vendorId: opts.vendorId === undefined ? VENDOR_ID : opts.vendorId,
        vendor: { ownerId: opts.vendorOwnerId ?? OTHER },
      },
      requirement: {
        archivedAt: null,
        assignments: (opts.assigned ?? []).map((userId) => ({ userId })),
        covers: [],
        client: {
          agencyId: opts.agencyId ?? AGENCY,
          managerId: opts.clientManagerId ?? OTHER,
        },
      },
    });

    /** `setup`, with the row lookup answering only when the real `where` matches the stored row. */
    function scoped(opts: StoredOpts = {}) {
      const ctx = setup({
        ownerId: opts.ownerId,
        // The rights read answers the caller's own assignments on the job.
        assigned: (opts.assigned ?? []).includes(ME) ? [REQUIREMENT] : [],
      });
      const db = stored(opts);
      ctx.prisma.submission.findFirst
        .mockReset()
        .mockImplementation((args: { where: unknown }) =>
          Promise.resolve(
            matchesRow(args.where, db)
              ? row({ ownerId: opts.ownerId, callStatus: null })
              : null,
          ),
        );
      return ctx;
    }

    it.each<Role>(['TL', 'RECRUITER'])(
      'a %s put on the job who does not own the row finds it and logs a call',
      async (role) => {
        const { prisma, tx, service } = scoped({ assigned: [ME] });
        const res = await service.setCallStatus(as(role), SUBMISSION, {
          status: 'CONTACTED',
        });
        expect(prisma.submission.findFirst.mock.calls[0]?.[0].where).toEqual(
          whereFor(role),
        );
        expect(tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
        expect(res.canLogCall).toBe(true);
      },
    );

    it.each<Role>(['TL', 'RECRUITER'])(
      'a %s put on the job reads its call log',
      async (role) => {
        const { prisma, service } = scoped({ assigned: [ME] });
        await service.callLog(as(role), SUBMISSION, { page: 1, pageSize: 20 });
        expect(prisma.submissionCallChange.findMany).toHaveBeenCalledTimes(1);
      },
    );

    it.each<Role>(['TL', 'RECRUITER'])(
      'a %s neither owning the row nor on the job gets 404 on both routes, nothing written',
      async (role) => {
        const { prisma, tx, service } = scoped({ assigned: [OTHER] });
        await expect(
          service.setCallStatus(as(role), SUBMISSION, { status: 'CONTACTED' }),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        await expect(
          service.callLog(as(role), SUBMISSION, { page: 1, pageSize: 20 }),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
        expect(prisma.submissionCallChange.findMany).not.toHaveBeenCalled();
      },
    );

    it.each<Role>(['TL', 'RECRUITER'])(
      'the %s who owns the row still finds it and logs, without being on the job',
      async (role) => {
        const { tx, service } = scoped({ ownerId: ME });
        await service.setCallStatus(as(role), SUBMISSION, {
          status: 'CONTACTED',
        });
        expect(tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
      },
    );

    it.each<Role>(['TL', 'RECRUITER'])(
      'a %s on a job of another agency gets 404 (the term is agency-bound)',
      async (role) => {
        const { tx, service } = scoped({
          assigned: [ME],
          agencyId: '00000000-0000-4000-8000-000000000002',
        });
        await expect(
          service.setCallStatus(as(role), SUBMISSION, { status: 'CONTACTED' }),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
      },
    );

    it.each<Role>(['TL', 'RECRUITER'])(
      'a %s on the job still gets 404 for a staff submission (vendor origin only)',
      async (role) => {
        const { tx, service } = scoped({ assigned: [ME], vendorId: null });
        await expect(
          service.setCallStatus(as(role), SUBMISSION, { status: 'CONTACTED' }),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        expect(tx.submissionCallChange.create).not.toHaveBeenCalled();
      },
    );

    it('the Owner still finds any partner row of the agency and logs', async () => {
      const { tx, service } = scoped();
      await service.setCallStatus(as('BOSS'), SUBMISSION, {
        status: 'CONTACTED',
      });
      expect(tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
    });

    it('a Manager is unchanged: the client’s Manager finds it, another Manager on the job does not', async () => {
      const own = scoped();
      await own.service.setCallStatus(as('MANAGER', OTHER), SUBMISSION, {
        status: 'CONTACTED',
      });
      expect(own.tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
      // Being put on the job is not a Manager term.
      const other = scoped({ assigned: [ME] });
      await expect(
        other.service.setCallStatus(as('MANAGER'), SUBMISSION, {
          status: 'CONTACTED',
        }),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
    });

    describe('only the Owner, the vendor, the row and job recruiters and the two Managers read it (T-2486, D-22486)', () => {
      const REPORT = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
      type Wide = ReturnType<typeof as> & {
        recordScope?: RecordScope;
        branch?: string;
      };
      const expect404 = async (
        caller: Wide,
        ctx: ReturnType<typeof scoped>,
      ) => {
        await expect(
          ctx.service.setCallStatus(caller, SUBMISSION, {
            status: 'CONTACTED',
          }),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        await expect(
          ctx.service.callLog(caller, SUBMISSION, { page: 1, pageSize: 20 }),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        expect(ctx.tx.submission.update).not.toHaveBeenCalled();
        expect(ctx.tx.submissionCallChange.create).not.toHaveBeenCalled();
        expect(ctx.prisma.submissionCallChange.findMany).not.toHaveBeenCalled();
      };
      const expectRead = async (
        caller: Wide,
        ctx: ReturnType<typeof scoped>,
      ) => {
        const page = await ctx.service.callLog(caller, SUBMISSION, {
          page: 1,
          pageSize: 20,
        });
        expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
        expect(
          ctx.prisma.submissionCallChange.findMany.mock.calls[0]?.[0].where,
        ).toEqual({ submissionId: SUBMISSION });
        await ctx.service.setCallStatus(caller, SUBMISSION, {
          status: 'CONTACTED',
        });
        expect(ctx.tx.submissionCallChange.create).toHaveBeenCalledTimes(1);
      };

      it('a TL gets 404 on a row of their team member (the team no longer reaches it)', async () => {
        const ctx = scoped({ ownerId: REPORT, ownerReportsToId: ME });
        await expect404(as('TL'), ctx);
        const where = ctx.prisma.submission.findFirst.mock.calls[0]?.[0].where;
        expect(where).toEqual(whereFor('TL'));
        expect(JSON.stringify(where)).not.toContain('reportsToId');
      });

      it('a TL with record scope TEAM still gets 404 on the team member’s row', async () => {
        await expect404(
          { ...as('TL'), recordScope: 'TEAM' as const },
          scoped({ ownerId: REPORT, ownerReportsToId: ME }),
        );
      });

      it('a BRANCH-scope Recruiter gets 404 on a branch colleague’s row', async () => {
        const ctx = scoped({ ownerId: REPORT, ownerBranch: 'pune' });
        await expect404(
          {
            ...as('RECRUITER'),
            recordScope: 'BRANCH' as const,
            branch: 'Pune',
          },
          ctx,
        );
        expect(
          JSON.stringify(ctx.prisma.submission.findFirst.mock.calls[0]?.[0]),
        ).not.toContain('branch');
      });

      it.each<Role>(['TL', 'RECRUITER'])(
        'an AGENCY-scope %s gets 404 on another recruiter’s row of the agency',
        async (role) => {
          await expect404(
            { ...as(role), recordScope: 'AGENCY' as const },
            scoped({ ownerId: REPORT }),
          );
        },
      );

      it('an unassigned Recruiter gets 404 even when someone else is on the job', async () => {
        await expect404(
          as('RECRUITER'),
          scoped({ ownerId: REPORT, assigned: [REPORT] }),
        );
      });

      it('the Owner reads the row and its call log', async () => {
        await expectRead(as('BOSS'), scoped({ ownerId: REPORT }));
      });

      it('the vendor’s Manager reads it on another Manager’s client', async () => {
        await expectRead(
          as('MANAGER'),
          scoped({
            ownerId: REPORT,
            vendorOwnerId: ME,
            clientManagerId: OTHER,
          }),
        );
      });

      it('the client’s Manager reads it for a vendor another Manager owns', async () => {
        await expectRead(
          as('MANAGER'),
          scoped({
            ownerId: REPORT,
            vendorOwnerId: OTHER,
            clientManagerId: ME,
          }),
        );
      });

      it.each<Role>(['TL', 'RECRUITER'])(
        'a %s assigned to the job reads it even with a wide record scope',
        async (role) => {
          await expectRead(
            { ...as(role), recordScope: 'AGENCY' as const },
            scoped({ ownerId: REPORT, assigned: [ME] }),
          );
        },
      );

      it('the row’s own recruiter reads it without being on the job', async () => {
        await expectRead(as('RECRUITER'), scoped({ ownerId: ME }));
      });
    });

    describe('T-2494 partner read: the row link opens for the partner scope, read only', () => {
      /** Adds the stage log reads `stageChanges` needs to a `scoped` context. */
      const withStageLog = (ctx: ReturnType<typeof scoped>) => {
        const stageLog = {
          findMany: vi.fn().mockResolvedValue([]),
          count: vi.fn().mockResolvedValue(0),
        };
        Object.assign(ctx.prisma, { submissionStageChange: stageLog });
        return stageLog;
      };

      it.each<Role>(['TL', 'RECRUITER'])(
        'a %s put only on the job opens the partner row through submission scope (T-2486a)',
        async (role) => {
          const { prisma, service } = scoped({
            ownerId: OTHER,
            assigned: [ME],
          });
          const res = await service.findOne(as(role), SUBMISSION);
          expect(res.id).toBe(SUBMISSION);
          expect(res.canLogCall).toBe(true);
          const calls = prisma.submission.findFirst.mock.calls;
          expect(calls).toHaveLength(1);
          expect(calls[0]?.[0].where).toEqual({
            AND: [
              { id: SUBMISSION },
              submissionScope(as(role)),
              LIVE_SUBMISSION,
            ],
          });
        },
      );

      it('the vendor’s Manager opens it through the partner scope, after submission scope finds nothing', async () => {
        const { prisma, service } = scoped({ vendorOwnerId: ME });
        await expect(
          service.findOne(as('MANAGER'), SUBMISSION),
        ).resolves.toMatchObject({ id: SUBMISSION });
        const calls = prisma.submission.findFirst.mock.calls;
        expect(calls).toHaveLength(2);
        expect(calls[1]?.[0].where).toEqual(whereFor('MANAGER'));
      });

      it.each<RecordScope>(['TEAM', 'BRANCH', 'AGENCY'])(
        'a TL over the row’s recruiter gets 404 on the row by its id at record scope %s (T-2486a)',
        async (recordScope) => {
          const ctx = scoped({
            ownerId: OTHER,
            ownerReportsToId: ME,
            ownerBranch: 'Pune',
          });
          await expect(
            ctx.service.findOne(
              { ...as('TL'), recordScope, branch: 'Pune' } as never,
              SUBMISSION,
            ),
          ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        },
      );

      it('a TL still opens a staff row of their recruiter (T-2486a)', async () => {
        const ctx = scoped({
          ownerId: OTHER,
          ownerReportsToId: ME,
          vendorId: null,
        });
        await expect(
          ctx.service.findOne(as('TL'), SUBMISSION),
        ).resolves.toMatchObject({ id: SUBMISSION });
      });

      it('the assigned recruiter reads the stage log of the partner row', async () => {
        const ctx = scoped({ ownerId: OTHER, assigned: [ME] });
        const stageLog = withStageLog(ctx);
        const page = await ctx.service.stageChanges(
          as('RECRUITER'),
          SUBMISSION,
          {
            page: 1,
            pageSize: 20,
          },
        );
        expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
        expect(stageLog.findMany.mock.calls[0]?.[0].where).toEqual({
          submissionId: SUBMISSION,
        });
      });

      it.each<Role>(['TL', 'RECRUITER'])(
        'a %s neither owning the row nor on the job gets 404 on the row and its stage log',
        async (role) => {
          const ctx = scoped({ ownerId: OTHER, assigned: [OTHER] });
          const stageLog = withStageLog(ctx);
          await expect(
            ctx.service.findOne(as(role), SUBMISSION),
          ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
          await expect(
            ctx.service.stageChanges(as(role), SUBMISSION, {
              page: 1,
              pageSize: 20,
            }),
          ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
          expect(stageLog.findMany).not.toHaveBeenCalled();
        },
      );

      it('a staff row outside submission scope still 404s for a recruiter on its job', async () => {
        const ctx = scoped({ ownerId: OTHER, assigned: [ME], vendorId: null });
        await expect(
          ctx.service.findOne(as('RECRUITER'), SUBMISSION),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      });

      it('a partner row of another agency 404s for a recruiter on that job', async () => {
        const ctx = scoped({
          ownerId: OTHER,
          assigned: [ME],
          agencyId: '00000000-0000-4000-8000-000000000002',
        });
        await expect(
          ctx.service.findOne(as('RECRUITER'), SUBMISSION),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      });

      it('the row’s own recruiter opens it through submission scope alone', async () => {
        const { prisma, service } = scoped({ ownerId: ME });
        await service.findOne(as('RECRUITER'), SUBMISSION);
        expect(prisma.submission.findFirst).toHaveBeenCalledTimes(1);
      });

      it.each<Role>(['TL', 'RECRUITER'])(
        'a %s on the job edits the row but not the reference remark, which is its recruiter’s (T-2518, D-22518)',
        async (role) => {
          const ctx = scoped({ ownerId: OTHER, assigned: [ME] });
          await expect(
            ctx.service.setReferenceRemark(as(role), SUBMISSION, {
              remark: 'Deepa called',
            }),
          ).rejects.toMatchObject({ status: 403 });
          // Looked up once, in `submissionWriteScope`.
          expect(
            ctx.prisma.submission.findFirst.mock.calls.map((c) => c[0].where),
          ).toEqual([
            {
              AND: [
                { id: SUBMISSION },
                submissionWriteScope(as(role)),
                LIVE_SUBMISSION,
              ],
            },
          ]);
          expect(ctx.tx.submission.update).not.toHaveBeenCalled();
        },
      );

      it('the vendor’s Manager reads the row and may not move it: 404 (T-2518)', async () => {
        const ctx = scoped({ vendorOwnerId: ME });
        await expect(
          ctx.service.move(as('MANAGER'), SUBMISSION, { stage: 'SCREENING' }),
        ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
        expect(ctx.tx.submission.update).not.toHaveBeenCalled();
      });

      it('a database error in the staff lookup is not turned into a partner read', async () => {
        const ctx = scoped({ ownerId: OTHER, assigned: [ME] });
        ctx.prisma.submission.findFirst
          .mockReset()
          .mockRejectedValueOnce(new Error('db down'));
        await expect(
          ctx.service.findOne(as('RECRUITER'), SUBMISSION),
        ).rejects.toThrow('db down');
        expect(ctx.prisma.submission.findFirst).toHaveBeenCalledTimes(1);
      });
    });
  });
});
