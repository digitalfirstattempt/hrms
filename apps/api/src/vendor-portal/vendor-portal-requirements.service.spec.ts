import { CANDIDATE_FIELDS_MAX, CLIENT_CUSTOM_FIELDS_MAX } from '@fa/shared';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type { ListPortalRequirementsQuery } from './dto/portal-requirement.response.js';
import { inflateRawSync } from 'node:zlib';
import {
  TOO_MANY_FOR_ZIP,
  VendorPortalRequirementsService,
} from './vendor-portal-requirements.service.js';

const VENDOR_ID = '00000000-0000-4000-8000-0000000000a1';
const JOB_ID = '00000000-0000-4000-8000-0000000000b1';
const AGENCY_ID = '00000000-0000-4000-8000-000000000001';
const vendor = {
  id: VENDOR_ID,
  agencyId: AGENCY_ID,
  verificationStatus: 'APPROVED',
} as unknown as VendorSession;

const job = {
  id: JOB_ID,
  title: 'Java / Backend',
  location: 'Pune',
  salaryMinPaise: 2_500_000,
  salaryMaxPaise: 3_500_000,
  salaryBasis: 'MONTHLY_CTC',
  description: 'Build APIs.\r\nOn call.',
  showClientName: false,
  client: {
    name: 'Deepa Textiles',
    requiredSubmissionFields: ['resume'],
    submissionCustomFields: [] as object[],
  },
  jdFileName: null,
  jdFileMimeType: null,
  jdFileSizeBytes: null,
  publishedToVendors: false,
  vendorResponses: [],
};

/** What the portal answers for `job`: `vendorResponses` becomes `myResponse`; the hidden client becomes `clientName: null`. */
const {
  vendorResponses: _unused,
  showClientName: _shown,
  client: _client,
  jdFileName: _jdName,
  jdFileMimeType: _jdType,
  jdFileSizeBytes: _jdSize,
  publishedToVendors: _published,
  ...jobFields
} = job;
const portalJob = {
  ...jobFields,
  clientName: null,
  requiredSubmissionFields: ['resume'],
  requiredCustomFields: [],
  clientFields: [],
  jdFile: null,
  myResponse: null,
};

function query(over: Partial<ListPortalRequirementsQuery> = {}) {
  return Object.assign(
    { page: 3, pageSize: 5 },
    over,
  ) as ListPortalRequirementsQuery;
}

function setup() {
  const storage = { read: vi.fn() };
  const prisma = {
    requirement: {
      findMany: vi.fn().mockReturnValue('rows-query'),
      count: vi.fn().mockReturnValue('count-query'),
      findFirst: vi.fn().mockResolvedValue(job),
    },
    customField: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn().mockResolvedValue([[job], 11]),
  };
  return {
    prisma,
    storage,
    service: new VendorPortalRequirementsService(
      prisma as unknown as PrismaService,
      visibility,
      storage as unknown as FileStorageService,
    ),
  };
}

/** What `VendorVisibilityService.visibleWhere` answers here; its own rules are tested in `visible-to.spec.ts`. */
const VISIBLE = { id: 'visible-marker' };
const visibility = {
  visibleWhere: vi.fn().mockResolvedValue(VISIBLE),
} as unknown as VendorVisibilityService;

