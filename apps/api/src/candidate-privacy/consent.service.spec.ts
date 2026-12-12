import { ConflictException, NotFoundException } from '@nestjs/common';
import { CONSENT_PURPOSES } from '@fa/shared';
import { NO_CANDIDATE } from '../candidates/candidate-visible.js';
import { assertCandidateVisible } from '../candidates/candidate-visible.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  CONSENT_ERASED,
  CONSENT_UNCHANGED,
  ConsentService,
} from './consent.service.js';

vi.mock('../candidates/candidate-visible.js', () => ({
  assertCandidateVisible: vi.fn(),
  NO_CANDIDATE: 'This candidate was not found.',
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CANDIDATE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const CALLER = {
  agencyId: AGENCY,
  id: ME,
  role: 'RECRUITER' as const,
  reportsToId: null,
};
const AT = new Date('2026-11-20T04:30:00.000Z');
const VENDOR_AT = new Date('2026-10-01T09:00:00.000Z');

const event = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  purpose: 'PROCESSING',
  status: 'GRANTED',
  source: 'VERBAL',
  note: 'On a call',
  createdAt: AT,
  recordedBy: { id: ME, name: 'Deepa' },
  ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn(),
    candidateConsentEvent: { findFirst: vi.fn(), create: vi.fn() },
  };
  const prisma = {
    candidate: { findUniqueOrThrow: vi.fn() },
    candidateConsentEvent: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockReturnValue('findMany'),
      count: vi.fn().mockReturnValue('count'),
    },
    $transaction: vi.fn(),
  };
  const service = new ConsentService(prisma as unknown as PrismaService);
  return { service, prisma, tx };
}

beforeEach(() => {
  vi.mocked(assertCandidateVisible).mockReset();
  vi.mocked(assertCandidateVisible).mockResolvedValue(undefined);
});

