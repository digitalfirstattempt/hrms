import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import type { ListVendorSubmissionsQuery } from './dto/list-vendor-submissions.query.js';
import type { SubmitCandidateDto } from './dto/submit-candidate.dto.js';
import {
  ALREADY_IN_DATABASE,
  REQUIREMENT_UNAVAILABLE,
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
  const requirement = { findFirst: vi.fn() };
  // The list runs an array of queries, `submit` an interactive transaction over `tx`.
  const tx = { requirement };
  const prisma = {
    candidate,
    user,
    $transaction: vi.fn((work: unknown) =>
      typeof work === 'function'
        ? (work as (client: unknown) => Promise<unknown>)(tx)
        : Promise.all(work as unknown[]),
    ),
  } as unknown as PrismaService;
  const create = vi.fn();
  const storeResume = vi.fn();
  const candidates = { create, storeResume } as unknown as CandidatesService;
  const createSubmission = vi.fn();
  const submissions = {
    create: createSubmission,
  } as unknown as SubmissionsService;
  let service: VendorPortalService;

  beforeEach(() => {
    vi.clearAllMocks();
    user.findFirst.mockResolvedValue({ id: vendor.ownerId, role: 'MANAGER' });
    service = new VendorPortalService(prisma, candidates, submissions);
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
      select: {
        stage: true,
        rejectionReason: { select: { label: true, vendorFeedback: true } },
      },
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
    expect(owner).toEqual({ id: vendor.ownerId, role: 'MANAGER' });
    expect(body).not.toHaveProperty('consent');
    expect(body).not.toHaveProperty('requirementId');
    expect(body).toMatchObject({ name: 'Deepa', phone: '9876543210' });
    expect(db).toBe(tx);
    expect(createSubmission).not.toHaveBeenCalled();
    expect(requirement.findFirst).not.toHaveBeenCalled();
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
      select: { id: true, role: true },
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

  it('submit with a requirement links the new candidate to it in the same transaction, owned by the vendor’s manager', async () => {
    create.mockResolvedValue({ id: 'cand-1' });
    requirement.findFirst.mockResolvedValue({ id: 'req-1' });
    candidate.findFirst.mockResolvedValue(row);
    await service.submit(vendor, { ...dto, requirementId: 'req-1' });
    // The requirement is checked against what is shared with this vendor, open and not archived.
    const where = requirement.findFirst.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('vendorId');
    expect(JSON.stringify(where)).toContain('"status":"OPEN"');
    expect(create.mock.calls[0][1]).not.toHaveProperty('requirementId');
    expect(createSubmission).toHaveBeenCalledWith(
      { id: vendor.ownerId, role: 'MANAGER' },
      { candidateId: 'cand-1', requirementId: 'req-1' },
      tx,
      `Submitted by vendor ${vendor.name}.`,
    );
  });

  it('submit refuses a requirement that is not shared with the vendor before it creates anything', async () => {
    requirement.findFirst.mockResolvedValue(null);
    const error = await service
      .submit(vendor, { ...dto, requirementId: 'req-9' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      REQUIREMENT_UNAVAILABLE,
    );
    expect(create).not.toHaveBeenCalled();
    expect(createSubmission).not.toHaveBeenCalled();
  });

  it('submit turns a pipeline refusal (job closed or out of the manager’s scope) into the same sentence', async () => {
    create.mockResolvedValue({ id: 'cand-1' });
    requirement.findFirst.mockResolvedValue({ id: 'req-1' });
    createSubmission.mockRejectedValueOnce(
      new BadRequestException('This requirement is not open.'),
    );
    const error = await service
      .submit(vendor, { ...dto, requirementId: 'req-1' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      REQUIREMENT_UNAVAILABLE,
    );
    expect(REQUIREMENT_UNAVAILABLE).not.toMatch(/client|manager|archiv/i);
  });

  it('submit leaves another 400 from the candidate create unchanged when no requirement was chosen', async () => {
    const bad = new BadRequestException('Invalid.');
    create.mockRejectedValueOnce(bad);
    await expect(service.submit(vendor, dto)).rejects.toBe(bad);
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

  it('uploadResume calls candidates.storeResume for candidate belonging to vendor', async () => {
    candidate.findFirst.mockResolvedValue(row);
    const mockFile = {
      originalname: 'resume.pdf',
      buffer: Buffer.from('%PDF'),
      size: 4,
    };
    storeResume.mockResolvedValue({
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4,
      uploadedAt: '2026-10-12T00:00:00.000Z',
    });
    const res = await service.uploadResume(vendor, 'cand-1', mockFile);
    expect(candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: 'cand-1' }, { vendorId: vendor.id }, { archivedAt: null }],
      },
      select: expect.any(Object),
    });
    expect(storeResume).toHaveBeenCalledWith('cand-1', mockFile);
    expect(res).toMatchObject({ fileName: 'resume.pdf' });
  });

  it('searches by name, email, and extracted phone digits in list query q', async () => {
    candidate.findMany.mockResolvedValue([row]);
    candidate.count.mockResolvedValue(1);
    await service.list(vendor, query({ q: '+91 98765-43210' }));
    const args = candidate.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      AND: [
        { vendorId: vendor.id },
        { archivedAt: null },
        {
          OR: [
            { name: { contains: '+91 98765-43210', mode: 'insensitive' } },
            { email: { contains: '+91 98765-43210', mode: 'insensitive' } },
            { phone: { contains: '9876543210' } },
          ],
        },
      ],
    });

    // Query with text only (less than 3 digits)
    await service.list(vendor, query({ q: 'Acme' }));
    const textArgs = candidate.findMany.mock.calls[1][0];
    expect(textArgs.where.AND[2]).toEqual({
      OR: [
        { name: { contains: 'Acme', mode: 'insensitive' } },
        { email: { contains: 'Acme', mode: 'insensitive' } },
      ],
    });
  });

  it('maps candidate resume with valid mime type in list and findOwn', async () => {
    const rowWithResume = {
      ...row,
      resumeFileName: 'Deepa.pdf',
      resumeMimeType: 'application/pdf',
      resumeSizeBytes: 4096,
      resumeUploadedAt: new Date('2026-10-12T10:00:00.000Z'),
    };
    candidate.findMany.mockResolvedValue([rowWithResume]);
    candidate.count.mockResolvedValue(1);
    const { items } = await service.list(vendor, query());
    expect(items[0].resume).toEqual({
      fileName: 'Deepa.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4096,
      uploadedAt: '2026-10-12T10:00:00.000Z',
    });
  });

  it('throws Error when candidate has unknown resume MIME type', async () => {
    const rowWithBadResume = {
      ...row,
      resumeFileName: 'Deepa.xyz',
      resumeMimeType: 'application/unknown',
      resumeSizeBytes: 4096,
      resumeUploadedAt: new Date('2026-10-12T10:00:00.000Z'),
    };
    candidate.findMany.mockResolvedValue([rowWithBadResume]);
    candidate.count.mockResolvedValue(1);
    await expect(service.list(vendor, query())).rejects.toThrow(
      'Candidate cand-1 has an unknown resume type.',
    );
  });

  it('submit throws NotFoundException if findOwn finds no record after create', async () => {
    create.mockResolvedValue({ id: 'cand-1' });
    candidate.findFirst.mockResolvedValue(null);
    await expect(service.submit(vendor, dto)).rejects.toThrow(
      new NotFoundException('This submission was not found.'),
    );
  });

  it('maps a stored resume to its metadata', async () => {
    candidate.findMany.mockResolvedValue([
      {
        ...row,
        resumeFileName: 'deepa-cv.pdf',
        resumeMimeType: 'application/pdf',
        resumeSizeBytes: 2048,
        resumeUploadedAt: new Date('2026-10-11T08:00:00.000Z'),
      },
    ]);
    candidate.count.mockResolvedValue(1);
    const { items } = await service.list(vendor, query());
    expect(items[0].resume).toEqual({
      fileName: 'deepa-cv.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
      uploadedAt: '2026-10-11T08:00:00.000Z',
    });
  });

  it('refuses to map a resume whose stored type is not a known one', async () => {
    candidate.findMany.mockResolvedValue([
      {
        ...row,
        resumeFileName: 'x.exe',
        resumeMimeType: 'application/x-msdownload',
        resumeSizeBytes: 10,
        resumeUploadedAt: new Date('2026-10-11T08:00:00.000Z'),
      },
    ]);
    candidate.count.mockResolvedValue(1);
    await expect(service.list(vendor, query())).rejects.toThrow(
      'Candidate cand-1 has an unknown resume type.',
    );
  });

  describe('search', () => {
    async function filters(q: string) {
      candidate.findMany.mockResolvedValue([]);
      candidate.count.mockResolvedValue(0);
      await service.list(vendor, query({ q }));
      const where = candidate.findMany.mock.calls[0][0].where;
      // Scope first, then the search: a search can never widen what the vendor sees.
      expect(where.AND.slice(0, 2)).toEqual([
        { vendorId: vendor.id },
        { archivedAt: null },
      ]);
      return where.AND[2].OR as object[];
    }

    it('matches name and email for any text, and the phone only for a phone-like one', async () => {
      const name = { name: { contains: 'deepa', mode: 'insensitive' } };
      const email = { email: { contains: 'deepa', mode: 'insensitive' } };
      expect(await filters('deepa')).toEqual([name, email]);
    });

    it('adds the phone digits for a typed number, formatting stripped', async () => {
      const or = await filters('+91 98765-43210');
      expect(or).toHaveLength(3);
      const phone = or[2] as { phone: { contains: string } };
      // The normalised ten digits, not the typed punctuation.
      expect(phone.phone.contains).toMatch(/^\d{10}$/);
      expect(phone.phone.contains).toBe('9876543210');
    });

    it('leaves the phone out for fewer than three digits or digits mixed with letters', async () => {
      expect(await filters('12')).toHaveLength(2);
      expect(await filters('deepa1234')).toHaveLength(2);
    });

    it('adds no search at all for an empty one', async () => {
      candidate.findMany.mockResolvedValue([]);
      candidate.count.mockResolvedValue(0);
      await service.list(vendor, query({ q: '' }));
      expect(candidate.findMany.mock.calls[0][0].where.AND).toHaveLength(2);
    });
  });

  it('stores a resume only after the candidate is shown to be the vendor’s own', async () => {
    candidate.findFirst.mockResolvedValue(row);
    storeResume.mockResolvedValue({ fileName: 'cv.pdf' });
    const file = { originalname: 'cv.pdf', buffer: Buffer.from('%PDF') };
    await expect(
      service.uploadResume(vendor, 'cand-1', file as never),
    ).resolves.toEqual({ fileName: 'cv.pdf' });
    expect(candidate.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: 'cand-1' }, { vendorId: vendor.id }, { archivedAt: null }],
    });
    expect(storeResume).toHaveBeenCalledWith('cand-1', file);
  });

  it('submit with a requirement: a duplicate candidate is the one 409 and no pipeline entry is made', async () => {
    requirement.findFirst.mockResolvedValue({ id: 'req-1' });
    create.mockRejectedValueOnce(
      new ConflictException('A candidate with this email already exists.'),
    );
    const error = await service
      .submit(vendor, { ...dto, requirementId: 'req-1' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toBe(ALREADY_IN_DATABASE);
    expect(createSubmission).not.toHaveBeenCalled();
  });

  it('submit puts the pipeline entry under the Owner when the Owner manages the vendor', async () => {
    user.findFirst.mockResolvedValueOnce({ id: vendor.ownerId, role: 'BOSS' });
    create.mockResolvedValue({ id: 'cand-1' });
    requirement.findFirst.mockResolvedValue({ id: 'req-1' });
    candidate.findFirst.mockResolvedValue(row);
    await service.submit(vendor, { ...dto, requirementId: 'req-1' });
    expect(createSubmission.mock.calls[0][0]).toEqual({
      id: vendor.ownerId,
      role: 'BOSS',
    });
  });

  it('submit never lets the body choose the owner, vendor or stage', async () => {
    create.mockResolvedValue({ id: 'cand-1' });
    candidate.findFirst.mockResolvedValue(row);
    await service.submit(vendor, {
      ...dto,
      ownerId: 'someone-else',
      vendorId: 'vendor-2',
      stage: 'JOINED',
    } as unknown as SubmitCandidateDto);
    const [owner, , , origin] = create.mock.calls[0];
    expect(owner.id).toBe(vendor.ownerId);
    expect(origin.vendorId).toBe(vendor.id);
  });

  it('submit lets a 400 from the candidate create through unchanged, even with a requirement chosen', async () => {
    requirement.findFirst.mockResolvedValue({ id: 'req-1' });
    const bad = new BadRequestException('The phone number is not valid.');
    create.mockRejectedValueOnce(bad);
    await expect(
      service.submit(vendor, { ...dto, requirementId: 'req-1' }),
    ).rejects.toBe(bad);
    expect(createSubmission).not.toHaveBeenCalled();
  });

  it('submit does not turn a 409 from the pipeline entry into the duplicate-candidate sentence', async () => {
    requirement.findFirst.mockResolvedValue({ id: 'req-1' });
    create.mockResolvedValue({ id: 'cand-1' });
    const clash = new ConflictException('Already in the pipeline.');
    createSubmission.mockRejectedValueOnce(clash);
    const error = await service
      .submit(vendor, { ...dto, requirementId: 'req-1' })
      .catch((e: unknown) => e);
    expect(error).toBe(clash);
    expect((error as ConflictException).message).not.toBe(ALREADY_IN_DATABASE);
  });

  it('submit rethrows any other error from the pipeline entry unchanged', async () => {
    requirement.findFirst.mockResolvedValue({ id: 'req-1' });
    create.mockResolvedValue({ id: 'cand-1' });
    const boom = new Error('db down');
    createSubmission.mockRejectedValueOnce(boom);
    await expect(
      service.submit(vendor, { ...dto, requirementId: 'req-1' }),
    ).rejects.toBe(boom);
  });

  it.each([null, undefined, ''])(
    'submit treats requirementId %j as no requirement: nothing is checked or linked',
    async (requirementId) => {
      create.mockResolvedValue({ id: 'cand-1' });
      candidate.findFirst.mockResolvedValue(row);
      await service.submit(vendor, {
        ...dto,
        requirementId,
      } as unknown as SubmitCandidateDto);
      expect(requirement.findFirst).not.toHaveBeenCalled();
      expect(createSubmission).not.toHaveBeenCalled();
      expect(create.mock.calls[0][1]).not.toHaveProperty('requirementId');
    },
  );
});