describe('VendorPortalRequirementsService.list', () => {
  it('limits to shared, open, unarchived jobs and pages them', async () => {
    const { prisma, service } = setup();
    const res = await service.list(vendor, query());
    expect(res).toEqual({
      items: [portalJob],
      total: 11,
      page: 3,
      pageSize: 5,
    });
    const args = prisma.requirement.findMany.mock.calls[0]?.[0] as {
      where: unknown;
      skip: number;
      take: number;
      select: Record<string, boolean>;
    };
    expect(args.where).toEqual({ AND: [VISIBLE] });
    expect(args).toMatchObject({ skip: 10, take: 5 });
    // nothing about the fee or staff is ever selected; the client's name only for `showClientName` (D-2151)
    expect(Object.keys(args.select).sort()).toEqual([
      'client',
      'description',
      'id',
      'jdFileMimeType',
      'jdFileName',
      'jdFileSizeBytes',
      'location',
      'prescreenQuestions',
      'publishedToVendors',
      'salaryBasis',
      'salaryMaxPaise',
      'salaryMinPaise',
      'showClientName',
      'title',
      'vendorResponses',
    ]);
    expect(args.select.client).toEqual({
      select: {
        name: true,
        requiredSubmissionFields: true,
        // Its live questions in form order, capped (T-2457a).
        submissionCustomFields: {
          where: { archivedAt: null },
          select: {
            id: true,
            label: true,
            type: true,
            options: true,
            required: true,
          },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          take: CLIENT_CUSTOM_FIELDS_MAX,
        },
      },
    });
    // only this vendor's own answer is read
    expect(args.select.vendorResponses).toMatchObject({
      where: { vendorId: VENDOR_ID },
    });
    expect(prisma.requirement.count).toHaveBeenCalledWith({
      where: args.where,
    });
  });

  it('searches the title and the location', async () => {
    const { prisma, service } = setup();
    await service.list(vendor, query({ q: 'pune' }));
    const args = prisma.requirement.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(args.where.AND[1]).toEqual({
      OR: [
        { title: { contains: 'pune', mode: 'insensitive' } },
        { location: { contains: 'pune', mode: 'insensitive' } },
      ],
    });
  });
});

describe('VendorPortalRequirementsService.findOne', () => {
  it('reads one job under the same visibility rules', async () => {
    const { prisma, service } = setup();
    await expect(service.findOne(vendor, JOB_ID)).resolves.toEqual(portalJob);
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: JOB_ID }, VISIBLE] },
      select: expect.objectContaining({
        id: true,
        title: true,
        location: true,
        description: true,
        prescreenQuestions: expect.objectContaining({
          select: { id: true, text: true, type: true, mandatory: true },
        }),
      }),
    });
  });

  it('never selects or returns a custom field value (D-22407, T-2422)', async () => {
    const { prisma, service } = setup();
    const one = await service.findOne(vendor, JOB_ID);
    expect(one).not.toHaveProperty('customFields');
    const select = prisma.requirement.findFirst.mock.calls[0]?.[0].select;
    expect(select).not.toHaveProperty('customFields');
    await service.list(vendor, query());
    const listed = prisma.requirement.findMany.mock.calls[0]?.[0] as {
      select: object;
    };
    expect(listed.select).not.toHaveProperty('customFields');
  });

  it('is one 404 for a job that is not shared, closed, archived or unknown', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(service.findOne(vendor, JOB_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.findOne(vendor, JOB_ID)).rejects.toThrow(
      'This requirement was not found.',
    );
  });
});

describe('the client’s own questions (T-2457a, D-22502)', () => {
  const questions = [
    {
      id: '00000000-0000-4000-8000-0000000000c1',
      label: 'Own bike?',
      type: 'CHOICE',
      options: ['Yes', 'No'],
      required: true,
    },
    {
      id: '00000000-0000-4000-8000-0000000000c2',
      label: 'Shift',
      type: 'TEXT',
      options: [],
      required: false,
    },
  ];
  const asking = (extra: object = {}) => ({
    ...job,
    client: { ...job.client, submissionCustomFields: questions },
    ...extra,
  });

  it.each([[false], [true]])(
    'are sent in form order with publishedToVendors %s, without naming a confidential client',
    async (publishedToVendors) => {
      const { prisma, service } = setup();
      prisma.requirement.findFirst.mockResolvedValue(
        asking({ publishedToVendors }),
      );
      const one = await service.findOne(vendor, JOB_ID);
      expect(one.clientFields).toEqual(questions);
      expect(one.clientName).toBeNull();
      expect(JSON.stringify(one)).not.toContain('Deepa Textiles');
      expect(one).not.toHaveProperty('client');
    },
  );

  const naming = [
    {
      ...questions[0],
      label: 'Worked at DEEPA TEXTILES before?',
      options: ['Yes, at Deepa Textiles', 'No'],
    },
  ];

  it('mask a confidential client’s name in labels and options, one job and list (T-2502)', async () => {
    const { prisma, service } = setup();
    const row = asking({
      client: { ...job.client, submissionCustomFields: naming },
    });
    prisma.requirement.findFirst.mockResolvedValue(row);
    prisma.$transaction.mockResolvedValue([[row], 1]);
    const masked = [
      {
        ...questions[0],
        label: 'Worked at Confidential Client before?',
        options: ['Yes, at Confidential Client', 'No'],
      },
    ];
    expect((await service.findOne(vendor, JOB_ID)).clientFields).toEqual(
      masked,
    );
    expect((await service.list(vendor, query())).items[0].clientFields).toEqual(
      masked,
    );
  });

  it('keep the name when the job shows its client', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue(
      asking({
        showClientName: true,
        client: { ...job.client, submissionCustomFields: naming },
      }),
    );
    const one = await service.findOne(vendor, JOB_ID);
    expect(one.clientFields).toEqual(naming);
  });

  it('are on every listed job too', async () => {
    const { prisma, service } = setup();
    prisma.$transaction.mockResolvedValue([[asking(), job], 2]);
    const { items } = await service.list(vendor, query());
    expect(items.map((i) => i.clientFields)).toEqual([questions, []]);
  });
});

