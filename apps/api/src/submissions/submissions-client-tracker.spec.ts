import { ConflictException } from '@nestjs/common';
import { recruiterRows } from '../common/vendor-scope-spec.js';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  CLIENT_FIELDS_INVALID,
  CLIENT_FIELDS_MISSING,
  type Role,
} from '@fa/shared';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { submissionScope, submissionWriteScope } from '../common/data-scope.js';
import { EMAIL_TAKEN } from '../candidates/candidates.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PrescreeningService } from '../prescreening/prescreening.service.js';
import {
  CLIENT_FORM_DETAIL_MISSING,
  CLIENT_FORM_FILLED,
  CLIENT_FORM_NOT_FILLED,
  trackerSearch,
} from './client-tracker.js';
import {
  CLIENT_TRACKER_SORT_KEYS,
  type ClientTrackerQuery,
  type ClientTrackerSort,
} from './dto/client-tracker.query.js';
import { SubmissionsService, toTrackerRow } from './submissions.service.js';
import {
  CLIENT_FORM_DROPPED,
  CLIENT_FORM_UNCHANGED,
  NO_CLIENT_FORM,
  NO_SUBMISSION,
} from './submission-messages.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const CLIENT_B = '4c3d2e1f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CANDIDATE = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const REQUIREMENT = '1d2c3b4a-5f6e-4d7c-9b8a-6f5e4d3c2b1a';
const F_QUAL = '11111111-1111-4111-8111-111111111111';
const F_DOB = '22222222-2222-4222-8222-222222222222';
const F_OLD = '33333333-3333-4333-8333-333333333333';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });

const CREATED = new Date('2026-12-01T05:00:00Z');
const LATEST = new Date('2026-12-02T06:00:00Z');
const NOW = new Date('2026-12-10T08:00:00Z');
const NEXT = new Date('2026-12-20T04:30:00Z');
const FILLED_AT = new Date('2026-12-03T07:00:00Z');
/** The candidate's own details of the client form, all given (T-2540). */
const DETAILS = {
  email: 'deepa@example.com' as string | null,
  education: 'B.Com' as string | null,
  experienceMonths: 0 as number | null,
  dateOfBirth: new Date('2000-03-31T00:00:00Z') as Date | null,
};
/** The order the query DTO defaults to. */
const NEWEST = { sort: '-createdAt' as const };

const trackerRow = (extra: Record<string, unknown> = {}) => ({
  id: SUBMISSION,
  stage: 'INTERVIEW',
  status: null as string | null,
  postInterviewStatus: null as string | null,
  createdAt: CREATED,
  clientFormFilledAt: FILLED_AT as Date | null,
  clientFieldAnswers: [
    { fieldId: F_QUAL, label: 'Qualification', type: 'TEXT', value: 'B.Com' },
  ],
  candidate: {
    id: CANDIDATE,
    code: 7,
    name: 'Deepa',
    phone: '9876543210',
    email: 'deepa@example.com',
    education: 'B.Com',
    experienceMonths: 0,
    dateOfBirth: new Date('2000-03-31T00:00:00Z'),
    vendor: null as { id: string; name: string } | null,
  },
  requirement: {
    id: REQUIREMENT,
    code: 12,
    title: 'Telecaller',
    client: { id: CLIENT, name: 'Deepa Textiles' },
  },
  owner: { id: ME, name: 'Deepa' },
  interviews: [{ scheduledAt: LATEST, timeSet: true, status: 'COMPLETED' }],
  ...extra,
});

type TrackerInput = Parameters<typeof toTrackerRow>[0];
const asRow = (extra: Record<string, unknown> = {}) =>
  trackerRow(extra) as TrackerInput;

const fields = [
  {
    id: F_QUAL,
    label: 'Qualification',
    type: 'TEXT',
    options: [],
    required: true,
    position: 0,
  },
  {
    id: F_DOB,
    label: 'DOB',
    type: 'DATE',
    options: [],
    required: false,
    position: 1,
  },
];

