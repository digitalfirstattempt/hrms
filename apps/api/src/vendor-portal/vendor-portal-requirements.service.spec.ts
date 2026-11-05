import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListPortalRequirementsQuery } from './dto/portal-requirement.response.js';
import { inflateRawSync } from 'node:zlib';
import {
  TOO_MANY_FOR_ZIP,
  VendorPortalRequirementsService,
  visibleTo,
} from './vendor-portal-requirements.service.js';

const VENDOR_ID = '00000000-0000-4000-8000-0000000000a1';
const JOB_ID = '00000000-0000-4000-8000-0000000000b1';
const vendor = {
  id: VENDOR_ID,
  verificationStatus: 'APPROVED',
} as unknown as VendorSession;

const job = {
  id: JOB_ID,
  title: 'Java / Backend',
  location: 'Pune',
  description: 'Build APIs.\r\nOn call.',
  vendorResponses: [],
};

/** What the portal answers for `job`: `vendorResponses` becomes `myResponse`. */
const { vendorResponses: _unused, ...jobFields } = job;
const portalJob = { ...jobFields, myResponse: null };

function query(over: Partial<ListPortalRequirementsQuery> = {}) {
  return Object.assign(
    { page: 3, pageSize: 5 },
    over,
  ) as ListPortalRequirementsQuery;
}

function setup() {
  const prisma = {
    requirement: {
      findMany: vi.fn().mockReturnValue('rows-query'),
      count: vi.fn().mockReturnValue('count-query'),
      findFirst: vi.fn().mockResolvedValue(job),
    },
    $transaction: vi.fn().mockResolvedValue([[job], 11]),
  };
  return {
    prisma,
    service: new VendorPortalRequirementsService(
      prisma as unknown as PrismaService,
    ),
  };
}

/** The five rules every portal read applies, in the order the service builds them. */
const visible = [
  {
    OR: [
      { vendorAssignments: { some: { vendorId: VENDOR_ID } } },
      { publishedToVendors: true },
    ],
  },
  { archivedAt: null },
  { status: 'OPEN' },
  { approvalStatus: 'APPROVED' },
  { client: { archivedAt: null } },
];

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
    expect(args.where).toEqual({ AND: [{ AND: visible }] });
    expect(args).toMatchObject({ skip: 10, take: 5 });
    // nothing about the client, fee or staff is ever selected
    expect(Object.keys(args.select).sort()).toEqual([
      'description',
      'id',
      'location',
      'prescreenQuestions',
      'title',
      'vendorResponses',
    ]);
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
      where: { AND: [{ id: JOB_ID }, { AND: visible }] },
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
      where: { AND: [{ id: JOB_ID }, { AND: visible }] },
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
    expect(args.where).toEqual({ AND: visible });
    expect(Object.keys(args.select).sort()).toEqual([
      'description',
      'id',
      'location',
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

describe('visibleTo (the requirement-assignment guard)', () => {
  it.each(['PENDING_REVIEW', 'IN_VERIFICATION', 'REJECTED'] as const)(
    'matches no job for a %s vendor, published ones included (T-846, D-295)',
    (verificationStatus) => {
      expect(visibleTo({ id: VENDOR_ID, verificationStatus })).toEqual({
        id: { in: [] },
      });
    },
  );

  it('needs all five: shared with this vendor or published, not archived, open, approved, client not archived', () => {
    expect(visibleTo(vendor)).toEqual({ AND: visible });
  });

  it('is keyed on the vendor it is given, so another vendor’s id gives a different guard', () => {
    const other = '00000000-0000-4000-8000-0000000000a2';
    const another = { id: other, verificationStatus: 'APPROVED' } as const;
    expect(JSON.stringify(visibleTo(another))).toContain(other);
    expect(JSON.stringify(visibleTo(another))).not.toContain(VENDOR_ID);
  });

  it('never admits a closed, on-hold or archived job or one of an archived client', () => {
    const rules = (visibleTo(vendor).AND as object[]).map((r) =>
      JSON.stringify(r),
    );
    expect(rules).toContain(JSON.stringify({ status: 'OPEN' }));
    expect(rules).toContain(JSON.stringify({ archivedAt: null }));
    expect(rules).toContain(JSON.stringify({ client: { archivedAt: null } }));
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
