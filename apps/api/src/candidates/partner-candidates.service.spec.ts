import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import {
  candidateWriteScope,
  partnerCandidateScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { NOT_CONNECTED_WITHOUT_NOTE } from './call-outcome-contact.js';
import { NO_CANDIDATE } from './candidate-visible.js';
import {
  ON_A_JOB,
  PartnerCandidatesService,
} from './partner-candidates.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const ID = '8d9e0f1a-2b3c-4d5e-8f6a-7b8c9d0e1f2a';
const FOUR = {
  in: ['NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED'],
};
const DNC = { outcome: 'DO_NOT_CONTACT', reversal: null };
const FIRST = new Date('2026-12-10T06:00:00Z');
const LAST = new Date('2026-12-12T06:00:00Z');
const as = (role: Role) =>
  ({ id: ME, role, agencyId: AGENCY, reportsToId: null }) as never;
const page = (over: object = {}) => ({ page: 1, pageSize: 25, ...over });

const row = (id = ID) => ({
  id,
  code: 7,
  name: 'Deepa',
  createdAt: FIRST,
  vendor: { id: 'v1', code: 4, name: 'Deepa Staffing' },
  phone: '9876543210',
  currentLocation: 'Pune',
  education: 'B.Com',
  sector: 'Retail',
  experienceMonths: 0,
  currentCompany: null,
  currentCtcPaise: 0,
  customFields: {},
});

type Call = {
  candidateId: string;
  outcome: string;
  createdAt: Date;
  contactedBy: { id: string; name: string };
};
const call = (outcome: string, createdAt: Date, name: string): Call => ({
  candidateId: ID,
  outcome,
  createdAt,
  contactedBy: { id: `id-${name}`, name },
});

function setup(
  opts: {
    rows?: ReturnType<typeof row>[];
    /** Oldest first. */
    calls?: Call[];
    doNotContact?: boolean;
    writable?: boolean;
    /** The write: the candidate in scope and live, and the live submission it has. */
    found?: boolean;
    onJob?: boolean;
    newest?: string | null;
  } = {},
) {
  const rows = opts.rows ?? [row()];
  const calls = opts.calls ?? [];
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([{ id: ID }]),
    candidate: {
      findFirst: vi.fn().mockResolvedValue(opts.found === false ? null : row()),
    },
    submission: {
      findFirst: vi.fn().mockResolvedValue(opts.onJob ? { id: 's' } : null),
    },
    candidateContact: {
      findFirst: vi.fn(({ where }: { where: { outcome?: string } }) => {
        if (where.outcome) {
          return Promise.resolve(
            opts.doNotContact
              ? {
                  id: 'dnc',
                  createdAt: FIRST,
                  contactedBy: { id: 'x', name: 'Deepa TL' },
                }
              : null,
          );
        }
        return Promise.resolve(opts.newest ? { outcome: opts.newest } : null);
      }),
      create: vi.fn(),
    },
  };
  const prisma = {
    candidate: {
      findMany: vi.fn(({ select }: { select: object }) =>
        Promise.resolve(
          Object.keys(select).length === 1
            ? opts.writable === false
              ? []
              : rows.map(({ id }) => ({ id }))
            : rows,
        ),
      ),
      count: vi.fn().mockResolvedValue(rows.length),
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.found === false ? null : { id: ID }),
    },
    candidateContact: {
      findMany: vi.fn(
        ({
          where,
          orderBy,
        }: {
          where: { outcome?: unknown };
          orderBy?: { createdAt?: string }[];
        }) => {
          if (where.outcome === 'DO_NOT_CONTACT') {
            return Promise.resolve(
              opts.doNotContact ? [{ candidateId: ID }] : [],
            );
          }
          const newestFirst = orderBy?.[0]?.createdAt === 'desc';
          const one = newestFirst ? calls.at(-1) : calls[0];
          return Promise.resolve(one ? [one] : []);
        },
      ),
      count: vi.fn().mockResolvedValue(calls.length),
    },
    customField: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (client: typeof tx) => Promise<unknown>)(tx),
    ),
  };
  return {
    prisma,
    tx,
    service: new PartnerCandidatesService(prisma as unknown as PrismaService),
  };
}

/** Vendor candidates in the caller's scope, not archived, on no live job. */
const jobless = (role: Role) => ({
  AND: [
    partnerCandidateScope(as(role)),
    { archivedAt: null },
    { submissions: { none: LIVE_SUBMISSION } },
  ],
});

