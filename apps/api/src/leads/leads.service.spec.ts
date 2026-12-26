import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ListLeadsQuery } from './dto/list-leads.query.js';
import {
  CANDIDATE_DUPLICATE,
  type CandidatesService,
} from '../candidates/candidates.service.js';
import {
  answerBlock,
  blockReason,
} from '../candidates/reengagement.service.js';
import {
  candidateScope,
  candidateWriteScope,
  leadScope,
} from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import {
  ALREADY_CONVERTED,
  ASSIGNED_FROM_LEAD,
  candidateFromLead,
  LEAD_PHONE_TAKEN,
  LEAD_IMPORT_NO_FILE,
  leadSearch,
  LeadsService,
  sourceFromCell,
} from './leads.service.js';

// The re-engagement rule itself is tested in reengagement.service.spec.ts; here only which part convert (T-2527) and assign (T-2488a) ask.
vi.mock('../candidates/reengagement.service.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../candidates/reengagement.service.js')
  >()),
  answerBlock: vi.fn(),
  blockReason: vi.fn(),
}));
const answerBlockMock = vi.mocked(answerBlock);
const blockReasonMock = vi.mocked(blockReason);
beforeEach(() => {
  answerBlockMock.mockReset();
  answerBlockMock.mockResolvedValue(null);
  blockReasonMock.mockReset();
  blockReasonMock.mockResolvedValue(null);
});

const id = '00000000-0000-4000-8000-000000000030';
const candidateId = '00000000-0000-4000-8000-000000000031';
const requirementId = '00000000-0000-4000-8000-000000000032';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'TL' as const,
  reportsToId: null,
};
const lead = {
  name: 'Deepa',
  phone: '9876543210',
  email: 'deepa@example.test',
  skills: 'Field sales',
  experienceMonths: 30,
  location: 'Pune',
  notes: 'Prefers day shift.',
  source: 'NAUKRI' as const,
};

describe('leadSearch', () => {
  it('matches name, email, skills and location, and phone digits for a number', () => {
    expect(leadSearch('+91 98765')).toEqual({
      OR: [
        { name: { contains: '+91 98765', mode: 'insensitive' } },
        { email: { contains: '+91 98765', mode: 'insensitive' } },
        { skills: { contains: '+91 98765', mode: 'insensitive' } },
        { location: { contains: '+91 98765', mode: 'insensitive' } },
        { phone: { contains: '9198765' } },
      ],
    });
  });

  it('looks up a whole number in its stored form', () => {
    expect(leadSearch('+91 98765 43210').OR).toContainEqual({
      phone: { contains: '9876543210' },
    });
  });

  it('does not search phones for text', () => {
    expect(leadSearch('sales').OR).toHaveLength(4);
  });
});

describe('candidateFromLead', () => {
  it('copies the contact details and puts the skills before the notes', () => {
    expect(candidateFromLead(lead)).toEqual({
      name: 'Deepa',
      phone: '9876543210',
      email: 'deepa@example.test',
      experienceMonths: 30,
      currentLocation: 'Pune',
      notes: 'Skills: Field sales\n\nPrefers day shift.',
      source: 'PORTAL',
    });
  });

  it('leaves the notes empty when there is nothing to carry', () => {
    expect(
      candidateFromLead({ ...lead, skills: null, notes: null }).notes,
    ).toBeNull();
  });
});