describe('VendorPortalRequirementsService.respond', () => {
  const saved = {
    response: 'INTERESTED',
    note: null,
    respondedAt: new Date(),
  };

  it("upserts this vendor's answer for a visible job", async () => {
    const { prisma, service } = setup();
    const upsert = vi.fn().mockResolvedValue(saved);
    Object.assign(prisma, { vendorJobResponse: { upsert } });
    await expect(
      service.respond(vendor, JOB_ID, { response: 'INTERESTED' }),
    ).resolves.toEqual(saved);
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: JOB_ID }, VISIBLE] },
      select: { id: true },
    });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          vendorId_requirementId: {
            vendorId: VENDOR_ID,
            requirementId: JOB_ID,
          },
        },
        create: expect.objectContaining({
          vendorId: VENDOR_ID,
          requirementId: JOB_ID,
          response: 'INTERESTED',
          note: null,
        }),
      }),
    );
  });

  it('is a 404 and writes nothing for a job the vendor cannot see', async () => {
    const { prisma, service } = setup();
    const upsert = vi.fn();
    Object.assign(prisma, { vendorJobResponse: { upsert } });
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(
      service.respond(vendor, JOB_ID, { response: 'DECLINED' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('VendorPortalRequirementsService.jd', () => {
  it('returns the title, location and job text as a UTF-8 text file', async () => {
    const { service } = setup();
    const file = await service.jd(vendor, JOB_ID);
    expect(file.fileName).toBe('Java Backend-JD.txt');
    expect(file.content.toString('utf8')).toBe(
      'Java / Backend\nLocation: Pune\n\nBuild APIs.\nOn call.\n',
    );
  });

  it('names the client only when the job shows it (T-2054, D-2151)', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue({
      ...job,
      showClientName: true,
    });
    await expect(service.findOne(vendor, JOB_ID)).resolves.toMatchObject({
      clientName: 'Deepa Textiles',
    });
    const file = await service.jd(vendor, JOB_ID);
    expect(file.content.toString('utf8')).toBe(
      'Java / Backend\nClient: Deepa Textiles\nLocation: Pune\n\nBuild APIs.\nOn call.\n',
    );
  });

  it('is a 404 for a job the vendor may not see', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(service.jd(vendor, JOB_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('VendorPortalRequirementsService.jdZip', () => {
  it('reads only open shared jobs, four fields, bounded, and zips one file per job', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findMany.mockResolvedValue([
      job,
      { ...job, id: 'b2', title: 'Sales', description: null },
    ]);
    const file = await service.jdZip(vendor);
    expect(file.fileName).toBe('Assigned-JDs.zip');
    const args = prisma.requirement.findMany.mock.calls[0]?.[0] as {
      where: unknown;
      select: Record<string, boolean>;
      take: number;
    };
    expect(args.where).toEqual(VISIBLE);
    expect(Object.keys(args.select).sort()).toEqual([
      'client',
      'description',
      'id',
      'location',
      'salaryBasis',
      'salaryMaxPaise',
      'salaryMinPaise',
      'showClientName',
      'title',
    ]);
    expect(args.take).toBe(101);
    // Two entries, each a text file; the first is the first job's JD.
    const zip = file.content;
    expect(zip.readUInt16LE(zip.length - 12)).toBe(2);
    const size = zip.readUInt32LE(18);
    const nameLength = zip.readUInt16LE(26);
    const first = inflateRawSync(
      zip.subarray(30 + nameLength, 30 + nameLength + size),
    );
    expect(first.toString('utf8')).toBe(
      'Java / Backend\nLocation: Pune\n\nBuild APIs.\nOn call.\n',
    );
  });

  it('is a 404 when nothing is shared', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findMany.mockResolvedValue([]);
    await expect(service.jdZip(vendor)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('is a 400 with one sentence when more jobs are shared than one archive holds', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findMany.mockResolvedValue(
      Array.from({ length: 101 }, (_, i) => ({ ...job, id: `j${i}` })),
    );
    const error = await service.jdZip(vendor).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(TOO_MANY_FOR_ZIP);
  });
});

describe('VendorPortalRequirementsService.jdZip contents', () => {
  /** Names and texts of the entries, read through the central directory. */
  function entries(zip: Buffer): Record<string, string> {
    const out: Record<string, string> = {};
    let at = zip.readUInt32LE(zip.length - 6);
    for (let i = 0; i < zip.readUInt16LE(zip.length - 12); i++) {
      const size = zip.readUInt32LE(at + 20);
      const nameLength = zip.readUInt16LE(at + 28);
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26);
      out[zip.toString('utf8', at + 46, at + 46 + nameLength)] = inflateRawSync(
        zip.subarray(start, start + size),
      ).toString('utf8');
      at += 46 + nameLength;
    }
    return out;
  }

  it('carries nothing of the client or the requirement ids even if a row held them', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findMany.mockResolvedValue([
      {
        ...job,
        client: { name: 'Deepa Textiles', contactPhone: '9876543210' },
        feePaise: 5_000_000,
        code: 77,
        clientId: 'client-secret-id',
      },
    ]);
    const file = await service.jdZip(vendor);
    const everything =
      file.content.toString('latin1') +
      Object.entries(entries(file.content)).flat().join('\n');
    for (const secret of [
      'Deepa Textiles',
      '9876543210',
      'client-secret-id',
      JOB_ID,
      '5000000',
    ]) {
      expect(everything).not.toContain(secret);
    }
  });

  it('names each file by a sanitised title, never with a path', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findMany.mockResolvedValue([
      { ...job, title: '../../etc/passwd' },
      { ...job, title: 'QA: "lead"?' },
    ]);
    const names = Object.keys(entries((await service.jdZip(vendor)).content));
    expect(names).toEqual(['.. .. etc passwd-JD.txt', 'QA lead-JD.txt']);
    for (const name of names) expect(name).not.toMatch(/[\\/:*?"<>|]/);
  });

  it('holds exactly one file when exactly one job is shared', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findMany.mockResolvedValue([job]);
    const names = Object.keys(entries((await service.jdZip(vendor)).content));
    expect(names).toEqual(['Java Backend-JD.txt']);
  });

  it('accepts exactly the largest archive size (100) and refuses 101', async () => {
    const { prisma, service } = setup();
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ ...job, title: `Job ${i}` }));
    prisma.requirement.findMany.mockResolvedValue(many(100));
    expect(
      Object.keys(entries((await service.jdZip(vendor)).content)),
    ).toHaveLength(100);
    prisma.requirement.findMany.mockResolvedValue(many(101));
    await expect(service.jdZip(vendor)).rejects.toThrow(TOO_MANY_FOR_ZIP);
  });
});

describe('VendorPortalRequirementsService.jdFile (T-2151b)', () => {
  const KEY = 'jd/abc.pdf';
  const withFile = {
    jdFileKey: KEY,
    jdFileName: 'Backend-JD.pdf',
    jdFileMimeType: 'application/pdf',
  };

  it('streams the file of a job visible to this vendor', async () => {
    const { prisma, storage, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue(withFile);
    storage.read.mockResolvedValue({ stream: 'stream', size: 42 });
    await expect(service.jdFile(vendor, JOB_ID)).resolves.toEqual({
      stream: 'stream',
      fileName: 'Backend-JD.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 42,
    });
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: JOB_ID }, VISIBLE] },
      select: { jdFileKey: true, jdFileName: true, jdFileMimeType: true },
    });
    expect(storage.read).toHaveBeenCalledWith(KEY);
  });

  it('a job not shared with this vendor is 404 and no file is read', async () => {
    const { prisma, storage, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(service.jdFile(vendor, JOB_ID)).rejects.toThrow(
      NotFoundException,
    );
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('a shared job without a file is 404', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue({
      jdFileKey: null,
      jdFileName: null,
      jdFileMimeType: null,
    });
    await expect(service.jdFile(vendor, JOB_ID)).rejects.toThrow(
      'This requirement has no JD file.',
    );
  });

  it('a file missing from storage is 404', async () => {
    const { prisma, storage, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue(withFile);
    storage.read.mockResolvedValue(null);
    await expect(service.jdFile(vendor, JOB_ID)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('shows the file details on the job, never the key', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue({
      ...job,
      jdFileName: 'Backend-JD.pdf',
      jdFileMimeType: 'application/pdf',
      jdFileSizeBytes: 1234,
    });
    const res = await service.findOne(vendor, JOB_ID);
    expect(res.jdFile).toEqual({
      fileName: 'Backend-JD.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1234,
    });
    expect(JSON.stringify(res)).not.toContain('jdFileKey');
  });
});

describe('VendorPortalRequirementsService requiredCustomFields (T-2406, D-22406)', () => {
  const qualification = {
    id: 'f-qual',
    label: 'Qualification',
    type: 'SELECT',
    options: ['B.Com', 'BA'],
    hint: 'Highest degree',
  };
  const REQUIRED_READ = {
    where: {
      agencyId: AGENCY_ID,
      entity: 'CANDIDATE',
      archivedAt: null,
      requiredAtSubmission: true,
    },
    select: { id: true, label: true, type: true, options: true, hint: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: CANDIDATE_FIELDS_MAX,
  };

  it('lists only the live required fields of the vendor’s agency, with nothing else of their settings', async () => {
    const { prisma, service } = setup();
    prisma.customField.findMany.mockResolvedValue([qualification]);
    const res = await service.findOne(vendor, JOB_ID);
    expect(res.requiredCustomFields).toEqual([qualification]);
    expect(prisma.customField.findMany).toHaveBeenCalledWith(REQUIRED_READ);
    // Never the visibility settings of a field.
    expect(JSON.stringify(res)).not.toContain('hiddenFromRoles');
    expect(res).not.toHaveProperty('publishedToVendors');
  });

  it('reads the fields once for a whole page and gives them to every assigned job', async () => {
    const { prisma, service } = setup();
    prisma.customField.findMany.mockResolvedValue([qualification]);
    prisma.$transaction.mockResolvedValue([[job, { ...job, id: 'job-2' }], 2]);
    const res = await service.list(vendor, query());
    expect(prisma.customField.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.customField.findMany).toHaveBeenCalledWith(REQUIRED_READ);
    expect(res.items.map((i) => i.requiredCustomFields)).toEqual([
      [qualification],
      [qualification],
    ]);
  });

  it('a job published to every vendor asks for none, since the check is skipped there (D-945)', async () => {
    const { prisma, service } = setup();
    prisma.customField.findMany.mockResolvedValue([qualification]);
    prisma.requirement.findFirst.mockResolvedValue({
      ...job,
      publishedToVendors: true,
    });
    const res = await service.findOne(vendor, JOB_ID);
    expect(res.requiredCustomFields).toEqual([]);
  });

  it('an agency with no required fields gives an empty list', async () => {
    const { service } = setup();
    const res = await service.findOne(vendor, JOB_ID);
    expect(res.requiredCustomFields).toEqual([]);
  });

  it('a job the vendor may not see is a 404 before any field is read', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(service.findOne(vendor, JOB_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.customField.findMany).not.toHaveBeenCalled();
  });
});

describe('VendorPortalRequirementsService.payoutTerm (T-1791, T-2412)', () => {
  const updatedAt = new Date('2026-12-01T10:00:00.000Z');
  function withTerm(term: object | null) {
    const ctx = setup();
    ctx.prisma.requirement.findFirst.mockResolvedValue({
      id: JOB_ID,
      replacementDays: 60,
    });
    const findTerm = vi.fn().mockResolvedValue(term);
    const findVersions = vi.fn().mockResolvedValue([]);
    const findVendor = vi.fn().mockResolvedValue({ payoutDays: null });
    Object.assign(ctx.prisma, {
      requirementPayoutTerm: { findFirst: findTerm },
      vendorCommercialAgreement: { findMany: findVersions },
      vendor: { findUniqueOrThrow: findVendor },
    });
    return { ...ctx, findTerm, findVersions, findVendor };
  }

  it("returns only this vendor's own term on a visible job, wrapped as `term`", async () => {
    const { prisma, service, findTerm } = withTerm({
      kind: 'FLAT_PER_JOINING',
      amountPaise: 1_234_567,
      basisPoints: null,
      slabs: null,
      updatedAt,
    });
    await expect(service.payoutTerm(vendor, JOB_ID)).resolves.toEqual({
      term: {
        kind: 'FLAT_PER_JOINING',
        amountPaise: 1_234_567,
        basisPoints: null,
        slabs: null,
        replacementDays: 60,
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
      paymentDays: null,
    });
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: JOB_ID }, VISIBLE] },
      select: { id: true, replacementDays: true },
    });
    expect(findTerm).toHaveBeenCalledWith({
      where: { requirementId: JOB_ID, vendorId: VENDOR_ID },
      select: {
        kind: true,
        amountPaise: true,
        basisPoints: true,
        slabs: true,
        updatedAt: true,
      },
    });
  });

  it('words slab tiers through the stored list', async () => {
    const slabs = [
      { fromJoinings: 1, amountPaise: 100 },
      { fromJoinings: 5, amountPaise: 200 },
    ];
    const { service } = withTerm({
      kind: 'CLOSURE_SLAB',
      amountPaise: null,
      basisPoints: null,
      slabs,
      updatedAt,
    });
    const out = await service.payoutTerm(vendor, JOB_ID);
    expect(out.term?.slabs).toEqual(slabs);
  });

  it('is 200 with `term: null` when the job is visible and no term is set (T-2412)', async () => {
    const { service } = withTerm(null);
    await expect(service.payoutTerm(vendor, JOB_ID)).resolves.toEqual({
      term: null,
      paymentDays: null,
    });
  });

  it.each([
    [
      'a term',
      {
        kind: 'FLAT_PER_JOINING',
        amountPaise: 1,
        basisPoints: null,
        slabs: null,
        updatedAt,
      },
    ],
    ['no term', null],
  ])(
    'gives the vendor’s own payment days with %s; the replacement days only with one (T-2561, D-22523 line 10)',
    async (_name, term) => {
      const { service, findVersions, findVendor } = withTerm(term);
      findVendor.mockResolvedValue({ payoutDays: 45 });
      const out = await service.payoutTerm(vendor, JOB_ID);
      expect(out.paymentDays).toBe(45);
      expect(out.term?.replacementDays).toBe(term ? 60 : undefined);
      expect(out).not.toHaveProperty('replacementDays');
      expect(findVendor).toHaveBeenCalledWith({
        where: { id: VENDOR_ID },
        select: { payoutDays: true },
      });
      expect(findVersions.mock.calls[0][0].where).toEqual({
        vendorId: VENDOR_ID,
        voidedAt: null,
      });
    },
  );

  it('takes the agreement in force today in India, not in UTC (T-2561)', async () => {
    const { service, findVersions, findVendor } = withTerm(null);
    findVendor.mockResolvedValue({ payoutDays: 45 });
    findVersions.mockResolvedValue([
      { effectiveFrom: new Date('2026-12-02T00:00:00Z'), payoutDays: 15 },
    ]);
    const at = async (now: string) =>
      (await service.payoutTerm(vendor, JOB_ID, new Date(now))).paymentDays;
    // 18:29 UTC is still 1 December in India; 18:30 UTC is the 2nd.
    expect(await at('2026-12-01T18:29:00Z')).toBe(45);
    expect(await at('2026-12-01T18:30:00Z')).toBe(15);
  });

  it('is a 404 for a job out of the vendor scope, and reads no term', async () => {
    const { prisma, service, findTerm, findVersions, findVendor } =
      withTerm(null);
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(service.payoutTerm(vendor, JOB_ID)).rejects.toThrow(
      new NotFoundException('This requirement was not found.'),
    );
    expect(findTerm).not.toHaveBeenCalled();
    expect(findVersions).not.toHaveBeenCalled();
    expect(findVendor).not.toHaveBeenCalled();
  });
});
