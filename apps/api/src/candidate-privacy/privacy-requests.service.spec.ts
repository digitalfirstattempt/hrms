import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PRIVACY_REQUEST_DUE_DAYS } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { assertCandidateVisible } from '../candidates/candidate-visible.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { hiddenFieldIds } from '../custom-fields/custom-fields.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  eraseCandidate,
  eraseMatchingApplications,
} from './erase-candidate.js';
import {
  EXPORT_NOT_ACCESS,
  EXPORT_ROW_CAP,
  NO_REQUEST,
  PrivacyRequestsService,
  REJECT_NEEDS_REASON,
  REQUEST_ALREADY_OPEN,
  REQUEST_ERASED,
  REQUEST_NOT_OPEN,
} from './privacy-requests.service.js';

vi.mock('../candidates/candidate-visible.js', () => ({
  assertCandidateVisible: vi.fn(),
}));
vi.mock('../custom-fields/custom-fields.service.js', () => ({
  hiddenFieldIds: vi.fn(),
}));
vi.mock('./erase-candidate.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./erase-candidate.js')>()),
  eraseCandidate: vi.fn(),
  eraseMatchingApplications: vi.fn(),
}));

/**
 * The privacy review list with a candidate aged past the window (T-2413): the app cannot age a candidate, so QA never
 * saw a non-empty list. A pinned clock and a mocked Prisma stand in for the 730 days.
 */

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CANDIDATE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const OWNER = {
  agencyId: AGENCY,
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
};
// 19:00 UTC: already the next day in India, so the cutoff is an instant, not an India day.
const NOW = new Date('2026-11-28T19:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function setup(days: number, rows: object[], total: number) {
  const findMany = vi.fn().mockReturnValue('findMany');
  const count = vi.fn().mockReturnValue('count');
  const $transaction = vi.fn().mockResolvedValue([rows, total]);
  const get = vi.fn().mockResolvedValue(days);
  const service = new PrivacyRequestsService(
    {
      candidate: { findMany, count },
      $transaction,
    } as unknown as PrismaService,
    { get } as unknown as AppSettingsService,
    {} as unknown as FileStorageService,
  );
  return { findMany, count, $transaction, get, service };
}

describe('PrivacyRequestsService.reviewList (T-2413)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists a candidate untouched for longer than the review window', async () => {
    const lastChanged = new Date(NOW.getTime() - 800 * DAY);
    const { findMany, count, $transaction, get, service } = setup(
      730,
      [
        {
          id: CANDIDATE,
          code: 7,
          name: 'Deepa',
          updatedAt: lastChanged,
          owner: { id: ME, name: 'Deepa' },
        },
      ],
      1,
    );
    await expect(
      service.reviewList(OWNER, { page: 1, pageSize: 25 }),
    ).resolves.toEqual({
      items: [
        {
          id: CANDIDATE,
          code: 'CAND-0007',
          name: 'Deepa',
          owner: { id: ME, name: 'Deepa' },
          lastChangedAt: lastChanged.toISOString(),
        },
      ],
      total: 1,
      page: 1,
      pageSize: 25,
      days: 730,
    });
    expect(get).toHaveBeenCalledWith('privacy.candidateRetentionDays', AGENCY);
    expect($transaction).toHaveBeenCalledWith(['findMany', 'count']);

    const cutoff = new Date(NOW.getTime() - 730 * DAY);
    const args = findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({
      agencyId: AGENCY,
      archivedAt: null,
      erasedAt: null,
      updatedAt: { lt: cutoff },
      noteLog: { none: { createdAt: { gte: cutoff } } },
      contacts: { none: { createdAt: { gte: cutoff } } },
      submissions: { none: { updatedAt: { gte: cutoff } } },
      consentEvents: { none: { createdAt: { gte: cutoff } } },
    });
    // Oldest first, paged on the server, and the count uses the same where.
    expect(args.orderBy).toEqual([{ updatedAt: 'asc' }, { id: 'asc' }]);
    expect(args.skip).toBe(0);
    expect(args.take).toBe(25);
    expect(count).toHaveBeenCalledWith({ where: args.where });
  });

  it('moves the cutoff with the setting (the minimum, 90 days)', async () => {
    const { findMany, service } = setup(90, [], 0);
    await expect(
      service.reviewList(OWNER, { page: 1, pageSize: 25 }),
    ).resolves.toMatchObject({ items: [], total: 0, days: 90 });
    expect(findMany.mock.calls[0]?.[0].where.updatedAt).toEqual({
      lt: new Date(NOW.getTime() - 90 * DAY),
    });
  });

  it('pages past the first page with skip', async () => {
    const { findMany, service } = setup(730, [], 1);
    await expect(
      service.reviewList(OWNER, { page: 2, pageSize: 25 }),
    ).resolves.toMatchObject({ items: [], total: 1, page: 2 });
    expect(findMany.mock.calls[0]?.[0].skip).toBe(25);
  });
});