describe('PartnerCandidatesService.list (T-2543, D-22543)', () => {
  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'reads the %s’s scope, newest first, page and count alike',
    async (role) => {
      const { prisma, service } = setup();
      const res = await service.list(as(role), page({ page: 3 }));
      const where = { AND: [jobless(role)] };
      expect(prisma.candidate.findMany.mock.calls[0]?.[0]).toMatchObject({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 50,
        take: 25,
      });
      expect(prisma.candidate.count).toHaveBeenCalledWith({ where });
      expect(res).toMatchObject({ total: 1, page: 3, pageSize: 25 });
    },
  );

  it('filters by the latest call status', async () => {
    const { prisma, service } = setup();
    await service.list(as('BOSS'), page({ callStatus: 'INTERESTED' }));
    expect(prisma.candidate.count).toHaveBeenCalledWith({
      where: {
        AND: [jobless('BOSS'), { latestCall: { outcome: 'INTERESTED' } }],
      },
    });
  });

  it('"none" keeps the ones nobody called, without do not contact', async () => {
    const { prisma, service } = setup();
    await service.list(as('BOSS'), page({ callStatus: 'none' }));
    expect(prisma.candidate.count).toHaveBeenCalledWith({
      where: {
        AND: [
          jobless('BOSS'),
          { latestCall: { outcome: null } },
          { contacts: { none: DNC } },
        ],
      },
    });
  });

  it('searches name and phone', async () => {
    const { prisma, service } = setup();
    await service.list(as('BOSS'), page({ q: '98765 43210' }));
    const where = JSON.stringify(prisma.candidate.count.mock.calls[0]?.[0]);
    expect(where).toContain('"phone":{"contains":"9876543210"}');
  });

  it('answers with the profile, the latest call and who made the first', async () => {
    const { prisma, service } = setup({
      calls: [
        call('NOT_CONNECTED', FIRST, 'Deepa First'),
        call('INTERESTED', LAST, 'Deepa Last'),
      ],
    });
    const { items } = await service.list(as('RECRUITER'), page());
    expect(items).toEqual([
      {
        id: ID,
        code: 7,
        name: 'Deepa',
        vendor: { id: 'v1', code: 4, name: 'Deepa Staffing' },
        partnerCandidate: {
          phone: '9876543210',
          location: 'Pune',
          qualification: 'B.Com',
          industry: 'Retail',
          experienceMonths: 0,
          currentCompany: null,
          currentCtcPaise: 0,
          customFields: {},
        },
        createdAt: FIRST.toISOString(),
        callStatus: 'INTERESTED',
        callStatusAt: LAST.toISOString(),
        callStatusBy: { id: 'id-Deepa Last', name: 'Deepa Last' },
        pickedBy: { id: 'id-Deepa First', name: 'Deepa First' },
        pickedAt: FIRST.toISOString(),
        canLogCall: true,
        canAddToRequirement: true,
      },
    ]);
    const reads = prisma.candidateContact.findMany.mock.calls.map(([a]) => a);
    expect(reads[0]).toMatchObject({
      where: { candidateId: { in: [ID] }, outcome: FOUR },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      distinct: ['candidateId'],
    });
    expect(reads[1]).toMatchObject({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      distinct: ['candidateId'],
    });
  });

  it('a candidate nobody called has no status and no picker', async () => {
    const { service } = setup();
    const { items } = await service.list(as('BOSS'), page());
    expect(items[0]).toMatchObject({
      callStatus: null,
      callStatusAt: null,
      callStatusBy: null,
      pickedBy: null,
      pickedAt: null,
    });
  });

  it('do not contact takes the call away; no write access takes Add to requirement away', async () => {
    const { prisma, service } = setup({ doNotContact: true, writable: false });
    const { items } = await service.list(as('RECRUITER'), page());
    expect(items[0]).toMatchObject({
      canLogCall: false,
      canAddToRequirement: false,
    });
    expect(prisma.candidate.findMany.mock.calls[1]?.[0]).toEqual({
      where: {
        AND: [{ id: { in: [ID] } }, candidateWriteScope(as('RECRUITER'))],
      },
      select: { id: true },
    });
  });

  it('an empty page reads nothing more', async () => {
    const { prisma, service } = setup({ rows: [] });
    expect((await service.list(as('BOSS'), page())).items).toEqual([]);
    expect(prisma.candidateContact.findMany).not.toHaveBeenCalled();
  });
});

