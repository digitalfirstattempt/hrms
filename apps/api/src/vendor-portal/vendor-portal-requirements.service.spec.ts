import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ListPortalRequirementsQuery } from './dto/portal-requirement.response.js';
import { inflateRawSync } from 'node:zlib';
import {
  TOO_MANY_FOR_ZIP,
  VendorPortalRequirementsService,
} from './vendor-portal-requirements.service.js';

const VENDOR_ID = '00000000-0000-4000-8000-0000000000a1';
const JOB_ID = '00000000-0000-4000-8000-0000000000b1';
const vendor = { id: VENDOR_ID } as unknown as VendorSession;

const job = {
  id: JOB_ID,
  title: 'Java / Backend',
  location: 'Pune',
  description: 'Build APIs.\r\nOn call.',
};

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

/** The four rules every portal read applies, in the order the service builds them. */
const visible = [
  { vendorAssignments: { some: { vendorId: VENDOR_ID } } },
  { archivedAt: null },
  { status: 'OPEN' },
  { client: { archivedAt: null } },
];

describe('VendorPortalRequirementsService.list', () => {
  it('limits to shared, open, unarchived jobs and pages them', async () => {
    const { prisma, service } = setup();
    const res = await service.list(vendor, query());
    expect(res).toEqual({ items: [job], total: 11, page: 3, pageSize: 5 });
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
      'title',
    ]);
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
    await expect(service.findOne(vendor, JOB_ID)).resolves.toEqual(job);
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: JOB_ID }, { AND: visible }] },
      select: { id: true, title: true, location: true, description: true },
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
