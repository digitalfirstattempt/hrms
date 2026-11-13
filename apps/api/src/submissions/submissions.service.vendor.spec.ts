import { BadRequestException, ConflictException } from '@nestjs/common';
import { vi } from 'vitest';
import type { PrescreeningService } from '../prescreening/prescreening.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ALREADY_SUBMITTED, SubmissionsService } from './submissions.service.js';

vi.mock('../vendors/vendor-caps.js', async (importActual) => ({
  ...(await importActual<typeof import('../vendors/vendor-caps.js')>()),
  assertWithinVendorCaps: vi.fn().mockResolvedValue(undefined),
  assertWithinSeatCap: vi.fn().mockResolvedValue(undefined),
}));
import { assertWithinSeatCap, assertWithinVendorCaps } from '../vendors/vendor-caps.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const };
const dto = { candidateId: 'c1', requirementId: 'r1' } as never;

const submissionRow = {
  id: 's1',
  stage: 'INTERESTED',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  candidate: { id: 'c1', code: 1, name: 'Deepa', currentCompany: null },
  requirement: { id: 'r1', code: 2, title: 'Java Dev', client: { id: 'cl1', name: 'Acme' } },
  owner: { id: 'rec1', name: 'Deepa' },
  stageChanges: [],
  stageRequests: [],
};

function makeDb(candidate: object | null = { id: 'c1', vendorId: null, submittedByVendorUserId: null, customFields: {} }) {
  return {
    candidate: { findFirst: vi.fn().mockResolvedValue(candidate) },
    requirement: {
      findFirst: vi.fn().mockResolvedValue({ id: 'r1', status: 'OPEN', approvalStatus: 'APPROVED', client: { archivedAt: null } }),
    },
    candidateField: { findMany: vi.fn().mockResolvedValue([]) },
    submission: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(submissionRow),
    },
  };
}

function build(candidate?: object | null) {
  const db = makeDb(candidate);
  const inner = makeDb(candidate);
  const prisma = {
    ...db,
    $transaction: vi.fn((fn: (t: typeof inner) => unknown) => fn(inner)),
  };
  const prescreening = { assertNoRequiredQuestions: vi.fn().mockResolvedValue(undefined) };
  const svc = new SubmissionsService(prisma as unknown as PrismaService, prescreening as unknown as PrescreeningService);
  return { svc, prisma, inner, prescreening };
}

const vendorCandidate = { id: 'c1', vendorId: 'v1', submittedByVendorUserId: 'seat1', customFields: {} };

beforeEach(() => vi.clearAllMocks());

describe('SubmissionsService.create for a vendor candidate', () => {
  it('re-runs inside one transaction so the vendor row lock lasts until the insert commits', async () => {
    const { svc, prisma, inner } = build(vendorCandidate);
    await svc.create(caller, dto);
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(inner.submission.create).toHaveBeenCalledOnce();
    expect(prisma.submission.create).not.toHaveBeenCalled();
    expect(assertWithinVendorCaps).toHaveBeenCalledWith(inner, 'v1', 'r1');
    expect(assertWithinSeatCap).toHaveBeenCalledWith(inner, 'v1', 'seat1');
  });

  it('checks the vendor caps and the seat cap in the caller transaction when one is given, with no second one', async () => {
    const { svc, prisma } = build(vendorCandidate);
    const tx = makeDb(vendorCandidate);
    await svc.create(caller, dto, tx as never);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(assertWithinVendorCaps).toHaveBeenCalledWith(tx, 'v1', 'r1');
  });

  it('does no cap check for a candidate no vendor sent', async () => {
    const { svc } = build();
    await svc.create(caller, dto);
    expect(assertWithinVendorCaps).not.toHaveBeenCalled();
    expect(assertWithinSeatCap).not.toHaveBeenCalled();
  });

  it('stops on a vendor cap with its refusal and writes nothing', async () => {
    const { svc, inner } = build(vendorCandidate);
    vi.mocked(assertWithinVendorCaps).mockRejectedValueOnce(new ConflictException('Cap reached.'));
    await expect(svc.create(caller, dto)).rejects.toThrow('Cap reached.');
    expect(inner.submission.create).not.toHaveBeenCalled();
  });
});

describe('SubmissionsService.create requirement and custom field rules', () => {
  it('skips the requirement scope and the required-field check for a job the vendor portal already proved', async () => {
    const { svc, prisma } = build();
    await svc.create(caller, dto, prisma as never, null, false, true);
    const where = prisma.requirement.findFirst.mock.calls[0]![0] as { where: { AND: unknown[] } };
    expect(where.where.AND[1]).toEqual({});
    expect(prisma.candidateField.findMany).not.toHaveBeenCalled();
  });

  it('reads the fields the Owner marked required for a staff submission and refuses a candidate missing one', async () => {
    const { svc, prisma } = build({ id: 'c1', vendorId: null, submittedByVendorUserId: null, customFields: {} });
    prisma.candidateField.findMany.mockResolvedValue([{ id: 'f1', label: 'Notice period' }]);
    await expect(svc.create(caller, dto)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.candidateField.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { agencyId: AGENCY, archivedAt: null, requiredAtSubmission: true } }),
    );
    expect(prisma.submission.create).not.toHaveBeenCalled();
  });

  it('asks the pre-screening service only when the path was not screened', async () => {
    const { svc, prescreening } = build();
    await svc.create(caller, dto);
    expect(prescreening.assertNoRequiredQuestions).toHaveBeenCalledWith(expect.anything(), 'r1');
    prescreening.assertNoRequiredQuestions.mockClear();
    await svc.create(caller, dto, undefined, null, true);
    expect(prescreening.assertNoRequiredQuestions).not.toHaveBeenCalled();
  });

  it('refuses a pair that already exists before writing, naming the same sentence as the race', async () => {
    const { svc, prisma } = build();
    prisma.submission.findFirst.mockResolvedValue({ id: 'old' });
    await expect(svc.create(caller, dto)).rejects.toThrow(ALREADY_SUBMITTED);
    expect(prisma.submission.create).not.toHaveBeenCalled();
  });
});