const REQUEST = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const AT = new Date('2026-11-20T04:30:00.000Z');

function requestRow(
  over: Record<string, unknown> = {},
  erasedAt: Date | null = null,
) {
  return {
    id: REQUEST,
    kind: 'ACCESS',
    status: 'OPEN',
    note: null,
    dueAt: new Date(AT.getTime() + 30 * DAY),
    createdAt: AT,
    resolvedAt: null,
    resolutionNote: null,
    requestedBy: { id: ME, name: 'Deepa' },
    resolvedBy: null,
    candidate: { id: CANDIDATE, code: 7, name: 'Deepa', erasedAt },
    ...over,
  };
}

function build() {
  const prisma = {
    candidate: {
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    candidatePrivacyRequest: {
      findMany: vi.fn().mockReturnValue('findMany'),
      count: vi.fn().mockReturnValue('count'),
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    jobApplication: { findMany: vi.fn().mockResolvedValue([]) },
    customField: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(),
  };
  const files = { remove: vi.fn().mockResolvedValue(undefined) };
  const service = new PrivacyRequestsService(
    prisma as unknown as PrismaService,
    { get: vi.fn() } as unknown as AppSettingsService,
    files as unknown as FileStorageService,
  );
  return { prisma, files, service };
}

describe('PrivacyRequestsService lists', () => {
  beforeEach(() => {
    vi.mocked(assertCandidateVisible).mockReset();
    vi.mocked(assertCandidateVisible).mockResolvedValue(undefined);
  });

  it('lists a candidate’s requests only after the visibility check, newest first', async () => {
    const { prisma, service } = build();
    prisma.$transaction.mockResolvedValue([[requestRow()], 1]);
    const out = await service.listForCandidate(OWNER, CANDIDATE, {
      page: 2,
      pageSize: 10,
    });
    expect(assertCandidateVisible).toHaveBeenCalledWith(
      prisma,
      OWNER,
      CANDIDATE,
      false,
    );
    const args = prisma.candidatePrivacyRequest.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({ candidateId: CANDIDATE });
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(args).toMatchObject({ skip: 10, take: 10 });
    expect(prisma.candidatePrivacyRequest.count).toHaveBeenCalledWith({
      where: args.where,
    });
    expect(out).toMatchObject({ total: 1, page: 2, pageSize: 10 });
  });

  it('reads nothing for a candidate out of scope (404)', async () => {
    vi.mocked(assertCandidateVisible).mockRejectedValue(
      new NotFoundException('This candidate was not found.'),
    );
    const { prisma, service } = build();
    await expect(
      service.listForCandidate(OWNER, CANDIDATE, { page: 1, pageSize: 25 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidatePrivacyRequest.findMany).not.toHaveBeenCalled();
  });

  it('lists the agency queue with open requests first', async () => {
    const { prisma, service } = build();
    prisma.$transaction.mockResolvedValue([[], 0]);
    await service.listAll(OWNER, { page: 1, pageSize: 25 });
    const args = prisma.candidatePrivacyRequest.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({ candidate: { agencyId: AGENCY } });
    expect(args.where).not.toHaveProperty('status');
    expect(args.orderBy).toEqual([
      { status: 'asc' },
      { dueAt: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('filters the queue by status when given', async () => {
    const { prisma, service } = build();
    prisma.$transaction.mockResolvedValue([[], 0]);
    await service.listAll(OWNER, { page: 1, pageSize: 25, status: 'REJECTED' });
    expect(
      prisma.candidatePrivacyRequest.findMany.mock.calls[0]?.[0].where,
    ).toEqual({ candidate: { agencyId: AGENCY }, status: 'REJECTED' });
  });

  it('returns no items past the end with the total and page echoed', async () => {
    const { prisma, service } = build();
    prisma.$transaction.mockResolvedValue([[], 4]);
    await expect(
      service.listAll(OWNER, { page: 9, pageSize: 5 }),
    ).resolves.toEqual({ items: [], total: 4, page: 9, pageSize: 5 });
    expect(
      prisma.candidatePrivacyRequest.findMany.mock.calls[0]?.[0],
    ).toMatchObject({ skip: 40, take: 5 });
  });

  describe('overdue and the candidate code', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    async function items(rows: object[]) {
      const { prisma, service } = build();
      prisma.$transaction.mockResolvedValue([rows, rows.length]);
      return (await service.listAll(OWNER, { page: 1, pageSize: 25 })).items;
    }

    it('flags an open request past its due time, strictly', async () => {
      const [past, exact, future] = await items([
        requestRow({ dueAt: new Date(NOW.getTime() - 1) }),
        requestRow({ dueAt: new Date(NOW.getTime()) }),
        requestRow({ dueAt: new Date(NOW.getTime() + 1) }),
      ]);
      expect(past?.overdue).toBe(true);
      expect(exact?.overdue).toBe(false);
      expect(future?.overdue).toBe(false);
    });

    it.each(['COMPLETED', 'REJECTED'])(
      'never flags a %s request overdue',
      async (status) => {
        const [item] = await items([
          requestRow({ status, dueAt: new Date(NOW.getTime() - DAY) }),
        ]);
        expect(item?.overdue).toBe(false);
      },
    );

    it('pads the candidate code to four digits without truncating, and shows erased', async () => {
      const [small, big, erased] = await items([
        requestRow(),
        requestRow({
          candidate: {
            id: CANDIDATE,
            code: 12345,
            name: 'Deepa',
            erasedAt: null,
          },
        }),
        requestRow({}, NOW),
      ]);
      expect(small?.candidate).toMatchObject({
        code: 'CAND-0007',
        erased: false,
      });
      expect(big?.candidate.code).toBe('CAND-12345');
      expect(erased?.candidate.erased).toBe(true);
      expect(small?.dueAt).toBe(
        new Date(AT.getTime() + 30 * DAY).toISOString(),
      );
    });
  });
});

describe('PrivacyRequestsService.create', () => {
  beforeEach(() => {
    vi.mocked(assertCandidateVisible).mockReset();
    vi.mocked(assertCandidateVisible).mockResolvedValue(undefined);
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes the request with the caller and a due date a policy period away', async () => {
    const { prisma, service } = build();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({ erasedAt: null });
    prisma.candidatePrivacyRequest.create.mockResolvedValue(requestRow());
    await service.create(OWNER, CANDIDATE, {
      kind: 'ERASURE',
      note: 'Asked by email',
    });
    expect(assertCandidateVisible).toHaveBeenCalledWith(
      prisma,
      OWNER,
      CANDIDATE,
      true,
    );
    expect(prisma.candidatePrivacyRequest.create).toHaveBeenCalledWith({
      data: {
        candidateId: CANDIDATE,
        kind: 'ERASURE',
        note: 'Asked by email',
        requestedById: ME,
        dueAt: new Date(NOW.getTime() + PRIVACY_REQUEST_DUE_DAYS * DAY),
      },
      select: expect.any(Object),
    });
  });

  it('writes a null note when none is given', async () => {
    const { prisma, service } = build();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({ erasedAt: null });
    prisma.candidatePrivacyRequest.create.mockResolvedValue(requestRow());
    await service.create(OWNER, CANDIDATE, { kind: 'ACCESS' });
    expect(
      prisma.candidatePrivacyRequest.create.mock.calls[0]?.[0].data.note,
    ).toBeNull();
  });

  it('is a 404 for a candidate out of scope, writing nothing', async () => {
    vi.mocked(assertCandidateVisible).mockRejectedValue(
      new NotFoundException('This candidate was not found.'),
    );
    const { prisma, service } = build();
    await expect(
      service.create(OWNER, CANDIDATE, { kind: 'ACCESS' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidatePrivacyRequest.create).not.toHaveBeenCalled();
  });

  it('refuses an erased candidate (409)', async () => {
    const { prisma, service } = build();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({ erasedAt: NOW });
    const error = await service
      .create(OWNER, CANDIDATE, { kind: 'ACCESS' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(REQUEST_ERASED);
    expect(prisma.candidatePrivacyRequest.create).not.toHaveBeenCalled();
  });

  it('maps a duplicate open request to 409 and rethrows other errors', async () => {
    const { prisma, service } = build();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({ erasedAt: null });
    prisma.candidatePrivacyRequest.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    const error = await service
      .create(OWNER, CANDIDATE, { kind: 'ACCESS' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(REQUEST_ALREADY_OPEN);

    const boom = new Error('lost');
    prisma.candidatePrivacyRequest.create.mockRejectedValueOnce(boom);
    await expect(
      service.create(OWNER, CANDIDATE, { kind: 'ACCESS' }),
    ).rejects.toBe(boom);
  });
});

describe('PrivacyRequestsService.exportData', () => {
  const candidate = (over: Record<string, unknown> = {}) => ({
    code: 1,
    name: 'Deepa',
    phone: '9876543210',
    email: 'deepa@example.test',
    currentCompany: null,
    experienceMonths: 12,
    currentCtcPaise: 0,
    expectedCtcPaise: 100,
    noticePeriodDays: null,
    currentLocation: null,
    education: null,
    skills: null,
    dateOfBirth: new Date('1995-03-04T00:00:00.000Z'),
    gender: null,
    sector: null,
    cvSharedWith: null,
    notes: null,
    customFields: {},
    agencyId: AGENCY,
    resumeFileName: null,
    createdAt: AT,
    erasedAt: null,
    consentEvents: [],
    noteLog: [],
    contacts: [],
    ...over,
  });

  function exportSetup(c = candidate(), kind = 'ACCESS') {
    const s = build();
    s.prisma.candidatePrivacyRequest.findFirst.mockResolvedValue({
      kind,
      candidateId: CANDIDATE,
    });
    s.prisma.candidate.findUniqueOrThrow.mockResolvedValue(c);
    vi.mocked(hiddenFieldIds).mockReset();
    vi.mocked(hiddenFieldIds).mockResolvedValue(new Set());
    return s;
  }

  it('is a 404 for a request outside the agency, reading no candidate', async () => {
    const { prisma, service } = build();
    prisma.candidatePrivacyRequest.findFirst.mockResolvedValue(null);
    const error = await service
      .exportData(OWNER, REQUEST)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(NO_REQUEST);
    expect(prisma.candidatePrivacyRequest.findFirst).toHaveBeenCalledWith({
      where: { id: REQUEST, candidate: { agencyId: AGENCY } },
      select: { kind: true, candidateId: true },
    });
    expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('refuses a request that is not for a copy of the data (400)', async () => {
    const { prisma, service } = exportSetup(candidate(), 'ERASURE');
    const error = await service
      .exportData(OWNER, REQUEST)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(EXPORT_NOT_ACCESS);
    expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('refuses an erased candidate (409), reading no job forms', async () => {
    const { prisma, service } = exportSetup(candidate({ erasedAt: NOW }));
    const error = await service
      .exportData(OWNER, REQUEST)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(REQUEST_ERASED);
    expect(prisma.jobApplication.findMany).not.toHaveBeenCalled();
  });

  it('exports a profile without internal columns, with ISO and day dates', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const { service } = exportSetup();
      const out = await service.exportData(OWNER, REQUEST);
      expect(out.exportedAt).toBe(NOW.toISOString());
      expect(out.profile).toMatchObject({
        code: 'CAND-0001',
        name: 'Deepa',
        dateOfBirth: '1995-03-04',
        createdAt: AT.toISOString(),
        currentCtcPaise: 0,
      });
      for (const key of [
        'agencyId',
        'customFields',
        'consentEvents',
        'noteLog',
        'contacts',
        'erasedAt',
      ]) {
        expect(out.profile).not.toHaveProperty(key);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('exports a null date of birth as null', async () => {
    const { service } = exportSetup(candidate({ dateOfBirth: null }));
    expect(
      (await service.exportData(OWNER, REQUEST)).profile.dateOfBirth,
    ).toBeNull();
  });

  it('caps and orders every child list and reads only live notes', async () => {
    const { prisma, service } = exportSetup();
    await service.exportData(OWNER, REQUEST);
    const select = prisma.candidate.findUniqueOrThrow.mock.calls[0]?.[0];
    expect(select.where).toEqual({ id: CANDIDATE });
    expect(select.select.consentEvents).toMatchObject({
      orderBy: { createdAt: 'asc' },
      take: EXPORT_ROW_CAP,
    });
    expect(select.select.noteLog).toMatchObject({
      where: { archivedAt: null },
      orderBy: { createdAt: 'asc' },
      take: EXPORT_ROW_CAP,
    });
    expect(select.select.contacts).toMatchObject({
      orderBy: { createdAt: 'asc' },
      take: EXPORT_ROW_CAP,
    });
    expect(prisma.jobApplication.findMany.mock.calls[0]?.[0]).toMatchObject({
      take: EXPORT_ROW_CAP,
    });
  });

  it('maps consent, notes and contacts with ISO dates', async () => {
    const { service } = exportSetup(
      candidate({
        consentEvents: [
          {
            purpose: 'PROCESSING',
            status: 'GRANTED',
            source: 'STAFF',
            createdAt: AT,
          },
        ],
        noteLog: [{ body: 'Called', createdAt: AT }],
        contacts: [
          { channel: 'CALL', outcome: 'REACHED', note: null, createdAt: AT },
        ],
      }),
    );
    const out = await service.exportData(OWNER, REQUEST);
    expect(out.consent).toEqual([
      {
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'STAFF',
        createdAt: AT.toISOString(),
      },
    ]);
    expect(out.notes).toEqual([
      { body: 'Called', createdAt: AT.toISOString() },
    ]);
    expect(out.contacts).toEqual([
      {
        channel: 'CALL',
        outcome: 'REACHED',
        note: null,
        createdAt: AT.toISOString(),
      },
    ]);
  });

  it('drops hidden custom fields, keeps archived ones and writes values as text', async () => {
    const { prisma, service } = exportSetup(
      candidate({
        customFields: {
          fieldA: 'x',
          fieldB: true,
          fieldC: ['a', 'b'],
          fieldD: 7,
        },
      }),
    );
    vi.mocked(hiddenFieldIds).mockResolvedValue(new Set(['fieldA']));
    prisma.customField.findMany.mockResolvedValue([
      { id: 'fieldB', label: 'Relocate' },
      { id: 'fieldC', label: 'Tags' },
      { id: 'fieldD', label: 'Level' },
    ]);
    const out = await service.exportData(OWNER, REQUEST);
    expect(hiddenFieldIds).toHaveBeenCalledWith(
      prisma,
      AGENCY,
      'BOSS',
      'CANDIDATE',
    );
    const where = prisma.customField.findMany.mock.calls[0]?.[0].where;
    expect(where).toEqual({
      id: { in: ['fieldB', 'fieldC', 'fieldD'] },
      agencyId: AGENCY,
      entity: 'CANDIDATE',
    });
    expect(where).not.toHaveProperty('archivedAt');
    expect(out.customFields).toEqual([
      { label: 'Relocate', value: 'Yes' },
      { label: 'Tags', value: 'a, b' },
      { label: 'Level', value: '7' },
    ]);
  });

  it('exports no custom fields when none has a value', async () => {
    const { prisma, service } = exportSetup();
    const out = await service.exportData(OWNER, REQUEST);
    expect(out.customFields).toEqual([]);
    expect(prisma.customField.findMany.mock.calls[0]?.[0].where.id).toEqual({
      in: [],
    });
  });

  it('exports the person’s job forms with a reference and the job title', async () => {
    const { prisma, service } = exportSetup();
    prisma.jobApplication.findMany.mockResolvedValue([
      {
        code: 12,
        name: 'Deepa',
        phone: '9876543210',
        email: null,
        skills: null,
        note: null,
        experienceYears: 2,
        source: 'WEB',
        resumeFileName: null,
        createdAt: AT,
        requirement: { title: 'Accountant' },
      },
    ]);
    const out = await service.exportData(OWNER, REQUEST);
    expect(prisma.jobApplication.findMany.mock.calls[0]?.[0].where).toEqual({
      requirement: { client: { agencyId: AGENCY } },
      OR: [
        { candidateId: CANDIDATE },
        {
          candidateId: null,
          OR: [
            { phone: '9876543210' },
            { email: { equals: 'deepa@example.test', mode: 'insensitive' } },
          ],
        },
      ],
    });
    expect(out.jobApplications).toEqual([
      {
        name: 'Deepa',
        phone: '9876543210',
        email: null,
        skills: null,
        note: null,
        experienceYears: 2,
        source: 'WEB',
        resumeFileName: null,
        customFields: [],
        createdAt: AT.toISOString(),
        reference: 'APP-0012',
        job: 'Accountant',
      },
    ]);
  });

  it('exports the answers of each form by label, archived fields included and hidden ones not (T-2511)', async () => {
    const { prisma, service } = exportSetup();
    prisma.jobApplication.findMany.mockResolvedValue([
      {
        code: 12,
        createdAt: AT,
        requirement: { title: 'Accountant' },
        customFields: { 'f-product': 'Home loans', 'f-car': true },
      },
      {
        code: 13,
        createdAt: AT,
        requirement: { title: 'Cook' },
        customFields: null,
      },
    ]);
    prisma.customField.findMany.mockResolvedValue([
      { id: 'f-product', label: 'Product' },
      { id: 'f-car', label: 'Has a car' },
    ]);
    const out = await service.exportData(OWNER, REQUEST);
    const where = prisma.customField.findMany.mock.calls.at(-1)?.[0].where;
    expect(where).toMatchObject({ agencyId: AGENCY, entity: 'CANDIDATE' });
    expect(where).not.toHaveProperty('archivedAt');
    expect(where.id.in).toEqual(expect.arrayContaining(['f-product', 'f-car']));
    expect(out.jobApplications.map((a) => a.customFields)).toEqual([
      [
        { label: 'Product', value: 'Home loans' },
        { label: 'Has a car', value: 'Yes' },
      ],
      [],
    ]);
  });
});

describe('PrivacyRequestsService resolving', () => {
  const KEY = '11111111-1111-4111-8111-111111111111.pdf';
  const FORM_KEY = '22222222-2222-4222-8222-222222222222.pdf';

  function resolveSetup(
    opts: {
      kind?: string;
      found?: boolean;
      count?: number;
    } = {},
  ) {
    const { kind = 'ERASURE', found = true, count = 1 } = opts;
    const s = build();
    const tx = {
      candidatePrivacyRequest: {
        findFirst: vi
          .fn()
          .mockResolvedValue(found ? { kind, candidateId: CANDIDATE } : null),
        updateMany: vi.fn().mockResolvedValue({ count }),
      },
    };
    s.prisma.$transaction.mockImplementation(
      async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    );
    s.prisma.candidatePrivacyRequest.findFirstOrThrow.mockResolvedValue(
      requestRow({ status: 'COMPLETED' }),
    );
    vi.mocked(eraseCandidate).mockReset();
    vi.mocked(eraseMatchingApplications).mockReset();
    vi.mocked(eraseCandidate).mockResolvedValue(KEY);
    vi.mocked(eraseMatchingApplications).mockResolvedValue([FORM_KEY]);
    return { ...s, tx };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('completes an erasure: forms, then the candidate, then the files after commit', async () => {
    const { service, tx, files, prisma } = resolveSetup();
    const out = await service.complete(OWNER, REQUEST, { note: 'Done' });
    expect(tx.candidatePrivacyRequest.findFirst).toHaveBeenCalledWith({
      where: { id: REQUEST, candidate: { agencyId: AGENCY } },
      select: { kind: true, candidateId: true },
    });
    expect(tx.candidatePrivacyRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST, status: 'OPEN' },
      data: {
        status: 'COMPLETED',
        resolvedById: ME,
        resolvedAt: NOW,
        resolutionNote: 'Done',
      },
    });
    expect(eraseMatchingApplications).toHaveBeenCalledWith(tx, CANDIDATE);
    expect(eraseCandidate).toHaveBeenCalledWith(tx, CANDIDATE, ME);
    expect(
      vi.mocked(eraseMatchingApplications).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(eraseCandidate).mock.invocationCallOrder[0] ?? 0);
    expect(files.remove.mock.calls).toEqual([[KEY], [FORM_KEY]]);
    expect(
      prisma.candidatePrivacyRequest.findFirstOrThrow,
    ).toHaveBeenCalledWith({
      where: { id: REQUEST, candidate: { agencyId: AGENCY } },
      select: expect.any(Object),
    });
    expect(out.status).toBe('COMPLETED');
  });

  it('removes only the form files when the candidate had no resume', async () => {
    const { service, files } = resolveSetup();
    vi.mocked(eraseCandidate).mockResolvedValue(null);
    await service.complete(OWNER, REQUEST, {});
    expect(files.remove.mock.calls).toEqual([[FORM_KEY]]);
  });

  it('removes nothing when there are no resume files at all', async () => {
    const { service, files } = resolveSetup();
    vi.mocked(eraseCandidate).mockResolvedValue(null);
    vi.mocked(eraseMatchingApplications).mockResolvedValue([]);
    await service.complete(OWNER, REQUEST, {});
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('writes a null resolution note when none is given', async () => {
    const { service, tx } = resolveSetup();
    await service.complete(OWNER, REQUEST, {});
    expect(
      tx.candidatePrivacyRequest.updateMany.mock.calls[0]?.[0].data
        .resolutionNote,
    ).toBeNull();
  });

  it('keeps going and returns the request when a file cannot be removed', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service, files } = resolveSetup();
    files.remove.mockRejectedValue(
      Object.assign(new Error('EACCES /var/data/secret.pdf'), {
        name: 'FsError',
      }),
    );
    await expect(service.complete(OWNER, REQUEST, {})).resolves.toMatchObject({
      id: REQUEST,
    });
    expect(files.remove).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(2);
    for (const call of log.mock.calls) {
      expect(String(call[0])).toContain('FsError');
      expect(String(call[0])).not.toContain('/var/data');
    }
  });

  it('deletes nothing for a completed access request', async () => {
    const { service, files } = resolveSetup({ kind: 'ACCESS' });
    await service.complete(OWNER, REQUEST, {});
    expect(eraseCandidate).not.toHaveBeenCalled();
    expect(eraseMatchingApplications).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('is a 409 for a request that is already resolved, erasing nothing', async () => {
    const { service, files } = resolveSetup({ count: 0 });
    const error = await service
      .complete(OWNER, REQUEST, {})
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(REQUEST_NOT_OPEN);
    expect(eraseCandidate).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('is a 404 outside the agency, before the update', async () => {
    const { service, tx, files } = resolveSetup({ found: false });
    const error = await service
      .complete(OWNER, REQUEST, {})
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(NO_REQUEST);
    expect(tx.candidatePrivacyRequest.updateMany).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it.each([undefined, ''])(
    'needs a reason to decline (note %j) and opens no transaction',
    async (note) => {
      const { service, prisma } = resolveSetup();
      const error = await service
        .reject(OWNER, REQUEST, { note })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(REJECT_NEEDS_REASON);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('records a rejection and never erases, even for an erasure request', async () => {
    const { service, tx, files } = resolveSetup({ kind: 'ERASURE' });
    await service.reject(OWNER, REQUEST, { note: 'Legal hold' });
    expect(tx.candidatePrivacyRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST, status: 'OPEN' },
      data: {
        status: 'REJECTED',
        resolvedById: ME,
        resolvedAt: NOW,
        resolutionNote: 'Legal hold',
      },
    });
    expect(eraseCandidate).not.toHaveBeenCalled();
    expect(eraseMatchingApplications).not.toHaveBeenCalled();
    expect(files.remove).not.toHaveBeenCalled();
  });

  it('a rejection of an already resolved request is a 409', async () => {
    const { service } = resolveSetup({ count: 0 });
    await expect(
      service.reject(OWNER, REQUEST, { note: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('PrivacyRequestsService.reviewList window', () => {
  it('shows each candidate’s code padded and the owner, oldest change first', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const { service } = setup(
        730,
        [
          {
            id: CANDIDATE,
            code: 12345,
            name: 'Deepa',
            updatedAt: new Date(NOW.getTime() - 800 * DAY),
            owner: { id: ME, name: 'Deepa' },
          },
        ],
        1,
      );
      const out = await service.reviewList(OWNER, { page: 1, pageSize: 25 });
      expect(out.items[0]?.code).toBe('CAND-12345');
    } finally {
      vi.useRealTimers();
    }
  });
});