describe('ConsentService.summary', () => {
  it('is a 404 out of scope and reads no candidate or event', async () => {
    vi.mocked(assertCandidateVisible).mockRejectedValue(
      new NotFoundException('This candidate was not found.'),
    );
    const { service, prisma } = setup();
    await expect(service.summary(CALLER, CANDIDATE)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(prisma.candidateConsentEvent.findFirst).not.toHaveBeenCalled();
  });

  it('shows the newest event per purpose, in the purpose order', async () => {
    const { service, prisma } = setup();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({
      vendorConsentAt: null,
      erasedAt: null,
    });
    prisma.candidateConsentEvent.findFirst.mockImplementation(
      async (args: { where: { purpose: string } }) =>
        event({
          purpose: args.where.purpose,
          status: args.where.purpose === 'PROCESSING' ? 'GRANTED' : 'WITHDRAWN',
        }),
    );
    const out = await service.summary(CALLER, CANDIDATE);
    expect(assertCandidateVisible).toHaveBeenCalledWith(
      prisma,
      CALLER,
      CANDIDATE,
      false,
    );
    expect(prisma.candidate.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: CANDIDATE },
      select: { vendorConsentAt: true, erasedAt: true },
    });
    expect(out.purposes.map((p) => p.purpose)).toEqual([...CONSENT_PURPOSES]);
    for (const [i, purpose] of CONSENT_PURPOSES.entries()) {
      expect(
        prisma.candidateConsentEvent.findFirst.mock.calls[i]?.[0],
      ).toMatchObject({
        where: { candidateId: CANDIDATE, purpose },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    }
    expect(out.purposes[0]).toEqual({
      purpose: 'PROCESSING',
      status: 'GRANTED',
      source: 'VERBAL',
      since: AT.toISOString(),
      note: 'On a call',
      recordedBy: { id: ME, name: 'Deepa' },
    });
    expect(out.purposes[1]?.status).toBe('WITHDRAWN');
    expect(out.vendorConsentAt).toBeNull();
    expect(out.erased).toBe(false);
  });

  it('counts the vendor’s consent as granted processing when staff recorded nothing', async () => {
    const { service, prisma } = setup();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({
      vendorConsentAt: VENDOR_AT,
      erasedAt: null,
    });
    const out = await service.summary(CALLER, CANDIDATE);
    expect(out.purposes[0]).toEqual({
      purpose: 'PROCESSING',
      status: 'GRANTED',
      source: 'VENDOR',
      since: VENDOR_AT.toISOString(),
      note: null,
      recordedBy: null,
    });
    // The vendor's consent covers processing only.
    expect(out.purposes[1]).toEqual({
      purpose: 'CLIENT_SHARING',
      status: null,
      source: null,
      since: null,
      note: null,
      recordedBy: null,
    });
    expect(out.vendorConsentAt).toBe(VENDOR_AT.toISOString());
  });

  it('shows an empty row for every purpose when nothing is recorded', async () => {
    const { service, prisma } = setup();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({
      vendorConsentAt: null,
      erasedAt: null,
    });
    const out = await service.summary(CALLER, CANDIDATE);
    for (const p of out.purposes) {
      expect(p).toMatchObject({
        status: null,
        source: null,
        since: null,
        note: null,
        recordedBy: null,
      });
    }
  });

  it('lets a staff event beat the vendor fallback', async () => {
    const { service, prisma } = setup();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({
      vendorConsentAt: VENDOR_AT,
      erasedAt: null,
    });
    prisma.candidateConsentEvent.findFirst.mockImplementation(
      async (args: { where: { purpose: string } }) =>
        args.where.purpose === 'PROCESSING'
          ? event({ status: 'WITHDRAWN' })
          : null,
    );
    const out = await service.summary(CALLER, CANDIDATE);
    expect(out.purposes[0]).toMatchObject({
      status: 'WITHDRAWN',
      source: 'VERBAL',
    });
  });

  it('marks an erased candidate', async () => {
    const { service, prisma } = setup();
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({
      vendorConsentAt: null,
      erasedAt: AT,
    });
    expect((await service.summary(CALLER, CANDIDATE)).erased).toBe(true);
  });
});

describe('ConsentService.events', () => {
  it('is a 404 out of scope, before any read', async () => {
    vi.mocked(assertCandidateVisible).mockRejectedValue(
      new NotFoundException('This candidate was not found.'),
    );
    const { service, prisma } = setup();
    await expect(
      service.events(CALLER, CANDIDATE, { page: 1, pageSize: 25 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidateConsentEvent.findMany).not.toHaveBeenCalled();
  });

  it('lists the candidate’s events newest first with ISO dates', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([
      [event(), event({ id: 'e2', recordedBy: null })],
      2,
    ]);
    const out = await service.events(CALLER, CANDIDATE, {
      page: 3,
      pageSize: 2,
    });
    const args = prisma.candidateConsentEvent.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({ candidateId: CANDIDATE });
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(args).toMatchObject({ skip: 4, take: 2 });
    expect(prisma.candidateConsentEvent.count).toHaveBeenCalledWith({
      where: args.where,
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(['findMany', 'count']);
    expect(out.items[0]?.createdAt).toBe(AT.toISOString());
    expect(out.items[1]?.recordedBy).toBeNull();
    expect(out).toMatchObject({ total: 2, page: 3, pageSize: 2 });
  });

  it('returns no items past the end with the total', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockResolvedValue([[], 6]);
    await expect(
      service.events(CALLER, CANDIDATE, { page: 9, pageSize: 5 }),
    ).resolves.toEqual({ items: [], total: 6, page: 9, pageSize: 5 });
  });
});

describe('ConsentService.record', () => {
  const dto = (over: Record<string, unknown> = {}) =>
    ({
      purpose: 'PROCESSING',
      status: 'GRANTED',
      source: 'WRITTEN',
      note: 'Signed form',
      ...over,
    }) as never;

  function recordSetup(opts: {
    row?: { erasedAt: Date | null } | null;
    last?: { status: string } | null;
  }) {
    const s = setup();
    s.tx.$queryRaw.mockResolvedValue(
      opts.row === null ? [] : [opts.row ?? { erasedAt: null }],
    );
    s.tx.candidateConsentEvent.findFirst.mockResolvedValue(opts.last ?? null);
    s.tx.candidateConsentEvent.create.mockResolvedValue(event());
    s.prisma.$transaction.mockImplementation(
      async (fn: (t: unknown) => Promise<unknown>) => fn(s.tx),
    );
    return s;
  }

  it('is a 404 out of scope and opens no transaction', async () => {
    vi.mocked(assertCandidateVisible).mockRejectedValue(
      new NotFoundException('This candidate was not found.'),
    );
    const { service, prisma } = setup();
    await expect(
      service.record(CALLER, CANDIDATE, dto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is a 404 when the candidate row is gone', async () => {
    const { service, tx } = recordSetup({ row: null });
    await expect(
      service.record(CALLER, CANDIDATE, dto()),
    ).rejects.toMatchObject({ message: NO_CANDIDATE });
    expect(tx.candidateConsentEvent.create).not.toHaveBeenCalled();
  });

  it('refuses an erased candidate (409), checking nothing else', async () => {
    const { service, tx } = recordSetup({ row: { erasedAt: AT } });
    const error = await service
      .record(CALLER, CANDIDATE, dto())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(CONSENT_ERASED);
    expect(tx.candidateConsentEvent.findFirst).not.toHaveBeenCalled();
    expect(tx.candidateConsentEvent.create).not.toHaveBeenCalled();
  });

  it('refuses a repeated answer for the same purpose (409)', async () => {
    const { service, tx } = recordSetup({ last: { status: 'GRANTED' } });
    const error = await service
      .record(CALLER, CANDIDATE, dto())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(CONSENT_UNCHANGED);
    expect(tx.candidateConsentEvent.create).not.toHaveBeenCalled();
  });

  it('looks only at the latest answer of the same purpose', async () => {
    const { service, tx } = recordSetup({ last: null });
    await service.record(CALLER, CANDIDATE, dto({ purpose: 'CLIENT_SHARING' }));
    expect(tx.candidateConsentEvent.findFirst).toHaveBeenCalledWith({
      where: { candidateId: CANDIDATE, purpose: 'CLIENT_SHARING' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { status: true },
    });
  });

  it('records a first answer, with the caller as recorder', async () => {
    const { service, tx } = recordSetup({ last: null });
    const out = await service.record(CALLER, CANDIDATE, dto());
    expect(tx.candidateConsentEvent.create).toHaveBeenCalledWith({
      data: {
        candidateId: CANDIDATE,
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'WRITTEN',
        note: 'Signed form',
        recordedById: ME,
      },
      select: expect.objectContaining({
        id: true,
        recordedBy: expect.anything(),
      }),
    });
    expect(out.createdAt).toBe(AT.toISOString());
  });

  it('records a real change, with a null note when none is given', async () => {
    const { service, tx } = recordSetup({ last: { status: 'GRANTED' } });
    await service.record(
      CALLER,
      CANDIDATE,
      dto({ status: 'WITHDRAWN', note: undefined }),
    );
    expect(tx.candidateConsentEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'WITHDRAWN', note: null }),
      select: expect.any(Object),
    });
  });

  it('locks the candidate row before it reads the latest answer', async () => {
    const { service, tx, prisma } = recordSetup({ last: null });
    await service.record(CALLER, CANDIDATE, dto());
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.candidateConsentEvent.findFirst.mock.invocationCallOrder[0] ?? 0,
    );
  });
  it('does not count the vendor’s consent as an answer: a first staff GRANTED is still written', async () => {
    const { service, tx, prisma } = recordSetup({ last: null });
    await service.record(CALLER, CANDIDATE, dto({ status: 'GRANTED' }));
    // Only the staff log decides "unchanged"; the vendor's date is never read here.
    expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(tx.candidateConsentEvent.findFirst).toHaveBeenCalledWith({
      where: { candidateId: CANDIDATE, purpose: 'PROCESSING' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { status: true },
    });
    expect(tx.candidateConsentEvent.create).toHaveBeenCalledTimes(1);
  });

  it('holds a write to the write scope (forWrite true), not the read scope', async () => {
    const { service, prisma } = recordSetup({ last: null });
    await service.record(CALLER, CANDIDATE, dto());
    expect(assertCandidateVisible).toHaveBeenCalledWith(
      prisma,
      CALLER,
      CANDIDATE,
      true,
    );
  });
});
