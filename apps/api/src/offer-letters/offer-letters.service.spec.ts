import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OFFER_LETTER_DEFAULT_BODY } from '@fa/shared';
import {
  offerLetterScope,
  offerLetterWriteScope,
  submissionWriteScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import {
  nothingChanged,
  NOT_SELECTED,
  OfferLettersService,
  PAST_DATE,
} from './offer-letters.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const SUB = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const LETTER = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const recruiter = { agencyId: AGENCY, id: ME, role: 'RECRUITER' as const };
const accounts = { agencyId: AGENCY, id: ME, role: 'ACCOUNTS' as const };

const row = {
  id: LETTER,
  submissionId: SUB,
  version: 2,
  joiningDate: new Date('2026-12-20T00:00:00.000Z'),
  designation: 'Engineer',
  annualCtcPaise: 1_200_050,
  candidateName: 'Deepa',
  clientName: 'Acme',
  jobTitle: 'Developer',
  body: 'Hello {{candidateName}}',
  createdBy: { id: ME, name: 'Deepa' },
  createdAt: new Date('2026-12-01T10:00:00Z'),
};

describe('OfferLettersService', () => {
  type Fn = ReturnType<typeof vi.fn>;
  let prisma: {
    offerLetter: Record<'findMany' | 'count' | 'findFirst' | 'create', Fn>;
    submission: Record<'findFirst' | 'findUniqueOrThrow', Fn>;
    sensitiveRead: { create: Fn };
    $queryRaw: Fn;
    $transaction: Fn;
  };
  let service: OfferLettersService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z')); // 2026-12-06 in India
    prisma = {
      offerLetter: {
        findMany: vi.fn().mockResolvedValue([row]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(row),
        create: vi.fn().mockResolvedValue({ id: LETTER }),
      },
      submission: {
        findFirst: vi.fn().mockResolvedValue({ id: SUB }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          stage: 'SELECTED',
          candidate: { name: 'Deepa' },
          requirement: {
            title: 'Developer',
            client: { name: 'Acme', agency: { name: 'First Attempt' } },
          },
        }),
      },
      sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => unknown)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new OfferLettersService(prisma as unknown as PrismaService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const dto = (over: Record<string, unknown> = {}) => ({
    submissionId: SUB,
    joiningDate: '2026-12-20',
    designation: 'Engineer',
    annualCtcPaise: 1_200_050,
    body: 'Hello {{candidateName}}',
    ...over,
  });
  // For create: first findFirst of offerLetter is the "latest" lookup, then findOne reads the row again.
  const latest = (over: Record<string, unknown> = {}) => ({
    ...row,
    ...over,
  });

  describe('list', () => {
    it('returns the submission’s letters newest first, paged, with ISO dates', async () => {
      const page = await service.list(recruiter, {
        submissionId: SUB,
        page: 2,
        pageSize: 10,
      });
      const where = {
        AND: [
          offerLetterScope(recruiter),
          { submission: LIVE_SUBMISSION },
          { submissionId: SUB },
        ],
      };
      expect(prisma.offerLetter.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ version: 'desc' }],
          skip: 10,
          take: 10,
        }),
      );
      expect(prisma.offerLetter.count).toHaveBeenCalledWith({ where });
      expect(page).toMatchObject({ total: 1, page: 2, pageSize: 10 });
      expect(page.items[0]).toMatchObject({
        id: LETTER,
        joiningDate: '2026-12-20',
        createdAt: '2026-12-01T10:00:00.000Z',
      });
      expect(page.items[0].renderedBody).toContain('Deepa');
    });

    it('returns an empty page for Accounts, carrying the scope term', async () => {
      prisma.offerLetter.findMany.mockResolvedValue([]);
      prisma.offerLetter.count.mockResolvedValue(0);
      const page = await service.list(accounts, {
        submissionId: SUB,
        page: 1,
        pageSize: 10,
      });
      const { where } = prisma.offerLetter.findMany.mock.calls[0][0];
      expect(where.AND[0]).toEqual(offerLetterScope(accounts));
      expect(page).toEqual({ items: [], total: 0, page: 1, pageSize: 10 });
    });
  });

  describe('findOne', () => {
    it('is a 404 when the row is missing or out of scope', async () => {
      prisma.offerLetter.findFirst.mockResolvedValue(null);
      await expect(service.findOne(recruiter, LETTER)).rejects.toThrow(
        new NotFoundException('This offer letter was not found.'),
      );
      expect(prisma.offerLetter.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: LETTER },
          offerLetterScope(recruiter),
          { submission: LIVE_SUBMISSION },
        ],
      });
    });

    it('uses the write scope for a write lookup', async () => {
      await service.findOne(recruiter, LETTER, true);
      expect(prisma.offerLetter.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: LETTER },
          offerLetterWriteScope(recruiter),
          { submission: LIVE_SUBMISSION },
        ],
      });
    });
  });

  describe('forPdf', () => {
    it('writes one OFFER_LETTER sensitive read naming the candidate and the letter', async () => {
      prisma.submission.findUniqueOrThrow.mockResolvedValue({
        candidateId: 'c1',
      });
      const letter = await service.forPdf(recruiter, LETTER);
      expect(prisma.submission.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: SUB },
        select: { candidateId: true },
      });
      expect(prisma.sensitiveRead.create).toHaveBeenCalledTimes(1);
      expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
        data: {
          kind: 'OFFER_LETTER',
          actorId: ME,
          recordId: LETTER,
          candidateId: 'c1',
        },
      });
      expect(letter.id).toBe(LETTER);
    });

    it('is 404 out of the read scope, looked up with the read scope', async () => {
      prisma.offerLetter.findFirst.mockResolvedValue(null);
      await expect(service.forPdf(accounts, LETTER)).rejects.toThrow(
        new NotFoundException('This offer letter was not found.'),
      );
      expect(prisma.offerLetter.findFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: LETTER },
          offerLetterScope(accounts),
          { submission: LIVE_SUBMISSION },
        ],
      });
    });

    it('logs nothing when the letter is not visible', async () => {
      prisma.offerLetter.findFirst.mockResolvedValue(null);
      await expect(service.forPdf(recruiter, LETTER)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.submission.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('is a 404 when the submission is outside the write scope or archived', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      await expect(service.create(recruiter, dto())).rejects.toThrow(
        new NotFoundException(NO_SUBMISSION),
      );
      expect(prisma.submission.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: SUB }, submissionWriteScope(recruiter), LIVE_SUBMISSION],
        },
        select: { id: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a joining date before today in India, not UTC', async () => {
      // 20:00 UTC on 5 Dec is already 6 Dec in India: 5 Dec is yesterday.
      await expect(
        service.create(recruiter, dto({ joiningDate: '2026-12-05' })),
      ).rejects.toThrow(new BadRequestException(PAST_DATE));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('accepts a joining date equal to today in India', async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(null);
      await service.create(recruiter, dto({ joiningDate: '2026-12-06' }));
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(
        prisma.offerLetter.create.mock.calls[0][0].data.joiningDate,
      ).toEqual(new Date('2026-12-06T00:00:00.000Z'));
    });

    it('locks the submission row, then refuses a stage that is not Selected', async () => {
      prisma.submission.findUniqueOrThrow.mockResolvedValue({
        stage: 'INTERVIEW',
        candidate: { name: 'Deepa' },
        requirement: {
          title: 'Developer',
          client: { name: 'Acme', agency: { name: 'First Attempt' } },
        },
      });
      await expect(service.create(recruiter, dto())).rejects.toThrow(
        new BadRequestException(NOT_SELECTED),
      );
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, id] = prisma.$queryRaw.mock.calls[0] as [
        string[],
        string,
      ];
      expect(strings.join('?')).toContain('FOR UPDATE');
      expect(id).toBe(SUB);
      expect(prisma.offerLetter.create).not.toHaveBeenCalled();
    });

    it('takes the next version after the latest one read under the lock', async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(
        latest({ version: 7, designation: 'Other' }),
      );
      await service.create(recruiter, dto());
      expect(prisma.offerLetter.create.mock.calls[0][0].data.version).toBe(8);
      const order = [
        prisma.$queryRaw.mock.invocationCallOrder[0],
        prisma.offerLetter.findFirst.mock.invocationCallOrder[0],
        prisma.offerLetter.create.mock.invocationCallOrder[0],
      ];
      expect(order).toEqual([...order].sort((x, y) => x - y));
    });

    it('refuses a save identical to the latest version', async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(
        latest({ version: 4 }),
      );
      await expect(service.create(recruiter, dto())).rejects.toThrow(
        new BadRequestException(nothingChanged(4)),
      );
      expect(nothingChanged(4)).toBe(
        'Nothing changed since version 4. Change a value or the text to save a new version.',
      );
      expect(prisma.offerLetter.create).not.toHaveBeenCalled();
    });

    it.each([
      ['designation', { designation: 'Senior Engineer' }],
      ['body', { body: 'Another text' }],
      ['joining date by one day', { joiningDate: '2026-12-21' }],
      ['annual CTC by one paisa', { annualCtcPaise: 1_200_051 }],
    ])('saves the next version when only the %s differs', async (_n, over) => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(
        latest({ version: 2 }),
      );
      await service.create(recruiter, dto(over));
      const data = prisma.offerLetter.create.mock.calls[0][0].data;
      const { joiningDate, ...rest } = over as { joiningDate?: string };
      expect(data).toMatchObject({
        submissionId: SUB,
        version: 3,
        candidateName: 'Deepa',
        clientName: 'Acme',
        jobTitle: 'Developer',
        createdById: ME,
        ...rest,
      });
      if (joiningDate) {
        expect(data.joiningDate).toEqual(
          new Date(`${joiningDate}T00:00:00.000Z`),
        );
      }
    });

    it('treats an equal paise amount as nothing changed, and is exact in integers', async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(
        latest({ annualCtcPaise: 1_200_050 }),
      );
      await expect(
        service.create(recruiter, dto({ annualCtcPaise: 1_200_050 })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('saves version 1 with the default body when there is no earlier letter', async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(null);
      await service.create(recruiter, dto({ body: undefined }));
      expect(prisma.offerLetter.findFirst.mock.calls[0][0]).toEqual({
        where: { submissionId: SUB },
        orderBy: { version: 'desc' },
      });
      const data = prisma.offerLetter.create.mock.calls[0][0].data;
      expect(data.version).toBe(1);
      expect(data.body).toBe(
        OFFER_LETTER_DEFAULT_BODY.replace('{{agencyName}}', 'First Attempt'),
      );
      expect(data.body).toContain(
        'the position of {{designation}} with {{clientName}}, through First Attempt.',
      );
    });

    it("stores the letter's own agency name in the text for another agency (T-2508d)", async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(null);
      prisma.submission.findUniqueOrThrow.mockResolvedValue({
        stage: 'SELECTED',
        candidate: { name: 'Deepa' },
        requirement: {
          title: 'Developer',
          client: { name: 'Acme', agency: { name: 'Deepa $& Staffing' } },
        },
      });
      await service.create(recruiter, dto({ body: undefined }));
      const { body } = prisma.offerLetter.create.mock.calls[0][0].data;
      expect(body).toContain('through Deepa $& Staffing.');
      expect(body).not.toContain('First Attempt');
      expect(body).not.toContain('{{agencyName}}');
      expect(body).toContain('{{designation}}');
    });

    it('fills {{agencyName}} in a typed text before it is compared with the latest version', async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(
        latest({ body: 'From First Attempt' }),
      );
      await expect(
        service.create(recruiter, dto({ body: 'From {{ agencyName }}' })),
      ).rejects.toThrow(nothingChanged(2));
      expect(prisma.offerLetter.create).not.toHaveBeenCalled();
    });

    it('keeps an empty-string body instead of the default', async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(null);
      await service.create(recruiter, dto({ body: '' }));
      expect(prisma.offerLetter.create.mock.calls[0][0].data.body).toBe('');
    });

    it('re-reads the saved letter through findOne with the read scope', async () => {
      prisma.offerLetter.findFirst.mockResolvedValueOnce(null);
      prisma.offerLetter.create.mockResolvedValue({ id: 'new-id' });
      const result = await service.create(recruiter, dto());
      const lookup = prisma.offerLetter.findFirst.mock.calls[1][0];
      expect(lookup.where).toEqual({
        AND: [
          { id: 'new-id' },
          offerLetterScope(recruiter),
          { submission: LIVE_SUBMISSION },
        ],
      });
      expect(result.id).toBe(LETTER);
    });
  });
});
