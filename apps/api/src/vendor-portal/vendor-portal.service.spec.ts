import { ConflictException, NotFoundException } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorSubmissionsQuery } from './dto/list-vendor-submissions.query.js';
import type { SubmitCandidateDto } from './dto/submit-candidate.dto.js';
import {
  ALREADY_IN_DATABASE,
  SUBMISSIONS_UNAVAILABLE,
  VendorPortalService,
} from './vendor-portal.service.js';

const vendor: VendorSession = {
  id: 'vendor-1',
  code: 7,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@agency.example',
  ownerId: 'manager-1',
};

const row = {
  id: 'cand-1',
  name: 'Deepa',
  phone: '9876543210',
  email: null,
  currentLocation: 'Pune',
  experienceMonths: 30,
  currentCtcPaise: 24_000_000,
  expectedCtcPaise: null,
  noticePeriodDays: 15,
  resumeFileName: null,
  resumeMimeType: null,
  resumeSizeBytes: null,
  resumeUploadedAt: null,
  vendorRemark: 'Round 1 on Monday',
  submissions: [{ stage: 'SCREENING' as const }],
  createdAt: new Date('2026-10-10T12:30:00.000Z'),
};

const dto = {
  name: 'Deepa',
  phone: '9876543210',
  currentLocation: 'Pune',
  experienceMonths: 30,
  currentCtcPaise: 24_000_000,
  noticePeriodDays: 15,
  consent: true,
} as SubmitCandidateDto;

describe('VendorPortalService', () => {
  const candidate = {
    findMany: vi.fn(),
    count: vi.fn(),
    findFirst: vi.fn(),
  };
  const user = { findFirst: vi.fn() };
  const prisma = {
    candidate,
    user,
    $transaction: vi.fn((ops: unknown[]) => Promise.all(ops)),
  } as unknown as PrismaService;
  const create = vi.fn();
  const storeResume = vi.fn();
  const candidates = { create, storeResume } as unknown as CandidatesService;
  let service: VendorPortalService;

  beforeEach(() => {
    vi.clearAllMocks();
    user.findFirst.mockResolvedValue({ id: vendor.ownerId });
    service = new VendorPortalService(prisma, candidates);
  });

  const query = (extra: Partial<ListVendorSubmissionsQuery> = {}) =>
    Object.assign(
      { page: 1, pageSize: 20 },
      extra,
    ) as ListVendorSubmissionsQuery;

  it('lists only this vendor’s non-archived candidates, with the page and the count on one filter', async () => {
    candidate.findMany.mockResolvedValue([row]);
    candidate.count.mockResolvedValue(1);
    const page = await service.list(vendor, query());
    expect(page).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    const args = candidate.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      AND: [{ vendorId: vendor.id }, { archivedAt: null }],
    });
    expect(candidate.count).toHaveBeenCalledWith({ where: args.where });
  });

  it('selects no owner, client, requirement or vendor data', async () => {
    candidate.findMany.mockResolvedValue([]);
    candidate.count.mockResolvedValue(0);
    await service.list(vendor, query());
    const select = candidate.findMany.mock.calls[0][0].select;
    expect(Object.keys(select).sort()).toEqual(
      [
        'createdAt',
        'currentCtcPaise',
        'currentLocation',
        'email',
        'expectedCtcPaise',
        'experienceMonths',
        'id',
        'name',
        'noticePeriodDays',
        'phone',
        'resumeFileName',
        'resumeMimeType',
        'resumeSizeBytes',
        'resumeUploadedAt',
        'submissions',
        'vendorRemark',
      ].sort(),
    );
    // Only the stage of the latest live submission is read.
    expect(select.submissions).toEqual({
      where: { archivedAt: null },
      select: { stage: true },
      orderBy: { updatedAt: 'desc' },
      take: 1,
    });
  });

  it('maps the latest stage and the staff remark, and null when there is no submission', async () => {
    candidate.findMany.mockResolvedValue([
      row,
      { ...row, id: 'cand-2', submissions: [], vendorRemark: null },
    ]);
    candidate.count.mockResolvedValue(2);
    const { items } = await service.list(vendor, query());
    expect(items[0]).toMatchObject({
      stage: 'SCREENING',
      remark: 'Round 1 on Monday',
      submittedAt: '2026-10-10T12:30:00.000Z',
      resume: null,
    });
    expect(items[1]).toMatchObject({ stage: null, remark: null });
  });

  it('submit creates the candidate for the vendor’s staff owner, tagged with the vendor and the consent time', async () => {
    create.mockResolvedValue({ id: 'cand-1' });
    candidate.findFirst.mockResolvedValue(row);
    const before = Date.now();
    await service.submit(vendor, dto);
    const [owner, body, db, origin] = create.mock.calls[0];
    expect(owner).toEqual({ id: vendor.ownerId });
    expect(body).not.toHaveProperty('consent');
    expect(body).toMatchObject({ name: 'Deepa', phone: '9876543210' });
    expect(db).toBeUndefined();
    expect(origin.vendorId).toBe(vendor.id);
    expect(origin.vendorConsentAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('submit refuses with a vendor-safe 409, and creates nothing, when the owner is archived or no longer an Owner or Manager', async () => {
    user.findFirst.mockResolvedValueOnce(null);
    const error = await service.submit(vendor, dto).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(SUBMISSIONS_UNAVAILABLE);
    expect(SUBMISSIONS_UNAVAILABLE).not.toMatch(/archiv|manager|owner/i);
    expect(user.findFirst).toHaveBeenCalledWith({
      where: {
        id: vendor.ownerId,
        archivedAt: null,
        role: { in: ['BOSS', 'MANAGER'] },
      },
      select: { id: true },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('submit turns either duplicate sentence into the same vendor-safe one', async () => {
    for (const message of [
      'A candidate with this phone number already exists.',
      'A candidate with this email already exists.',
    ]) {
      create.mockRejectedValueOnce(new ConflictException(message));
      const error = await service.submit(vendor, dto).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(ALREADY_IN_DATABASE);
    }
    expect(ALREADY_IN_DATABASE).not.toMatch(/phone|email/i);
  });

  it('submit rethrows any other error unchanged', async () => {
    const boom = new Error('db down');
    create.mockRejectedValueOnce(boom);
    await expect(service.submit(vendor, dto)).rejects.toBe(boom);
  });

  it('a resume for a candidate that is not this vendor’s is a 404 and stores nothing', async () => {
    candidate.findFirst.mockResolvedValue(null);
    await expect(
      service.uploadResume(vendor, 'cand-9', undefined),
    ).rejects.toThrow(NotFoundException);
    expect(candidate.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: 'cand-9' }, { vendorId: vendor.id }, { archivedAt: null }],
    });
    expect(storeResume).not.toHaveBeenCalled();
  });
});