describe('LeadsService', () => {
  let tx: {
    $queryRaw: ReturnType<typeof vi.fn>;
    $executeRaw: ReturnType<typeof vi.fn>;
    lead: {
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };
  let prisma: {
    lead: {
      findFirst: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let candidates: {
    create: ReturnType<typeof vi.fn>;
    linkableDuplicate: ReturnType<typeof vi.fn>;
  };
  let submissions: { create: ReturnType<typeof vi.fn> };
  let webhooks: { emit: ReturnType<typeof vi.fn> };
  let service: LeadsService;

  const row = {
    id,
    ...lead,
    source: 'NAUKRI',
    owner: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: caller.id,
      name: 'Deepa',
      role: 'TL',
    },
    candidate: { id: candidateId, code: 12 },
    convertedAt: new Date('2026-10-10T10:00:00Z'),
    convertedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: caller.id,
      name: 'Deepa',
      role: 'TL',
    },
    createdAt: new Date('2026-10-09T10:00:00Z'),
    archivedAt: null,
  };

  beforeEach(() => {
    tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ candidateId: null }]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      lead: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(lead),
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn().mockResolvedValue(row),
      },
    };
    prisma = {
      lead: {
        findFirst: vi.fn().mockResolvedValue({ candidateId: null }),
        create: vi.fn(),
        updateMany: vi.fn(),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    candidates = {
      create: vi.fn().mockResolvedValue({ id: candidateId }),
      linkableDuplicate: vi.fn().mockResolvedValue(null),
    };
    submissions = { create: vi.fn().mockResolvedValue({ id: 'submission-1' }) };
    webhooks = { emit: vi.fn().mockResolvedValue(undefined) };
    service = new LeadsService(
      prisma as unknown as PrismaService,
      candidates as unknown as CandidatesService,
      submissions as unknown as SubmissionsService,
      webhooks as unknown as WebhookDeliveryService,
    );
  });

  describe('list (T-2508)', () => {
    const listed = async (query: object) => {
      const findMany = vi.fn();
      Object.assign(prisma.lead, { findMany, count: vi.fn() });
      prisma.$transaction.mockResolvedValueOnce([[], 0]);
      await service.list(caller, { page: 1, pageSize: 20, ...query });
      return findMany.mock.calls[0][0].where.AND as object[];
    };

    it('narrows to the India days a Sourcing channels row counted, both ends in', async () => {
      const and = await listed({
        source: 'NAUKRI',
        createdFrom: '2026-12-01',
        createdTo: '2026-12-31',
      });
      expect(and).toEqual([
        leadScope(caller),
        { archivedAt: null },
        { source: 'NAUKRI' },
        {
          createdAt: {
            gte: new Date('2026-12-01T00:00:00+05:30'),
            lt: new Date('2027-01-01T00:00:00+05:30'),
          },
        },
      ]);
    });

    it('has no day filter without a range, and refuses one that ends before it starts (400)', async () => {
      expect(await listed({})).toEqual([
        leadScope(caller),
        { archivedAt: null },
      ]);
      await expect(
        service.list(caller, {
          page: 1,
          pageSize: 20,
          createdFrom: '2026-12-02',
          createdTo: '2026-12-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('convert', () => {
    it('creates the candidate inside the transaction and links it to the lead', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      const res = await service.convert(caller, id);
      expect(candidates.create).toHaveBeenCalledWith(
        caller,
        candidateFromLead(lead),
        tx,
      );
      expect(tx.lead.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id },
          data: expect.objectContaining({
            candidateId,
            convertedById: caller.id,
          }),
        }),
      );
      expect(res.candidate).toEqual({ id: candidateId, code: 12 });
      expect(res.convertedAt).toBe('2026-10-10T10:00:00.000Z');
      expect(webhooks.emit).toHaveBeenCalledWith(
        'candidate.created',
        { candidateId },
        '00000000-0000-4000-8000-000000000001',
      );
    });

    it('announces the candidate only after the transaction committed', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      let committed = false;
      prisma.$transaction.mockImplementation(
        async (fn: (t: typeof tx) => unknown) => {
          const out = await fn(tx);
          committed = true;
          return out;
        },
      );
      webhooks.emit.mockImplementation(() => {
        expect(committed).toBe(true);
        return Promise.resolve();
      });
      await service.convert(caller, id);
      expect(webhooks.emit).toHaveBeenCalledTimes(1);
    });

    it('still returns the converted lead and logs the error name when the webhook emit throws', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      webhooks.emit.mockRejectedValue(new TypeError('secret detail'));
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const res = await service.convert(caller, id);
      expect(res.candidate).toEqual({ id: candidateId, code: 12 });
      expect(error).toHaveBeenCalledTimes(1);
      const line = String(error.mock.calls[0]?.[0]);
      expect(line).toContain('TypeError');
      expect(line).not.toContain('secret detail');
      error.mockRestore();
    });

    it('logs an unknown error name when a non-Error is thrown', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      webhooks.emit.mockRejectedValue('boom');
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      await service.convert(caller, id);
      expect(String(error.mock.calls[0]?.[0])).toContain('unknown error');
      error.mockRestore();
    });

    it('is 404 outside the scope, before any write', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(service.convert(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a lead converted while it waited for the lock', async () => {
      tx.$queryRaw.mockResolvedValue([{ candidateId }]);
      await expect(service.convert(caller, id)).rejects.toThrow(
        new ConflictException(ALREADY_CONVERTED),
      );
      expect(candidates.create).not.toHaveBeenCalled();
    });

    it('writes nothing to the lead when the create refuses (a race on the unique index)', async () => {
      candidates.create.mockRejectedValue(new ConflictException('taken'));
      await expect(service.convert(caller, id)).rejects.toThrow('taken');
      expect(tx.lead.update).not.toHaveBeenCalled();
      expect(webhooks.emit).not.toHaveBeenCalled();
    });
  });

  describe('T-2488 duplicate on lead conversion (D-22488)', () => {
    const json = (v: unknown) => JSON.stringify(v);
    const existing = '00000000-0000-4000-8000-000000000040';
    /** A candidate the caller reaches only through `scope`: linkable under it, 409 under any other. */
    function matchOnlyUnder(scope: unknown) {
      candidates.linkableDuplicate.mockImplementation(
        (_a: string, _p: string, _e: string, given: unknown) =>
          json(given) === json(scope)
            ? Promise.resolve(existing)
            : Promise.reject(new ConflictException(CANDIDATE_DUPLICATE)),
      );
    }
    function expectNothingWritten() {
      expect(candidates.create).not.toHaveBeenCalled();
      expect(tx.lead.update).not.toHaveBeenCalled();
      expect(webhooks.emit).not.toHaveBeenCalled();
    }

    it('checks the phone and email against the caller write scope inside the transaction', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      await service.convert(caller, id);
      expect(candidates.linkableDuplicate).toHaveBeenCalledWith(
        caller.agencyId,
        '9876543210',
        'deepa@example.test',
        candidateWriteScope(caller),
        tx,
      );
    });

    it('passes a lead without an email as null', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce({ ...lead, email: null })
        .mockResolvedValueOnce(row);
      await service.convert(caller, id);
      expect(candidates.linkableDuplicate.mock.calls[0]?.[2]).toBeNull();
    });

    it('no match: creates one candidate, links the lead and announces it', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      await service.convert(caller, id);
      expect(candidates.create).toHaveBeenCalledTimes(1);
      // No match, so no "another lead" check.
      expect(tx.lead.findFirst).not.toHaveBeenCalled();
      expect(tx.lead.update).toHaveBeenCalledWith({
        where: { id },
        data: {
          candidateId,
          convertedAt: expect.any(Date),
          convertedById: caller.id,
        },
      });
      expect(webhooks.emit).toHaveBeenCalledWith(
        'candidate.created',
        { candidateId },
        caller.agencyId,
      );
    });

    it('a match in the write scope is linked: no second candidate, the lead stamped, no webhook', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce({
          ...row,
          candidate: { id: existing, code: 7 },
        });
      matchOnlyUnder(candidateWriteScope(caller));
      const res = await service.convert(caller, id);
      expect(candidates.create).not.toHaveBeenCalled();
      expect(tx.lead.findFirst).toHaveBeenCalledWith({
        where: { candidateId: existing },
        select: { id: true },
      });
      expect(tx.lead.update).toHaveBeenCalledTimes(1);
      expect(tx.lead.update).toHaveBeenCalledWith({
        where: { id },
        data: {
          candidateId: existing,
          convertedAt: expect.any(Date),
          convertedById: caller.id,
        },
      });
      expect(res.candidate).toEqual({ id: existing, code: 7 });
      expect(webhooks.emit).not.toHaveBeenCalled();
    });

    const readOnly: [string, Record<string, unknown>][] = [
      ['a TL at record scope AGENCY', { role: 'TL', recordScope: 'AGENCY' }],
      [
        'a Recruiter at record scope AGENCY',
        { role: 'RECRUITER', recordScope: 'AGENCY' },
      ],
      ['a Manager reading a vendor candidate', { role: 'MANAGER' }],
    ];

    it.each(readOnly)(
      '%s gets 409 CANDIDATE_DUPLICATE for a match it may only read, nothing written',
      async (_case, extra) => {
        const who = { ...caller, ...extra } as never;
        expect(json(candidateScope(who))).not.toBe(
          json(candidateWriteScope(who)),
        );
        matchOnlyUnder(candidateScope(who));
        await expect(service.convert(who, id)).rejects.toMatchObject({
          status: 409,
          message: CANDIDATE_DUPLICATE,
        });
        expect(candidates.linkableDuplicate.mock.calls[0]?.[3]).toEqual(
          candidateWriteScope(who),
        );
        expectNothingWritten();
      },
    );

    it('an archived match (or one outside the scope, or split over two candidates) is 409 with nothing written', async () => {
      candidates.linkableDuplicate.mockRejectedValue(
        new ConflictException(CANDIDATE_DUPLICATE),
      );
      await expect(service.convert(caller, id)).rejects.toMatchObject({
        status: 409,
        message: CANDIDATE_DUPLICATE,
      });
      expect(tx.lead.findFirst).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('a match another lead already became is 409 with nothing written', async () => {
      matchOnlyUnder(candidateWriteScope(caller));
      tx.lead.findFirst.mockResolvedValue({ id: 'other-lead' });
      await expect(service.convert(caller, id)).rejects.toMatchObject({
        status: 409,
        message: CANDIDATE_DUPLICATE,
      });
      expectNothingWritten();
    });

    it('a link that loses the race to another lead (P2002 on the update) is 409 CANDIDATE_DUPLICATE, no webhook', async () => {
      matchOnlyUnder(candidateWriteScope(caller));
      tx.lead.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(service.convert(caller, id)).rejects.toMatchObject({
        status: 409,
        message: CANDIDATE_DUPLICATE,
      });
      expect(candidates.create).not.toHaveBeenCalled();
      expect(webhooks.emit).not.toHaveBeenCalled();
    });

    it('any other error on the lead update is passed up unchanged', async () => {
      const boom = new Error('connection lost');
      tx.lead.update.mockRejectedValue(boom);
      await expect(service.convert(caller, id)).rejects.toBe(boom);
      expect(webhooks.emit).not.toHaveBeenCalled();
    });

    it('a lead outside the scope is 404 before the transaction and the duplicate check', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(service.convert(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(candidates.linkableDuplicate).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('a lead converted while it waited for the lock is 409 ALREADY_CONVERTED before the duplicate check', async () => {
      tx.$queryRaw.mockResolvedValue([{ candidateId }]);
      await expect(service.convert(caller, id)).rejects.toThrow(
        new ConflictException(ALREADY_CONVERTED),
      );
      expect(candidates.linkableDuplicate).not.toHaveBeenCalled();
    });

    it('a lead archived while it waited for the lock is 404 before the duplicate check', async () => {
      tx.$queryRaw.mockResolvedValue([]);
      await expect(service.convert(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(candidates.linkableDuplicate).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    describe('the re-engagement check on convert (T-2527, D-22523)', () => {
      it('locks the matched candidate, asks only the do-not-contact and cool-down part, then writes the lead', async () => {
        tx.lead.findUniqueOrThrow
          .mockResolvedValueOnce(lead)
          .mockResolvedValueOnce(row);
        matchOnlyUnder(candidateWriteScope(caller));
        // The full rule would refuse a live pipeline; convert does not ask it.
        blockReasonMock.mockResolvedValue('In a live pipeline.');
        await service.convert(caller, id);
        const [sql, lockedId] = tx.$executeRaw.mock.calls[0] as [
          string[],
          string,
        ];
        expect(sql.join('?')).toBe(
          'SELECT 1 FROM "candidates" WHERE "id" = ? FOR UPDATE',
        );
        expect(lockedId).toBe(existing);
        expect(answerBlockMock).toHaveBeenCalledWith(
          tx,
          existing,
          expect.any(Date),
          caller.id,
        );
        expect(blockReasonMock).not.toHaveBeenCalled();
        const order = [tx.$executeRaw, answerBlockMock, tx.lead.update].map(
          (fn) => fn.mock.invocationCallOrder[0],
        );
        expect(order).toEqual([...order].sort((a, b) => a! - b!));
      });

      it.each([
        [
          'do not contact',
          'This candidate was marked do not contact by Deepa on 1 Dec 2026. Only the Owner can reverse it.',
        ],
        [
          'the cool-down',
          'Deepa contacted this candidate on 1 Dec 2026. Wait 90 days after an interested or not interested contact.',
        ],
      ])(
        'a match blocked by %s is 409 with its sentence and nothing written',
        async (_case, reason) => {
          matchOnlyUnder(candidateWriteScope(caller));
          answerBlockMock.mockResolvedValue(reason);
          await expect(service.convert(caller, id)).rejects.toMatchObject({
            status: 409,
            message: reason,
          });
          expectNothingWritten();
        },
      );

      it('a convert that makes a new candidate is not checked and locks no candidate', async () => {
        tx.lead.findUniqueOrThrow
          .mockResolvedValueOnce(lead)
          .mockResolvedValueOnce(row);
        await service.convert(caller, id);
        expect(candidates.create).toHaveBeenCalledTimes(1);
        expect(answerBlockMock).not.toHaveBeenCalled();
        expect(tx.$executeRaw).not.toHaveBeenCalled();
      });

      it('a match another lead already became is refused before the lock and the check', async () => {
        matchOnlyUnder(candidateWriteScope(caller));
        tx.lead.findFirst.mockResolvedValue({ id: 'other-lead' });
        await expect(service.convert(caller, id)).rejects.toMatchObject({
          message: CANDIDATE_DUPLICATE,
        });
        expect(tx.$executeRaw).not.toHaveBeenCalled();
        expect(answerBlockMock).not.toHaveBeenCalled();
      });
    });

    describe('assign (T-2488a, D-22504)', () => {
      const assign = (who = caller) =>
        service.assign(who, id, { requirementId });

      it('links a match in the write scope and puts that candidate forward, with no webhook', async () => {
        tx.lead.findUniqueOrThrow
          .mockResolvedValueOnce(lead)
          .mockResolvedValueOnce({
            ...row,
            candidate: { id: existing, code: 7 },
          });
        matchOnlyUnder(candidateWriteScope(caller));
        const res = await assign();
        expect(candidates.linkableDuplicate).toHaveBeenCalledWith(
          caller.agencyId,
          '9876543210',
          'deepa@example.test',
          candidateWriteScope(caller),
          tx,
        );
        expect(candidates.create).not.toHaveBeenCalled();
        expect(tx.lead.update).toHaveBeenCalledWith({
          where: { id },
          data: {
            candidateId: existing,
            convertedAt: expect.any(Date),
            convertedById: caller.id,
          },
        });
        expect(submissions.create).toHaveBeenCalledTimes(1);
        expect(submissions.create).toHaveBeenCalledWith(
          caller,
          { candidateId: existing, requirementId },
          tx,
          ASSIGNED_FROM_LEAD,
        );
        expect(res.lead.candidate).toEqual({ id: existing, code: 7 });
        expect(webhooks.emit).not.toHaveBeenCalled();
      });

      it('locks the candidate, then checks it, then writes the lead and the submission', async () => {
        tx.lead.findUniqueOrThrow
          .mockResolvedValueOnce(lead)
          .mockResolvedValueOnce(row);
        matchOnlyUnder(candidateWriteScope(caller));
        await assign();
        const [sql, lockedId] = tx.$executeRaw.mock.calls[0] as [
          string[],
          string,
        ];
        expect(sql.join('?')).toBe(
          'SELECT 1 FROM "candidates" WHERE "id" = ? FOR UPDATE',
        );
        expect(lockedId).toBe(existing);
        expect(blockReasonMock).toHaveBeenCalledWith(
          tx,
          existing,
          expect.any(Date),
          { callerId: caller.id, outcome: 'INTERESTED', logged: false },
        );
        const order = [
          tx.$executeRaw,
          blockReasonMock,
          tx.lead.update,
          submissions.create,
        ].map((fn) => fn.mock.invocationCallOrder[0]);
        expect(order).toEqual([...order].sort((a, b) => a! - b!));
      });

      it.each([
        [
          'do not contact',
          'This candidate was marked do not contact by Deepa on 1 Dec 2026. Only the Owner can reverse it.',
        ],
        [
          'cool-down',
          'Deepa contacted this candidate on 1 Dec 2026. Wait 30 days after an interested or not interested contact.',
        ],
        [
          'live pipeline',
          'This candidate is in a live pipeline. Work them through their requirement.',
        ],
      ])(
        'a match blocked by %s is 409 with its sentence and nothing written',
        async (_case, reason) => {
          matchOnlyUnder(candidateWriteScope(caller));
          blockReasonMock.mockResolvedValue(reason);
          await expect(assign()).rejects.toMatchObject({
            status: 409,
            message: reason,
          });
          expect(submissions.create).not.toHaveBeenCalled();
          expectNothingWritten();
        },
      );

      it.each(readOnly)(
        '%s gets 409 CANDIDATE_DUPLICATE for a match it may only read, nothing written',
        async (_case, extra) => {
          const who = { ...caller, ...extra } as never;
          matchOnlyUnder(candidateScope(who));
          await expect(assign(who)).rejects.toMatchObject({
            status: 409,
            message: CANDIDATE_DUPLICATE,
          });
          expect(blockReasonMock).not.toHaveBeenCalled();
          expect(submissions.create).not.toHaveBeenCalled();
          expectNothingWritten();
        },
      );

      it('an archived match (or one split over two candidates) is 409 with nothing written', async () => {
        candidates.linkableDuplicate.mockRejectedValue(
          new ConflictException(CANDIDATE_DUPLICATE),
        );
        await expect(assign()).rejects.toMatchObject({
          status: 409,
          message: CANDIDATE_DUPLICATE,
        });
        expect(blockReasonMock).not.toHaveBeenCalled();
        expect(submissions.create).not.toHaveBeenCalled();
        expectNothingWritten();
      });

      it('a match another lead already became is 409 before the lock, nothing written', async () => {
        matchOnlyUnder(candidateWriteScope(caller));
        tx.lead.findFirst.mockResolvedValue({ id: 'other-lead' });
        await expect(assign()).rejects.toMatchObject({
          status: 409,
          message: CANDIDATE_DUPLICATE,
        });
        expect(tx.$executeRaw).not.toHaveBeenCalled();
        expect(submissions.create).not.toHaveBeenCalled();
        expectNothingWritten();
      });

      it('no match creates and announces the candidate without a re-engagement check', async () => {
        tx.lead.findUniqueOrThrow
          .mockResolvedValueOnce(lead)
          .mockResolvedValueOnce(row);
        await assign();
        expect(candidates.create).toHaveBeenCalledTimes(1);
        expect(blockReasonMock).not.toHaveBeenCalled();
        expect(tx.$executeRaw).not.toHaveBeenCalled();
        expect(webhooks.emit).toHaveBeenCalledWith(
          'candidate.created',
          { candidateId },
          caller.agencyId,
        );
      });

      it('a lead converted earlier is put forward without a duplicate or re-engagement check', async () => {
        tx.$queryRaw.mockResolvedValue([{ candidateId }]);
        tx.lead.findUniqueOrThrow.mockResolvedValue(row);
        await assign();
        expect(candidates.linkableDuplicate).not.toHaveBeenCalled();
        expect(blockReasonMock).not.toHaveBeenCalled();
        expect(tx.lead.update).not.toHaveBeenCalled();
        expect(submissions.create).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('assign', () => {
    it('converts an open lead, then puts the candidate forward in the same transaction', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      const res = await service.assign(caller, id, { requirementId });
      expect(candidates.create).toHaveBeenCalledWith(
        caller,
        candidateFromLead(lead),
        tx,
      );
      expect(submissions.create).toHaveBeenCalledWith(
        caller,
        { candidateId, requirementId },
        tx,
        ASSIGNED_FROM_LEAD,
      );
      expect(res.submission).toEqual({ id: 'submission-1' });
      expect(res.lead.candidate).toEqual({ id: candidateId, code: 12 });
      expect(webhooks.emit).toHaveBeenCalledWith(
        'candidate.created',
        { candidateId },
        '00000000-0000-4000-8000-000000000001',
      );
    });

    it('uses the existing candidate of a lead converted earlier, without creating another', async () => {
      tx.$queryRaw.mockResolvedValue([{ candidateId }]);
      tx.lead.findUniqueOrThrow.mockResolvedValue(row);
      await service.assign(caller, id, { requirementId });
      expect(candidates.create).not.toHaveBeenCalled();
      expect(tx.lead.update).not.toHaveBeenCalled();
      // No new candidate, so no `candidate.created`.
      expect(webhooks.emit).not.toHaveBeenCalled();
      expect(submissions.create).toHaveBeenCalledWith(
        caller,
        { candidateId, requirementId },
        tx,
        ASSIGNED_FROM_LEAD,
      );
    });

    it('still returns the result when the webhook emit throws after the commit', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      webhooks.emit.mockRejectedValue(new TypeError('queue down'));
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const res = await service.assign(caller, id, { requirementId });
      expect(res.submission).toEqual({ id: 'submission-1' });
      expect(error).toHaveBeenCalledTimes(1);
      error.mockRestore();
    });

    it('is 404 outside the scope, before the transaction', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not put anyone forward when the candidate is a duplicate', async () => {
      candidates.create.mockRejectedValue(new ConflictException('taken'));
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toThrow('taken');
      expect(submissions.create).not.toHaveBeenCalled();
    });

    const incomplete = () =>
      new BadRequestException({
        statusCode: 400,
        message: 'Fill in Grade on the candidate before submitting.',
        error: 'Bad Request',
        code: 'CANDIDATE_INCOMPLETE',
      });

    it('tells the person to convert an open lead first when a candidate detail is missing (T-2507c)', async () => {
      tx.lead.findUniqueOrThrow.mockResolvedValueOnce(lead);
      submissions.create.mockRejectedValue(incomplete());
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toMatchObject({
        status: 400,
        response: {
          code: 'CANDIDATE_INCOMPLETE',
          message:
            'Fill in Grade on the candidate before submitting. Convert this lead to a candidate first, then fill it in there.',
        },
      });
    });

    it('keeps the plain sentence for a lead converted earlier, and any other refusal as it is', async () => {
      tx.$queryRaw.mockResolvedValue([{ candidateId }]);
      submissions.create.mockRejectedValue(incomplete());
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toThrow(/^Fill in Grade on the candidate before submitting\.$/);

      tx.$queryRaw.mockResolvedValue([{ candidateId: null }]);
      tx.lead.findUniqueOrThrow.mockResolvedValueOnce(lead);
      submissions.create.mockRejectedValue(new BadRequestException('Closed.'));
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toThrow(/^Closed\.$/);
    });

    it('passes a submission refusal up so the transaction rolls back', async () => {
      submissions.create.mockRejectedValue(
        new ConflictException('in pipeline'),
      );
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toThrow('in pipeline');
      expect(webhooks.emit).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('refuses a converted lead', async () => {
      prisma.lead.findFirst.mockResolvedValue({ candidateId });
      await expect(
        service.update(caller, id, { name: 'Deepa' }),
      ).rejects.toThrow(new ConflictException(ALREADY_CONVERTED));
      expect(prisma.lead.updateMany).not.toHaveBeenCalled();
    });

    it('refuses when a conversion won the race', async () => {
      prisma.lead.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.update(caller, id, { name: 'Deepa' }),
      ).rejects.toThrow(new ConflictException(ALREADY_CONVERTED));
    });
  });

  describe('archive', () => {
    it('archives only a lead still active and returns the re-read row', async () => {
      prisma.lead.updateMany.mockResolvedValue({ count: 1 });
      const res = await service.archive(caller, id);
      expect(prisma.lead.updateMany).toHaveBeenCalledWith({
        where: { id, archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
      expect(res.id).toBe(id);
    });

    it('a lead archived in between (a second archive at once) is a 404 and is not re-read', async () => {
      prisma.lead.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.lead.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('a lead outside the scope is a 404 before any write', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.lead.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('refuses a phone another lead has', async () => {
      prisma.lead.findFirst.mockResolvedValue({ id });
      await expect(
        service.create(caller, { ...lead, source: 'NAUKRI' }),
      ).rejects.toThrow(new ConflictException(LEAD_PHONE_TAKEN));
      expect(prisma.lead.create).not.toHaveBeenCalled();
    });

    it('gives the same sentence when a race hits the unique index', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      prisma.lead.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.create(caller, { ...lead, source: 'NAUKRI' }),
      ).rejects.toThrow(new ConflictException(LEAD_PHONE_TAKEN));
    });
  });
});

describe('sourceFromCell', () => {
  it('takes the value or the label, ignoring case and spaces', () => {
    expect(sourceFromCell('NAUKRI')).toBe('NAUKRI');
    expect(sourceFromCell('  linkedin ')).toBe('LINKEDIN');
    expect(sourceFromCell('Walk-in')).toBe('WALK_IN');
    expect(sourceFromCell('work_india')).toBe('WORK_INDIA');
  });

  it('is null for anything else', () => {
    expect(sourceFromCell('')).toBeNull();
    expect(sourceFromCell('Newspaper')).toBeNull();
  });
});

describe('LeadsService reads and edits', () => {
  const OTHER = '00000000-0000-4000-8000-000000000099';
  const row = {
    id,
    ...lead,
    source: 'NAUKRI',
    owner: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: caller.id,
      name: 'Deepa',
      role: 'TL',
    },
    candidate: null,
    convertedAt: null,
    convertedBy: null,
    createdAt: new Date('2026-10-09T10:00:00Z'),
    archivedAt: null,
  };
  const query = (over: Partial<ListLeadsQuery> = {}) =>
    Object.assign({ page: 2, pageSize: 5 }, over) as ListLeadsQuery;

  function setup() {
    const prisma = {
      lead: {
        findMany: vi.fn().mockReturnValue('rows-query'),
        count: vi.fn().mockReturnValue('count-query'),
        findFirst: vi.fn().mockResolvedValue({ candidateId: null }),
        create: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row),
      },
      $transaction: vi.fn().mockResolvedValue([[row], 8]),
    };
    return {
      prisma,
      service: new LeadsService(
        prisma as unknown as PrismaService,
        {} as unknown as CandidatesService,
        {} as unknown as SubmissionsService,
        {} as unknown as WebhookDeliveryService,
      ),
    };
  }

  describe('list', () => {
    it('pages the active leads in scope with ISO dates', async () => {
      const { prisma, service } = setup();
      const res = await service.list(caller, query());
      expect(res).toEqual({
        items: [
          {
            ...row,
            convertedAt: null,
            createdAt: '2026-10-09T10:00:00.000Z',
            archivedAt: null,
          },
        ],
        total: 8,
        page: 2,
        pageSize: 5,
      });
      const args = prisma.lead.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
        skip: number;
        take: number;
      };
      expect(args.where.AND).toContainEqual({ archivedAt: null });
      expect(args).toMatchObject({ skip: 5, take: 5 });
      expect(prisma.lead.count).toHaveBeenCalledWith({ where: args.where });
    });

    it('filters by source, open or converted, and search', async () => {
      const { prisma, service } = setup();
      await service.list(
        caller,
        query({ source: 'NAUKRI', status: 'OPEN', q: 'pune' }),
      );
      const open = prisma.lead.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(open.where.AND).toEqual(
        expect.arrayContaining([
          { source: 'NAUKRI' },
          { candidateId: null },
          leadSearch('pune'),
        ]),
      );
      await service.list(caller, query({ status: 'CONVERTED' }));
      const converted = prisma.lead.findMany.mock.calls[1]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(converted.where.AND).toContainEqual({
        candidateId: { not: null },
      });
    });
  });

  describe('findOne', () => {
    it('returns a lead in scope, archived or not', async () => {
      const { prisma, service } = setup();
      prisma.lead.findFirst.mockResolvedValue({
        ...row,
        archivedAt: new Date('2026-10-11T00:00:00Z'),
      });
      const res = await service.findOne(caller, id);
      expect(res.archivedAt).toBe('2026-10-11T00:00:00.000Z');
    });

    it('is a 404 outside the scope', async () => {
      const { prisma, service } = setup();
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(service.findOne(caller, id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('create', () => {
    it('owns the new lead by the caller, never by the body', async () => {
      const { prisma, service } = setup();
      prisma.lead.findFirst.mockResolvedValue(null);
      await service.create(caller, { ...lead, source: 'NAUKRI' });
      expect(prisma.lead.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            ...lead,
            source: 'NAUKRI',
            ownerId: caller.id,
            agencyId: caller.agencyId,
          },
        }),
      );
    });

    it('rethrows an error that is not a unique violation', async () => {
      const { prisma, service } = setup();
      prisma.lead.findFirst.mockResolvedValue(null);
      const boom = new Error('db down');
      prisma.lead.create.mockRejectedValue(boom);
      await expect(
        service.create(caller, { ...lead, source: 'NAUKRI' }),
      ).rejects.toBe(boom);
    });
  });

  describe('update', () => {
    it('edits an open lead and returns it re-read', async () => {
      const { prisma, service } = setup();
      prisma.lead.findFirst
        .mockResolvedValueOnce({ candidateId: null }) // in scope
        .mockResolvedValueOnce(row); // re-read (no phone in the body, so no phone check)
      const res = await service.update(caller, id, { location: 'Mumbai' });
      expect(res.id).toBe(id);
      expect(prisma.lead.updateMany).toHaveBeenCalledWith({
        where: { id, candidateId: null, archivedAt: null },
        data: { location: 'Mumbai' },
      });
    });

    it('lets a lead keep its own phone and refuses another lead’s (409)', async () => {
      const { prisma, service } = setup();
      prisma.lead.findFirst
        .mockResolvedValueOnce({ candidateId: null })
        .mockResolvedValueOnce({ id: OTHER });
      await expect(
        service.update(caller, id, { phone: lead.phone }),
      ).rejects.toThrow(new ConflictException(LEAD_PHONE_TAKEN));
      const phoneCheck = prisma.lead.findFirst.mock.calls[1]?.[0] as {
        where: unknown;
      };
      expect(phoneCheck.where).toEqual({
        agencyId: caller.agencyId,
        phone: lead.phone,
        id: { not: id },
      });
      expect(prisma.lead.updateMany).not.toHaveBeenCalled();
    });

    it('gives a unique-index race the same sentence', async () => {
      const { prisma, service } = setup();
      prisma.lead.findFirst
        .mockResolvedValueOnce({ candidateId: null })
        .mockResolvedValueOnce(null);
      prisma.lead.updateMany.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.update(caller, id, { phone: '9123456780' }),
      ).rejects.toThrow(new ConflictException(LEAD_PHONE_TAKEN));
    });

    it('rethrows any other write error', async () => {
      const { prisma, service } = setup();
      const boom = new Error('db down');
      prisma.lead.updateMany.mockRejectedValue(boom);
      await expect(service.update(caller, id, { location: 'x' })).rejects.toBe(
        boom,
      );
    });

    it('is a 404 for a lead outside the scope or archived', async () => {
      const { prisma, service } = setup();
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(
        service.update(caller, id, { location: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});

describe('LeadsService.importCsv', () => {
  const csv = (text: string) => ({
    originalname: 'leads.csv',
    size: text.length,
    buffer: Buffer.from(text),
  });
  const HEADER = 'name,phone,source,email,experience_months\n';

  function setup() {
    const tx = {
      lead: {
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn(),
      },
    };
    const prisma = {
      lead: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    // by default every row `createMany` was given is read back as saved
    tx.lead.createMany.mockImplementation(
      (args: { data: { id: string }[] }) => {
        tx.lead.findMany.mockResolvedValue(
          args.data.map((d) => ({ id: d.id })),
        );
        return Promise.resolve({ count: args.data.length });
      },
    );
    return {
      tx,
      prisma,
      service: new LeadsService(
        prisma as unknown as PrismaService,
        {} as unknown as CandidatesService,
        {} as unknown as SubmissionsService,
        {} as unknown as WebhookDeliveryService,
      ),
    };
  }

  it('refuses a missing file (400)', async () => {
    const { service } = setup();
    await expect(service.importCsv(caller, undefined)).rejects.toThrow(
      LEAD_IMPORT_NO_FILE,
    );
  });

  it('refuses a file that is not CSV text, or has no leads (400)', async () => {
    const { service, prisma } = setup();
    await expect(
      service.importCsv(caller, {
        originalname: 'x.csv',
        size: 3,
        buffer: Buffer.from([0x50, 0x4b, 0x00]),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.importCsv(caller, csv(''))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('imports the good rows owned by the caller, with the label or the value as source', async () => {
    const { tx, service } = setup();
    const res = await service.importCsv(
      caller,
      csv(
        `${HEADER}Deepa One,+91 98765 43210,Naukri,Deepa@Example.test,12\n` +
          'Deepa Two,9123456780,walk-in,,\n',
      ),
    );
    expect(res).toEqual({ imported: 2, rejected: [] });
    const call = tx.lead.createMany.mock.calls[0]?.[0] as {
      data: Record<string, unknown>[];
    };
    const data = call.data;
    expect(data[0]).toMatchObject({
      name: 'Deepa One',
      phone: '9876543210',
      source: 'NAUKRI',
      email: 'deepa@example.test',
      experienceMonths: 12,
      ownerId: caller.id,
    });
    expect(data[1]).toMatchObject({ phone: '9123456780', source: 'WALK_IN' });
    expect(tx.lead.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
  });

  it('reports bad rows with their line and a reason, in file order, and imports the rest', async () => {
    const { tx, service } = setup();
    const res = await service.importCsv(
      caller,
      csv(
        `${HEADER}` +
          'Deepa A,9876543210,Naukri,,\n' + // line 2: fine
          'Deepa B,12345,Naukri,,\n' + // line 3: bad phone
          'Deepa C,9123456780,Newspaper,,\n' + // line 4: unknown source
          'Deepa D,9123456781,,,\n' + // line 5: empty source
          'Deepa E,9123456782,Naukri,not-an-email,\n' + // line 6: bad email
          'Deepa F,9123456783,Naukri,,1.5\n' + // line 7: not whole months
          ',9123456784,Naukri,,\n', // line 8: no name
      ),
    );
    expect(res.imported).toBe(1);
    expect(res.rejected.map((r) => r.row)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(res.rejected[0]).toMatchObject({
      name: 'Deepa B',
      phone: '12345',
      code: 'INVALID_PHONE',
    });
    expect(res.rejected[1]?.reason).toContain(
      '"Newspaper" is not a known source',
    );
    expect(res.rejected[2]?.reason).toContain('The source is empty');
    expect(res.rejected[3]?.reason).toBe('Enter a valid email address.');
    expect(res.rejected[4]?.reason).toBe(
      'Enter the experience in whole months.',
    );
    expect(res.rejected[5]?.reason).toBe('Enter the full name.');
    expect(res.rejected[1]?.code).toBeUndefined();
    const call = tx.lead.createMany.mock.calls[0]?.[0] as {
      data: unknown[];
    };
    expect(call.data).toHaveLength(1);
  });

  it('refuses a phone an earlier row of the same file has, naming that row', async () => {
    const { service } = setup();
    const res = await service.importCsv(
      caller,
      csv(
        `${HEADER}Deepa A,9876543210,Naukri,,\nDeepa B,+91 98765 43210,Naukri,,\n`,
      ),
    );
    expect(res.imported).toBe(1);
    expect(res.rejected).toEqual([
      {
        row: 3,
        name: 'Deepa B',
        phone: '+91 98765 43210',
        reason: 'This phone number is already on row 2 of this file.',
        code: 'PHONE_TAKEN',
      },
    ]);
  });

  it('refuses a phone another lead already has, archived ones included', async () => {
    const { prisma, service } = setup();
    prisma.lead.findMany.mockResolvedValue([{ phone: '9876543210' }]);
    const res = await service.importCsv(
      caller,
      csv(
        `${HEADER}Deepa A,9876543210,Naukri,,\nDeepa B,9123456780,Naukri,,\n`,
      ),
    );
    expect(res.imported).toBe(1);
    expect(res.rejected).toEqual([
      expect.objectContaining({
        row: 2,
        reason: LEAD_PHONE_TAKEN,
        code: 'PHONE_TAKEN',
      }),
    ]);
    const lookup = prisma.lead.findMany.mock.calls[0]?.[0] as {
      where: { phone: { in: string[] } };
    };
    expect(lookup.where).toEqual({
      agencyId: caller.agencyId,
      phone: { in: ['9876543210', '9123456780'] },
    });
  });

  it('reports a row a racing request saved first as taken, not as imported', async () => {
    const { tx, service } = setup();
    tx.lead.createMany.mockImplementation(
      (args: { data: { id: string }[] }) => {
        // the first row was skipped as a duplicate: only the second is read back
        tx.lead.findMany.mockResolvedValue([{ id: args.data[1]?.id }]);
        return Promise.resolve({ count: 1 });
      },
    );
    const res = await service.importCsv(
      caller,
      csv(
        `${HEADER}Deepa A,9876543210,Naukri,,\nDeepa B,9123456780,Naukri,,\n`,
      ),
    );
    expect(res.imported).toBe(1);
    expect(res.rejected).toEqual([
      expect.objectContaining({ row: 2, code: 'PHONE_TAKEN' }),
    ]);
  });

  it('writes nothing when every row is refused', async () => {
    const { prisma, service } = setup();
    const res = await service.importCsv(
      caller,
      csv(`${HEADER}Deepa A,12345,Naukri,,\n`),
    );
    expect(res.imported).toBe(0);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