describe('SubmissionsService client tracker (T-2465)', () => {
  let prisma: {
    submission: Record<
      'findMany' | 'count' | 'findFirst',
      ReturnType<typeof vi.fn>
    >;
    interview: { findMany: ReturnType<typeof vi.fn> };
    clientCustomField: { findMany: ReturnType<typeof vi.fn> };
    sensitiveRead: { create: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let tx: {
    requirement: { findFirst: ReturnType<typeof vi.fn> };
    submission: {
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    candidateNote: { create: ReturnType<typeof vi.fn> };
    candidate: Record<'findFirst' | 'update', ReturnType<typeof vi.fn>>;
    $queryRaw: ReturnType<typeof vi.fn>;
  };
  let service: SubmissionsService;

  /** The submission `visible` and `findOne` read (the `SUBMISSION_SELECT` shape). */
  const visibleRow = (stage = 'INTERVIEW', answers: unknown = null) => ({
    id: SUBMISSION,
    stage,
    status: null,
    customStage: null,
    postInterviewStatus: null,
    createdAt: CREATED,
    candidate: {
      id: CANDIDATE,
      code: 7,
      name: 'Deepa',
      currentCompany: null,
      vendor: null,
      ...DETAILS,
    },
    requirement: {
      id: REQUIREMENT,
      code: 12,
      title: 'Telecaller',
      client: {
        id: CLIENT,
        name: 'Deepa Textiles',
        managerId: ME,
        manager: { id: ME, name: 'Deepa' },
        onboardingOwner: null,
        agency: { onboardingOwner: null },
        submissionCustomFields: fields,
      },
    },
    owner: { id: ME, name: 'Deepa' },
    rejectionReason: null,
    clientFieldAnswers: answers,
    _count: { stageChanges: 0 },
    stageChanges: [],
    stageRequests: [],
    interviews: [] as { id: string }[],
  });

  beforeEach(() => {
    tx = {
      requirement: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ client: { submissionCustomFields: fields } }),
      },
      submission: {
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({ clientFieldAnswers: null, candidate: DETAILS }),
        update: vi.fn().mockResolvedValue({}),
      },
      candidateNote: { create: vi.fn().mockResolvedValue({}) },
      candidate: {
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn().mockResolvedValue({}),
      },
      // The submission's lock, then its candidate's (T-2542aa).
      $queryRaw: vi.fn().mockResolvedValue([{ candidateId: CANDIDATE }]),
    };
    prisma = {
      submission: {
        findMany: vi.fn().mockResolvedValue([trackerRow()]),
        count: vi.fn().mockResolvedValue(1),
        findFirst: vi.fn().mockResolvedValue(visibleRow()),
      },
      interview: { findMany: vi.fn().mockResolvedValue([]) },
      clientCustomField: { findMany: vi.fn().mockResolvedValue(fields) },
      sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (client: typeof tx) => Promise<unknown>)(tx),
      ),
    };
    service = new SubmissionsService(
      prisma as unknown as PrismaService,
      {} as PrescreeningService,
      {} as FeeRevisionsService,
      { get: vi.fn().mockResolvedValue(30) } as never,
    );
  });

  describe('list filters', () => {
    beforeEach(() => {
      prisma.submission.findMany.mockResolvedValue([visibleRow()]);
    });

    it('adds the client (through the job) and the requirement next to the scope and the live filter', async () => {
      await service.list(as('RECRUITER'), {
        clientId: CLIENT,
        requirementId: REQUIREMENT,
        page: 1,
        pageSize: 20,
      });
      const where = {
        AND: [
          recruiterRows(ME, AGENCY),
          LIVE_SUBMISSION,
          { requirement: { clientId: CLIENT } },
          { requirementId: REQUIREMENT },
        ],
      };
      expect(prisma.submission.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.submission.count).toHaveBeenCalledWith({ where });
    });

    it('leaves both out when not asked', async () => {
      await service.list(as('BOSS'), { page: 1, pageSize: 20 });
      expect(prisma.submission.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { requirement: { client: { agencyId: AGENCY } } },
            LIVE_SUBMISSION,
          ],
        },
      });
    });
  });

  describe('clientTracker', () => {
    const query = { ...NEWEST, clientId: CLIENT, page: 1, pageSize: 20 };

    // Only Date is faked, so the mocked promises still settle; `now` decides Upcoming vs Past (T-2492).
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    describe('with no client (T-2492)', () => {
      const all = { ...NEWEST, page: 2, pageSize: 5 };

      it.each<[Role, unknown]>([
        ['RECRUITER', recruiterRows(ME, AGENCY)],
        ['MANAGER', { requirement: { client: { managerId: ME } } }],
        ['BOSS', { requirement: { client: { agencyId: AGENCY } } }],
        ['TL', submissionScope(as('TL'))],
      ])(
        'reads every client’s live submissions in the %s scope, with no client term, paged with the total',
        async (role, scope) => {
          prisma.submission.count.mockResolvedValue(11);
          const page = await service.clientTracker(as(role), all);
          const where = { AND: [scope, LIVE_SUBMISSION] };
          expect(scope).toEqual(submissionScope(as(role)));
          expect(prisma.submission.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
              where,
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              skip: 5,
              take: 5,
            }),
          );
          expect(prisma.submission.count).toHaveBeenCalledWith({ where });
          expect(page).toMatchObject({ total: 11, page: 2, pageSize: 5 });
          expect(page.items).toHaveLength(1);
        },
      );

      it('answers rows of several clients, each naming its client, with no form fields read', async () => {
        prisma.submission.findMany.mockResolvedValue([
          trackerRow(),
          trackerRow({
            id: 'second',
            requirement: {
              id: 'req-b',
              code: 13,
              title: 'Field sales',
              client: { id: CLIENT_B, name: 'Deepa Foods' },
            },
          }),
        ]);
        prisma.submission.count.mockResolvedValue(2);
        const page = await service.clientTracker(as('MANAGER'), all);
        expect(page.fields).toEqual([]);
        expect(page.items.map((r) => r.requirement.client)).toEqual([
          { id: CLIENT, name: 'Deepa Textiles' },
          { id: CLIENT_B, name: 'Deepa Foods' },
        ]);
        expect(prisma.clientCustomField.findMany).not.toHaveBeenCalled();
      });

      it('still logs one list read for a page with rows, naming the filters as sent', async () => {
        await service.clientTracker(as('RECRUITER'), all);
        expect(prisma.sensitiveRead.create).toHaveBeenCalledTimes(1);
        expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
          data: {
            kind: 'CLIENT_TRACKER',
            actorId: ME,
            rowCount: 1,
            filters: { ...NEWEST, page: 2, pageSize: 5 },
          },
        });
      });

      it('keeps a requirement on its own, with the search', async () => {
        await service.clientTracker(as('RECRUITER'), {
          ...NEWEST,
          requirementId: REQUIREMENT,
          q: 'deepa',
          page: 1,
          pageSize: 20,
        });
        expect(prisma.submission.count).toHaveBeenCalledWith({
          where: {
            AND: [
              recruiterRows(ME, AGENCY),
              LIVE_SUBMISSION,
              { requirementId: REQUIREMENT },
              trackerSearch('deepa'),
            ],
          },
        });
        expect(prisma.clientCustomField.findMany).not.toHaveBeenCalled();
      });

      it('answers an empty page with no fields and no list read', async () => {
        prisma.submission.findMany.mockResolvedValue([]);
        prisma.submission.count.mockResolvedValue(0);
        const page = await service.clientTracker(as('RECRUITER'), all);
        expect(page).toEqual({
          fields: [],
          items: [],
          total: 0,
          page: 2,
          pageSize: 5,
        });
        expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
      });
    });

    it.each<[Role, unknown]>([
      ['BOSS', { requirement: { client: { agencyId: AGENCY } } }],
      ['MANAGER', { requirement: { client: { managerId: ME } } }],
      ['RECRUITER', recruiterRows(ME, AGENCY)],
      ['TL', submissionScope(as('TL'))],
    ])(
      'reads the client’s live submissions in the %s scope, newest first, paged',
      async (role, scope) => {
        await service.clientTracker(as(role), {
          ...query,
          page: 2,
          pageSize: 5,
        });
        const where = {
          AND: [scope, LIVE_SUBMISSION, { requirement: { clientId: CLIENT } }],
        };
        expect(prisma.submission.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            skip: 5,
            take: 5,
          }),
        );
        expect(prisma.submission.count).toHaveBeenCalledWith({ where });
      },
    );

    it('keeps the archive filter on the submission, candidate and job', async () => {
      await service.clientTracker(as('BOSS'), query);
      const { where } = prisma.submission.count.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      expect(where.AND).toContainEqual({
        archivedAt: null,
        candidate: { archivedAt: null },
        requirement: { archivedAt: null },
      });
    });

    it('adds the requirement and the search', async () => {
      await service.clientTracker(as('BOSS'), {
        ...query,
        requirementId: REQUIREMENT,
        q: 'deepa',
      });
      expect(prisma.submission.count).toHaveBeenCalledWith({
        where: {
          AND: [
            { requirement: { client: { agencyId: AGENCY } } },
            LIVE_SUBMISSION,
            { requirement: { clientId: CLIENT } },
            { requirementId: REQUIREMENT },
            trackerSearch('deepa'),
          ],
        },
      });
    });

    it('answers slim rows with the stored answers and the latest interview, and logs one list read', async () => {
      const page = await service.clientTracker(as('RECRUITER'), query);
      expect(page).toEqual({
        fields,
        items: [
          {
            id: SUBMISSION,
            stage: 'INTERVIEW',
            status: null,
            postInterviewStatus: null,
            createdAt: CREATED.toISOString(),
            clientFormFilled: true,
            clientFormFilledAt: FILLED_AT.toISOString(),
            candidate: {
              id: CANDIDATE,
              code: 7,
              name: 'Deepa',
              phone: '9876543210',
              email: 'deepa@example.com',
              education: 'B.Com',
              experienceMonths: 0,
              dateOfBirth: '2000-03-31',
            },
            requirement: {
              id: REQUIREMENT,
              code: 12,
              title: 'Telecaller',
              client: { id: CLIENT, name: 'Deepa Textiles' },
            },
            owner: { id: ME, name: 'Deepa' },
            vendor: null,
            interviewAt: LATEST.toISOString(),
            interviewTimeSet: true,
            interviewUpcoming: false,
            clientFieldAnswers: [
              {
                fieldId: F_QUAL,
                label: 'Qualification',
                type: 'TEXT',
                value: 'B.Com',
              },
            ],
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      });
      // The select carries no candidate custom values, so no hidden field can leak (D-22465a).
      const { select } = prisma.submission.findMany.mock.calls[0][0] as {
        select: { candidate: { select: Record<string, unknown> } };
      };
      expect(select.candidate.select).not.toHaveProperty('customFields');
      expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
        data: {
          kind: 'CLIENT_TRACKER',
          actorId: ME,
          rowCount: 1,
          filters: { ...NEWEST, clientId: CLIENT, page: 1, pageSize: 20 },
        },
      });
    });

    describe('filters and order (T-2503)', () => {
      const asked = { ...NEWEST, page: 1, pageSize: 20 };
      const run = async (over: Partial<ClientTrackerQuery>) => {
        await service.clientTracker(as('RECRUITER'), { ...asked, ...over });
        const args = prisma.submission.findMany.mock.calls[0][0] as {
          where: { AND: unknown[] };
          orderBy: unknown[];
        };
        expect(prisma.submission.count).toHaveBeenCalledWith({
          where: args.where,
        });
        return args;
      };
      // Every filter stands next to the caller's scope and the live filter.
      const filtered = (...terms: unknown[]) => ({
        AND: [recruiterRows(ME, AGENCY), LIVE_SUBMISSION, ...terms],
      });
      const standing = { status: { not: 'CANCELLED' } };

      it.each<[string, Partial<ClientTrackerQuery>, unknown]>([
        [
          'qualification: text in the education, any case',
          { qualification: 'b.com' },
          {
            candidate: {
              education: { contains: 'b.com', mode: 'insensitive' },
            },
          },
        ],
        [
          'fresher: exactly 0 months',
          { experience: 'FRESHER' },
          { candidate: { experienceMonths: 0 } },
        ],
        [
          'experienced: more than 0 months',
          { experience: 'EXPERIENCED' },
          { candidate: { experienceMonths: { gt: 0 } } },
        ],
        [
          'aligned by, inside the scope',
          { ownerId: CANDIDATE },
          { ownerId: CANDIDATE },
        ],
        ['form filled', { form: 'FILLED' }, CLIENT_FORM_FILLED],
        ['form not filled', { form: 'NOT_FILLED' }, CLIENT_FORM_NOT_FILLED],
        [
          'interview range: a round in it and none after it, in India days',
          { interviewFrom: '2026-12-01', interviewTo: '2026-12-31' },
          {
            interviews: {
              some: {
                ...standing,
                scheduledAt: {
                  gte: new Date('2026-11-30T18:30:00Z'),
                  lt: new Date('2026-12-31T18:30:00Z'),
                },
              },
              none: {
                ...standing,
                scheduledAt: { gte: new Date('2026-12-31T18:30:00Z') },
              },
            },
          },
        ],
        [
          'interview from only: some round on or after it',
          { interviewFrom: '2026-12-01' },
          {
            interviews: {
              some: {
                ...standing,
                scheduledAt: { gte: new Date('2026-11-30T18:30:00Z') },
              },
            },
          },
        ],
        [
          'interview to only: a round before its end and none after',
          { interviewTo: '2026-12-01' },
          {
            interviews: {
              some: {
                ...standing,
                scheduledAt: { lt: new Date('2026-12-01T18:30:00Z') },
              },
              none: {
                ...standing,
                scheduledAt: { gte: new Date('2026-12-01T18:30:00Z') },
              },
            },
          },
        ],
        [
          'form filled range, in India days (T-2512)',
          { filledFrom: '2026-12-01', filledTo: '2026-12-01' },
          {
            clientFormFilledAt: {
              gte: new Date('2026-11-30T18:30:00Z'),
              lt: new Date('2026-12-01T18:30:00Z'),
            },
          },
        ],
        [
          'form filled from only',
          { filledFrom: '2026-12-01' },
          { clientFormFilledAt: { gte: new Date('2026-11-30T18:30:00Z') } },
        ],
        [
          'form filled to only',
          { filledTo: '2026-12-01' },
          { clientFormFilledAt: { lt: new Date('2026-12-01T18:30:00Z') } },
        ],
        [
          'birth date range, both days included (T-2512)',
          { dobFrom: '2000-01-01', dobTo: '2000-12-31' },
          {
            candidate: {
              dateOfBirth: {
                gte: new Date('2000-01-01T00:00:00Z'),
                lte: new Date('2000-12-31T00:00:00Z'),
              },
            },
          },
        ],
        [
          'birth date from only',
          { dobFrom: '2000-01-01' },
          { candidate: { dateOfBirth: { gte: new Date('2000-01-01') } } },
        ],
        [
          'birth date to only',
          { dobTo: '2000-12-31' },
          { candidate: { dateOfBirth: { lte: new Date('2000-12-31') } } },
        ],
        [
          'vendor, inside the scope (T-2512)',
          { vendorId: CLIENT_B },
          { candidate: { vendorId: CLIENT_B } },
        ],
      ])('%s', async (_label, over, term) => {
        const { where } = await run(over);
        expect(where).toEqual(filtered(term));
      });

      it('reads filled from the answers, or from the time of a form with no questions (T-2519)', () => {
        expect(CLIENT_FORM_FILLED).toEqual({
          OR: [
            { clientFieldAnswers: { not: Prisma.DbNull } },
            { clientFormFilledAt: { not: null } },
          ],
          candidate: { NOT: CLIENT_FORM_DETAIL_MISSING },
        });
        expect(CLIENT_FORM_NOT_FILLED).toEqual({
          OR: [
            {
              clientFieldAnswers: { equals: Prisma.DbNull },
              clientFormFilledAt: null,
            },
            { candidate: CLIENT_FORM_DETAIL_MISSING },
          ],
        });
        expect(CLIENT_FORM_DETAIL_MISSING).toEqual({
          OR: [
            { email: null },
            { education: null },
            { education: '' },
            { experienceMonths: null },
            { dateOfBirth: null },
          ],
        });
      });

      it('adds every filter together', async () => {
        const { where } = await run({
          clientId: CLIENT,
          requirementId: REQUIREMENT,
          ownerId: ME,
          qualification: 'mba',
          experience: 'FRESHER',
          interviewFrom: '2026-12-01',
          form: 'FILLED',
          q: 'deepa',
        });
        expect(where.AND).toHaveLength(10);
      });

      it('drops empty text filters', async () => {
        const { where } = await run({ q: '', qualification: '' });
        expect(where).toEqual(filtered());
      });

      it('searches the email too, and the phone only for a phone number', async () => {
        const { where } = await run({ q: '+91 98765-43210' });
        const search = where.AND[2] as { OR: unknown[] };
        expect(search.OR).toContainEqual({
          candidate: { phone: { contains: '9876543210' } },
        });
        expect(search.OR).toContainEqual({
          candidate: {
            email: { contains: '+91 98765-43210', mode: 'insensitive' },
          },
        });
        expect(trackerSearch('deepa@example.com').OR).toHaveLength(4);
        expect(trackerSearch('98').OR).toHaveLength(4);
        expect(trackerSearch('987').OR).toHaveLength(5);
      });

      it('searches the vendor and the person who aligned them (T-2512)', () => {
        const name = { contains: 'deepa', mode: 'insensitive' };
        const { OR } = trackerSearch('deepa');
        expect(OR).toContainEqual({ candidate: { vendor: { name } } });
        expect(OR).toContainEqual({ owner: { name } });
      });

      const last = (sort: 'asc' | 'desc') => ({ sort, nulls: 'last' });
      const columns = (sort: 'asc' | 'desc') => ({
        createdAt: { createdAt: sort },
        clientFormFilledAt: { clientFormFilledAt: last(sort) },
        name: { candidate: { name: sort } },
        phone: { candidate: { phone: sort } },
        email: { candidate: { email: last(sort) } },
        qualification: { candidate: { education: last(sort) } },
        experience: { candidate: { experienceMonths: last(sort) } },
        dateOfBirth: { candidate: { dateOfBirth: last(sort) } },
        position: { requirement: { title: sort } },
        client: { requirement: { client: { name: sort } } },
        owner: { owner: { name: sort } },
        vendor: { candidate: { vendor: { name: sort } } },
        stage: { stage: sort },
        outcome: { postInterviewStatus: last(sort) },
        // Through the view, so a row with no interview is null and sorts last both ways (T-2512).
        interview: { latestInterview: { scheduledAt: last(sort) } },
      });

      it.each(CLIENT_TRACKER_SORT_KEYS)(
        'orders by %s both ways, then by id',
        async (key) => {
          const up = await run({ sort: key });
          expect(up.orderBy).toEqual([columns('asc')[key], { id: 'asc' }]);
          prisma.submission.findMany.mockClear();
          const down = await run({ sort: `-${key}` as ClientTrackerSort });
          expect(down.orderBy).toEqual([columns('desc')[key], { id: 'desc' }]);
        },
      );
    });

    it('reads the client’s live form fields in the caller’s agency, in form order', async () => {
      await service.clientTracker(as('RECRUITER'), query);
      expect(prisma.clientCustomField.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            clientId: CLIENT,
            client: { agencyId: AGENCY },
            archivedAt: null,
          },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        }),
      );
    });

    it('still names the columns on a page past the end', async () => {
      prisma.submission.findMany.mockResolvedValue([]);
      prisma.submission.count.mockResolvedValue(3);
      const page = await service.clientTracker(as('BOSS'), {
        ...query,
        page: 5,
      });
      expect(page.fields).toEqual(fields);
      expect(page.items).toEqual([]);
      expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
    });

    it('reads the latest round past or upcoming in the row select, leaving out cancelled ones, with no second read (T-2492)', async () => {
      await service.clientTracker(as('BOSS'), query);
      const { select } = prisma.submission.findMany.mock.calls[0][0] as {
        select: Record<string, unknown>;
      };
      expect(select.interviews).toEqual({
        where: { status: { not: 'CANCELLED' } },
        select: { scheduledAt: true, timeSet: true, status: true },
        orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }],
        take: 1,
      });
      expect(select).toMatchObject({
        stage: true,
        status: true,
        postInterviewStatus: true,
        requirement: {
          select: { client: { select: { id: true, name: true } } },
        },
      });
      expect(prisma.interview.findMany).not.toHaveBeenCalled();
    });

    it('keeps a past round as the latest interview, marked past (T-2492)', async () => {
      const page = await service.clientTracker(as('BOSS'), query);
      expect(page.items[0]).toMatchObject({
        interviewAt: LATEST.toISOString(),
        interviewUpcoming: false,
      });
    });

    it('marks a scheduled round still to come as upcoming (T-2492)', async () => {
      prisma.submission.findMany.mockResolvedValue([
        trackerRow({
          interviews: [
            { scheduledAt: NEXT, timeSet: true, status: 'SCHEDULED' },
          ],
        }),
      ]);
      const page = await service.clientTracker(as('BOSS'), query);
      expect(page.items[0]).toMatchObject({
        interviewAt: NEXT.toISOString(),
        interviewUpcoming: true,
      });
    });

    it('answers an empty page without a fields read or a list read', async () => {
      prisma.submission.findMany.mockResolvedValue([]);
      prisma.submission.count.mockResolvedValue(0);
      const page = await service.clientTracker(as('BOSS'), {
        ...query,
        page: 99,
      });
      expect(page).toEqual({
        fields: [],
        items: [],
        total: 0,
        page: 99,
        pageSize: 20,
      });
      // No submission of the client in scope: its form is not described.
      expect(prisma.clientCustomField.findMany).not.toHaveBeenCalled();
      expect(prisma.interview.findMany).not.toHaveBeenCalled();
      expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
    });
  });

  describe('toTrackerRow', () => {
    it('reads no interview, no birth date and malformed answers as empty', () => {
      const row = toTrackerRow(
        asRow({
          interviews: [],
          clientFieldAnswers: { not: 'a list' },
          candidate: {
            ...trackerRow().candidate,
            dateOfBirth: null,
            vendor: { id: 'v1', name: 'Deepa Staffing' },
          },
        }),
        NOW,
      );
      expect(row.interviewAt).toBeNull();
      expect(row.interviewUpcoming).toBe(false);
      expect(row.candidate.dateOfBirth).toBeNull();
      expect(row.clientFieldAnswers).toEqual([]);
      expect(row.vendor).toEqual({ id: 'v1', name: 'Deepa Staffing' });
    });

    it.each<[string, Record<string, unknown>, boolean, string | null]>([
      ['a form with its time', {}, true, FILLED_AT.toISOString()],
      [
        'a form filled before the time was kept',
        { clientFormFilledAt: null },
        true,
        null,
      ],
      [
        'no form',
        { clientFieldAnswers: null, clientFormFilledAt: null },
        false,
        null,
      ],
    ])(
      'marks %s, keeping the put-forward time (T-2503)',
      (_label, extra, filled, at) => {
        const row = toTrackerRow(asRow(extra), NOW);
        expect(row.clientFormFilled).toBe(filled);
        expect(row.clientFormFilledAt).toBe(at);
        expect(row.createdAt).toBe(CREATED.toISOString());
      },
    );

    it.each(['email', 'education', 'experienceMonths', 'dateOfBirth'])(
      'is not filled while the candidate has no %s, answers or not (T-2540)',
      (detail) => {
        const candidate = { ...trackerRow().candidate, [detail]: null };
        expect(toTrackerRow(asRow({ candidate }), NOW).clientFormFilled).toBe(
          false,
        );
      },
    );

    it('maps the stage, its status, the outcome and the job’s client (T-2492)', () => {
      const row = toTrackerRow(
        asRow({
          stage: 'DROPPED',
          status: 'NOT_INTERESTED',
          postInterviewStatus: 'SELECTED',
        }),
        NOW,
      );
      expect(row).toMatchObject({
        stage: 'DROPPED',
        status: 'NOT_INTERESTED',
        postInterviewStatus: 'SELECTED',
        requirement: { client: { id: CLIENT, name: 'Deepa Textiles' } },
      });
    });

    it.each<[string, Date, string, boolean]>([
      ['a scheduled round still to come', NEXT, 'SCHEDULED', true],
      ['a scheduled round at this very moment', NOW, 'SCHEDULED', true],
      [
        'a scheduled round a minute ago',
        new Date(NOW.getTime() - 60_000),
        'SCHEDULED',
        false,
      ],
      ['a completed round in the past', LATEST, 'COMPLETED', false],
      ['a no-show round in the past', LATEST, 'NO_SHOW', false],
      ['a completed round dated ahead', NEXT, 'COMPLETED', false],
    ])('reads %s (upcoming flag checked)', (_label, at, status, upcoming) => {
      const row = toTrackerRow(
        asRow({ interviews: [{ scheduledAt: at, timeSet: true, status }] }),
        NOW,
      );
      expect(row.interviewAt).toBe(at.toISOString());
      expect(row.interviewTimeSet).toBe(true);
      expect(row.interviewUpcoming).toBe(upcoming);
    });
  });

  describe('toTrackerRow with a day-only round (T-2507)', () => {
    // The start of 22 Dec in India is 18:30 UTC on 21 Dec; the day is over at 18:30 UTC on 22 Dec.
    const DAY = new Date('2026-12-21T18:30:00.000Z');
    it.each<[string, string, boolean]>([
      ['in the afternoon of its day', '2026-12-22T09:30:00.000Z', true],
      ['at the very end of its day', '2026-12-22T18:30:00.000Z', true],
      ['once the day is over', '2026-12-22T18:31:00.000Z', false],
    ])('is read %s', (_label, now, upcoming) => {
      const row = toTrackerRow(
        asRow({
          interviews: [
            { scheduledAt: DAY, timeSet: false, status: 'SCHEDULED' },
          ],
        }),
        new Date(now),
      );
      expect(row).toMatchObject({
        interviewAt: DAY.toISOString(),
        interviewTimeSet: false,
        interviewUpcoming: upcoming,
      });
    });
  });

  describe('updateClientAnswers', () => {
    const dto = { clientFieldAnswers: { [F_QUAL]: ' B.Com ', [F_DOB]: '' } };

    // The form timestamp is the moment of the save (T-2503).
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    describe('row locks (T-2542aa)', () => {
      const dto = { clientFieldAnswers: { [F_QUAL]: 'B.Com' } };

      it('locks the submission first, then its candidate, before any read or write', async () => {
        await service.updateClientAnswers(as('RECRUITER'), SUBMISSION, dto);
        const locks = tx.$queryRaw.mock.calls.map(([sql, ...ids]) => {
          const text = (sql as string[]).join('?');
          expect(text).toMatch(/FOR UPDATE\s*$/);
          return [/FROM "(\w+)"/.exec(text)?.[1], ...(ids as string[])];
        });
        expect(locks).toEqual([
          ['submissions', SUBMISSION],
          ['candidates', CANDIDATE],
        ]);
        expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
          tx.submission.findUniqueOrThrow.mock.invocationCallOrder[0] ?? 0,
        );
      });

      it('writes to the candidate a merge moved the submission to meanwhile', async () => {
        tx.$queryRaw.mockResolvedValue([{ candidateId: 'survivor' }]);
        await service.updateClientAnswers(as('RECRUITER'), SUBMISSION, dto);
        expect(tx.$queryRaw.mock.calls[1]?.[1]).toBe('survivor');
        expect(tx.candidateNote.create.mock.calls[0]?.[0].data).toMatchObject({
          candidateId: 'survivor',
        });
      });

      it('is a 404, writing nothing, when the submission is gone under the lock', async () => {
        tx.$queryRaw.mockResolvedValue([]);
        await expect(
          service.updateClientAnswers(as('RECRUITER'), SUBMISSION, dto),
        ).rejects.toThrow(NotFoundException);
        expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
        expect(tx.submission.update).not.toHaveBeenCalled();
        expect(tx.candidateNote.create).not.toHaveBeenCalled();
      });
    });

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER'])(
      'looks the submission up in the %s write scope',
      async (role) => {
        await service.updateClientAnswers(as(role), SUBMISSION, dto);
        expect(prisma.submission.findFirst.mock.calls[0][0]).toEqual(
          expect.objectContaining({
            where: {
              AND: [
                { id: SUBMISSION },
                submissionWriteScope(as(role)),
                LIVE_SUBMISSION,
              ],
            },
          }),
        );
      },
    );

    it('is a 404 outside the scope (or for Accounts, who reach none) and writes nothing', async () => {
      prisma.submission.findFirst.mockResolvedValue(null);
      await expect(
        service.updateClientAnswers(as('ACCOUNTS'), SUBMISSION, dto),
      ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
      expect(prisma.submission.findFirst.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          where: {
            AND: [{ id: SUBMISSION }, { id: { in: [] } }, LIVE_SUBMISSION],
          },
        }),
      );
      expect(tx.submission.update).not.toHaveBeenCalled();
    });

    it('stores the new snapshot and writes the change in the candidate’s notes', async () => {
      await service.updateClientAnswers(as('RECRUITER'), SUBMISSION, dto);
      expect(tx.requirement.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: REQUIREMENT } }),
      );
      expect(tx.submission.update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: {
          clientFieldAnswers: [
            {
              fieldId: F_QUAL,
              label: 'Qualification',
              type: 'TEXT',
              value: 'B.Com',
            },
          ],
          clientFormFilledAt: NOW,
        },
      });
      expect(tx.candidateNote.create).toHaveBeenCalledWith({
        data: {
          candidateId: CANDIDATE,
          authorId: ME,
          body: 'Client form updated for REQ-0012 Telecaller. Qualification: blank → "B.Com".',
        },
      });
      // Answers with the submission as it now is.
      expect(prisma.submission.findFirst).toHaveBeenCalledTimes(2);
    });

    it('answers with the client’s live fields, read with the submission (T-2465)', async () => {
      const res = await service.findOne(as('BOSS'), SUBMISSION);
      expect(res.clientFields).toEqual(fields);
      expect(res.requirement.client).toEqual({
        id: CLIENT,
        name: 'Deepa Textiles',
      });
      const { select } = prisma.submission.findFirst.mock.calls[0][0] as {
        select: {
          requirement: {
            select: { client: { select: Record<string, unknown> } };
          };
        };
      };
      expect(
        select.requirement.select.client.select.submissionCustomFields,
      ).toEqual(
        expect.objectContaining({ where: { archivedAt: null }, take: 20 }),
      );
    });

    it('keeps an earlier answer to a field archived since', async () => {
      const old = { fieldId: F_OLD, label: 'Old', type: 'TEXT', value: 'x' };
      tx.submission.findUniqueOrThrow.mockResolvedValue({
        candidate: DETAILS,
        clientFieldAnswers: [old],
      });
      await service.updateClientAnswers(as('BOSS'), SUBMISSION, dto);
      expect(tx.submission.update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: {
          clientFieldAnswers: [
            expect.objectContaining({ fieldId: F_QUAL }),
            old,
          ],
          clientFormFilledAt: NOW,
        },
      });
    });

    it('clears the column when no answer is left', async () => {
      const optional = fields.map((f) => ({ ...f, required: false }));
      tx.requirement.findFirst.mockResolvedValue({
        client: { submissionCustomFields: optional },
      });
      tx.submission.findUniqueOrThrow.mockResolvedValue({
        candidate: DETAILS,
        clientFieldAnswers: [
          { fieldId: F_DOB, label: 'DOB', type: 'DATE', value: '2000-01-01' },
        ],
      });
      await service.updateClientAnswers(as('BOSS'), SUBMISSION, {
        clientFieldAnswers: {},
      });
      expect(tx.submission.update).toHaveBeenCalledWith({
        where: { id: SUBMISSION },
        data: { clientFieldAnswers: Prisma.DbNull, clientFormFilledAt: null },
      });
      expect(tx.candidateNote.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          body: 'Client form updated for REQ-0012 Telecaller. DOB: "2000-01-01" → blank.',
        }) as unknown,
      });
    });

    it('is a 400 CLIENT_FIELDS_MISSING with the field ids when a required answer is left out', async () => {
      const error = await service
        .updateClientAnswers(as('BOSS'), SUBMISSION, {
          clientFieldAnswers: { [F_DOB]: '2000-01-01' },
        })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        statusCode: 400,
        code: CLIENT_FIELDS_MISSING,
        fieldIds: [F_QUAL],
      });
      expect(tx.submission.update).not.toHaveBeenCalled();
      expect(tx.candidateNote.create).not.toHaveBeenCalled();
    });

    it('is a 400 CLIENT_FIELDS_INVALID when an answer does not fit its type', async () => {
      const error = await service
        .updateClientAnswers(as('BOSS'), SUBMISSION, {
          clientFieldAnswers: { [F_QUAL]: 'B.Com', [F_DOB]: '31-03-2000' },
        })
        .catch((e: unknown) => e);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: CLIENT_FIELDS_INVALID,
        fieldIds: [F_DOB],
      });
      expect(tx.submission.update).not.toHaveBeenCalled();
    });

    describe('the candidate’s own details (T-2540, D-22533)', () => {
      const blank = {
        email: null,
        education: ' ',
        experienceMonths: null,
        dateOfBirth: null,
      };
      const given = {
        email: 'deepa@example.com',
        education: 'B.Com',
        experienceMonths: 0,
        dateOfBirth: '2000-03-31',
      };
      const noQuestions = () =>
        tx.requirement.findFirst.mockResolvedValue({
          client: { submissionCustomFields: [] },
        });
      const at = (candidate: object, answers: unknown = null) =>
        tx.submission.findUniqueOrThrow.mockResolvedValue({
          clientFieldAnswers: answers,
          candidate,
        });

      it('fills the blank ones under the row lock and notes which, never their values', async () => {
        noQuestions();
        at(blank);
        await service.updateClientAnswers(as('RECRUITER'), SUBMISSION, {
          clientFieldAnswers: {},
          candidateDetails: given,
        });
        expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
        expect(tx.candidate.findFirst).toHaveBeenCalledWith({
          where: {
            agencyId: AGENCY,
            email: 'deepa@example.com',
            id: { not: CANDIDATE },
          },
          select: { id: true },
        });
        expect(tx.candidate.update).toHaveBeenCalledWith({
          where: { id: CANDIDATE },
          data: { ...given, dateOfBirth: new Date('2000-03-31T00:00:00Z') },
        });
        expect(tx.submission.update.mock.calls[0]?.[0].data).toEqual({
          clientFieldAnswers: Prisma.DbNull,
          clientFormFilledAt: NOW,
        });
        expect(tx.candidateNote.create.mock.calls[0]?.[0].data.body).toBe(
          'Added from the client form for REQ-0012 Telecaller: email, qualification, experience and date of birth.',
        );
      });

      it('never changes a detail the candidate has', async () => {
        at({ ...DETAILS, dateOfBirth: null });
        await service.updateClientAnswers(as('BOSS'), SUBMISSION, {
          ...dto,
          candidateDetails: { ...given, email: 'other@example.com' },
        });
        expect(tx.candidate.findFirst).not.toHaveBeenCalled();
        expect(tx.candidate.update.mock.calls[0]?.[0].data).toEqual({
          dateOfBirth: new Date('2000-03-31T00:00:00Z'),
        });
      });

      it('leaves the form not filled while a detail is still blank at a client that asks nothing', async () => {
        noQuestions();
        at(blank);
        await service.updateClientAnswers(as('BOSS'), SUBMISSION, {
          clientFieldAnswers: {},
          candidateDetails: { education: 'B.Com' },
        });
        expect(tx.submission.update.mock.calls[0]?.[0].data).toMatchObject({
          clientFormFilledAt: null,
        });
      });

      it('refuses a save that gives nothing', async () => {
        noQuestions();
        at(blank);
        await expect(
          service.updateClientAnswers(as('BOSS'), SUBMISSION, {
            clientFieldAnswers: {},
            candidateDetails: { email: null },
          }),
        ).rejects.toThrow(new BadRequestException(CLIENT_FORM_UNCHANGED));
        expect(tx.candidate.update).not.toHaveBeenCalled();
      });

      it('is a 409 for an email another candidate has, also when both save at once', async () => {
        const save = () =>
          service.updateClientAnswers(as('BOSS'), SUBMISSION, {
            ...dto,
            candidateDetails: given,
          });
        at(blank);
        tx.candidate.findFirst.mockResolvedValueOnce({ id: 'other' });
        await expect(save()).rejects.toThrow(
          new ConflictException(EMAIL_TAKEN),
        );
        expect(tx.candidate.update).not.toHaveBeenCalled();
        tx.candidate.update.mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('dup', {
            code: 'P2002',
            clientVersion: '7',
          }),
        );
        await expect(save()).rejects.toThrow(
          new ConflictException(EMAIL_TAKEN),
        );
        tx.candidate.update.mockRejectedValueOnce(new Error('db down'));
        await expect(save()).rejects.toThrow('db down');
      });

      it('is a 400 for a date of birth in the future', async () => {
        at({ ...DETAILS, dateOfBirth: null });
        await expect(
          service.updateClientAnswers(as('BOSS'), SUBMISSION, {
            ...dto,
            candidateDetails: { dateOfBirth: '2027-01-01' },
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(tx.submission.update).not.toHaveBeenCalled();
      });

      it('names the blank ones on the submission and keeps the values out of it', async () => {
        const row = visibleRow();
        prisma.submission.findFirst.mockResolvedValue({
          ...row,
          candidate: { ...row.candidate, ...blank },
        });
        const res = await service.findOne(as('BOSS'), SUBMISSION);
        expect(res.missingCandidateDetails).toEqual([
          'email',
          'education',
          'experienceMonths',
          'dateOfBirth',
        ]);
        expect(res.candidate).not.toHaveProperty('email');
        expect(res.candidate).not.toHaveProperty('dateOfBirth');
      });
    });

    it('refuses a dropped candidate before any write', async () => {
      prisma.submission.findFirst.mockResolvedValue(visibleRow('DROPPED'));
      await expect(
        service.updateClientAnswers(as('BOSS'), SUBMISSION, dto),
      ).rejects.toThrow(new BadRequestException(CLIENT_FORM_DROPPED));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a client with no live form fields', async () => {
      tx.requirement.findFirst.mockResolvedValue({
        client: { submissionCustomFields: [] },
      });
      await expect(
        service.updateClientAnswers(as('BOSS'), SUBMISSION, dto),
      ).rejects.toThrow(new BadRequestException(NO_CLIENT_FORM));
      expect(tx.submission.update).not.toHaveBeenCalled();
    });

    it('refuses the same answers again', async () => {
      tx.submission.findUniqueOrThrow.mockResolvedValue({
        candidate: DETAILS,
        clientFieldAnswers: [
          {
            fieldId: F_QUAL,
            label: 'Qualification',
            type: 'TEXT',
            value: 'B.Com',
          },
        ],
      });
      await expect(
        service.updateClientAnswers(as('BOSS'), SUBMISSION, dto),
      ).rejects.toThrow(new BadRequestException(CLIENT_FORM_UNCHANGED));
      expect(tx.submission.update).not.toHaveBeenCalled();
      expect(tx.candidateNote.create).not.toHaveBeenCalled();
    });
  });
});