describe('PartnerCandidatesService.setCallStatus (T-2543, D-22543)', () => {
  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
    'a %s in scope logs one contact, under a lock bound to the agency',
    async (role) => {
      const { tx, service } = setup();
      const res = await service.setCallStatus(as(role), ID, {
        status: 'INTERESTED',
        note: 'Wants Pune',
      });
      const [sql, ...values] = tx.$executeRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(sql.join('?')).toContain('FOR UPDATE');
      expect(values).toEqual([ID, AGENCY]);
      expect(tx.candidate.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [
          { id: ID },
          partnerCandidateScope(as(role)),
          { archivedAt: null },
        ],
      });
      expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
      expect(tx.candidateContact.create).toHaveBeenCalledWith({
        data: {
          candidateId: ID,
          contactedById: ME,
          channel: 'CALL',
          outcome: 'INTERESTED',
          note: 'Wants Pune',
        },
      });
      expect(res.id).toBe(ID);
    },
  );

  it('Not connected without a note gets the note the log needs', async () => {
    const { tx, service } = setup();
    await service.setCallStatus(as('BOSS'), ID, { status: 'NOT_CONNECTED' });
    expect(tx.candidateContact.create.mock.calls[0]?.[0].data.note).toBe(
      NOT_CONNECTED_WITHOUT_NOTE,
    );
  });

  it('the same status again writes nothing', async () => {
    const { tx, service } = setup({ newest: 'INTERESTED' });
    await service.setCallStatus(as('BOSS'), ID, { status: 'INTERESTED' });
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });

  it('out of scope or archived is a 404', async () => {
    const { tx, service } = setup({ found: false });
    await expect(
      service.setCallStatus(as('TL'), ID, { status: 'INTERESTED' }),
    ).rejects.toThrow(new NotFoundException(NO_CANDIDATE));
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });

  it('a candidate put on a job in between is a 409', async () => {
    const { tx, service } = setup({ onJob: true });
    await expect(
      service.setCallStatus(as('BOSS'), ID, { status: 'INTERESTED' }),
    ).rejects.toThrow(new ConflictException(ON_A_JOB));
    expect(tx.submission.findFirst).toHaveBeenCalledWith({
      where: { AND: [LIVE_SUBMISSION, { candidateId: ID }] },
      select: { id: true },
    });
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });

  it('do not contact is a 409 that names who marked it', async () => {
    const { tx, service } = setup({ doNotContact: true });
    await expect(
      service.setCallStatus(as('BOSS'), ID, { status: 'INTERESTED' }),
    ).rejects.toThrow(
      new ConflictException(
        'This candidate was marked do not contact by Deepa TL on 10 Dec 2026. Only the Owner can reverse it.',
      ),
    );
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });
});

describe('PartnerCandidatesService.callLog (T-2543)', () => {
  const contact = (id: string, outcome: string) => ({
    ...call(outcome, LAST, 'Deepa'),
    id,
    note: null,
  });

  it('lists the page newest first, each with the status before it, one row read ahead', async () => {
    const { prisma, service } = setup();
    prisma.candidateContact.findMany.mockResolvedValue([
      contact('3', 'INTERESTED'),
      contact('2', 'CONTACTED'),
      contact('1', 'NOT_CONNECTED'),
    ] as never);
    prisma.candidateContact.count.mockResolvedValue(3);
    const res = await service.callLog(
      as('RECRUITER'),
      ID,
      page({ pageSize: 2 }),
    );
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: ID }, jobless('RECRUITER')] },
      select: { id: true },
    });
    expect(prisma.candidateContact.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { candidateId: ID, outcome: FOUR },
      skip: 0,
      take: 3,
    });
    expect(res.total).toBe(3);
    expect(res.items).toEqual([
      expect.objectContaining({
        id: '3',
        fromStatus: 'CONTACTED',
        toStatus: 'INTERESTED',
        changedBy: { id: 'id-Deepa', name: 'Deepa' },
        createdAt: LAST.toISOString(),
      }),
      expect.objectContaining({ id: '2', fromStatus: 'NOT_CONNECTED' }),
    ]);
  });

  it('the first call has no status before it', async () => {
    const { prisma, service } = setup();
    prisma.candidateContact.findMany.mockResolvedValue([
      contact('1', 'NOT_CONNECTED'),
    ] as never);
    const res = await service.callLog(as('BOSS'), ID, page());
    expect(res.items.map((i) => i.fromStatus)).toEqual([null]);
  });

  it('out of scope, archived or on a job is a 404', async () => {
    const { prisma, service } = setup({ found: false });
    await expect(service.callLog(as('TL'), ID, page())).rejects.toThrow(
      new NotFoundException(NO_CANDIDATE),
    );
    expect(prisma.candidateContact.findMany).not.toHaveBeenCalled();
  });
});
