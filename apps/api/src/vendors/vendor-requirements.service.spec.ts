import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ALREADY_ASSIGNED,
  VendorRequirementsService,
} from './vendor-requirements.service.js';

const ME = '00000000-0000-4000-8000-000000000001';
const VENDOR = '00000000-0000-4000-8000-0000000000a1';
const REQ = '00000000-0000-4000-8000-0000000000b1';
const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
};
const manager = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'MANAGER' as const,
  reportsToId: null,
};
const page = { page: 2, pageSize: 10 };

const assignment = {
  createdAt: new Date('2026-10-05T04:30:00Z'),
  requirement: {
    id: REQ,
    code: 12,
    title: 'Java / Backend',
    location: 'Pune',
    status: 'OPEN' as const,
    client: { id: 'c1', name: 'Deepa Industries' },
    vendorResponses: [{ response: 'ACCEPTED' as const }],
  },
};
const { vendorResponses: _answers, ...shared } = assignment.requirement;
const response = {
  ...shared,
  response: 'ACCEPTED',
  assignedAt: '2026-10-05T04:30:00.000Z',
};

function setup() {
  const prisma = {
    vendor: {
      findFirst: vi.fn().mockResolvedValue({ id: VENDOR }),
      // Approved unless a test says so (T-846, D-295).
      findUnique: vi.fn().mockResolvedValue({ verificationStatus: 'APPROVED' }),
    },
    requirement: { findFirst: vi.fn().mockResolvedValue({ id: REQ }) },
    vendorRequirement: {
      findMany: vi.fn().mockReturnValue('rows-query'),
      count: vi.fn().mockReturnValue('count-query'),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue({ id: 'link-1', ...assignment }),
      create: vi.fn().mockResolvedValue(assignment),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    requirementPayoutTerm: { findFirst: vi.fn().mockResolvedValue(null) },
    requirementPayoutTermChange: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (t: typeof prisma) => unknown)(prisma)
      : [[assignment], 21],
  );
  return {
    prisma,
    service: new VendorRequirementsService(prisma as unknown as PrismaService),
  };
}

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

describe('VendorRequirementsService.list', () => {
  it('lists the shared jobs the caller may see and pages them', async () => {
    const { prisma, service } = setup();
    const res = await service.list(owner, VENDOR, { ...page });
    expect(res).toEqual({
      items: [response],
      total: 21,
      page: 2,
      pageSize: 10,
    });
    const args = prisma.vendorRequirement.findMany.mock.calls[0]?.[0] as {
      where: unknown;
      skip: number;
    };
    expect(args.where).toEqual({
      vendorId: VENDOR,
      requirement: {
        AND: [
          { client: { agencyId: '00000000-0000-4000-8000-000000000001' } },
          { archivedAt: null },
        ],
      },
    });
    expect(args.skip).toBe(10);
    expect(prisma.vendorRequirement.count).toHaveBeenCalledWith({
      where: args.where,
    });
  });

  it('may read an archived vendor, and searches the title and the client name', async () => {
    const { prisma, service } = setup();
    await service.list(owner, VENDOR, { ...page, q: 'java' });
    const vendorWhere = prisma.vendor.findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(vendorWhere.where.AND).not.toContainEqual({ archivedAt: null });
    const args = prisma.vendorRequirement.findMany.mock.calls[0]?.[0] as {
      where: { requirement: { AND: unknown[] } };
    };
    expect(args.where.requirement.AND[2]).toEqual({
      OR: [
        { title: { contains: 'java', mode: 'insensitive' } },
        { client: { name: { contains: 'java', mode: 'insensitive' } } },
      ],
    });
  });

  it('is a 404 for a vendor outside the scope, before reading any link', async () => {
    const { prisma, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.list(manager, VENDOR, { ...page })).rejects.toThrow(
      'This vendor was not found.',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('VendorRequirementsService.assign', () => {
  it('is a 409 for a vendor that is not approved, before any job is read', async () => {
    const { prisma, service } = setup();
    prisma.vendor.findUnique.mockResolvedValue({
      verificationStatus: 'IN_VERIFICATION',
    });
    await expect(service.assign(owner, VENDOR, REQ)).rejects.toThrow(
      'This vendor has not been approved yet.',
    );
    expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
    expect(prisma.vendorRequirement.create).not.toHaveBeenCalled();
  });

  it('shares a requirement and records who did it', async () => {
    const { prisma, service } = setup();
    await expect(service.assign(owner, VENDOR, REQ)).resolves.toEqual(response);
    expect(prisma.vendorRequirement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { vendorId: VENDOR, requirementId: REQ, assignedById: ME },
      }),
    );
    // only an active vendor may be given a job
    const vendorWhere = prisma.vendor.findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(vendorWhere.where.AND).toContainEqual({ archivedAt: null });
  });

  it('is a 404 for a vendor outside the scope', async () => {
    const { prisma, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.assign(manager, VENDOR, REQ)).rejects.toThrow(
      'This vendor was not found.',
    );
    expect(prisma.requirement.findFirst).not.toHaveBeenCalled();
  });

  it('is a 404 for a requirement outside the scope or archived', async () => {
    const { prisma, service } = setup();
    prisma.requirement.findFirst.mockResolvedValue(null);
    await expect(service.assign(manager, VENDOR, REQ)).rejects.toThrow(
      'This requirement was not found.',
    );
    expect(prisma.vendorRequirement.create).not.toHaveBeenCalled();
  });

  it('is a 409 when it is already shared', async () => {
    const { prisma, service } = setup();
    prisma.vendorRequirement.findUnique.mockResolvedValue({ id: 'link-1' });
    await expect(service.assign(owner, VENDOR, REQ)).rejects.toThrow(
      ALREADY_ASSIGNED,
    );
    expect(prisma.vendorRequirement.create).not.toHaveBeenCalled();
  });

  it('gives a lost race the same 409 sentence', async () => {
    const { prisma, service } = setup();
    prisma.vendorRequirement.create.mockRejectedValue(uniqueViolation());
    await expect(service.assign(owner, VENDOR, REQ)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rethrows any other write error untouched', async () => {
    const { prisma, service } = setup();
    const boom = new Error('connection lost');
    prisma.vendorRequirement.create.mockRejectedValue(boom);
    await expect(service.assign(owner, VENDOR, REQ)).rejects.toBe(boom);
  });
});

describe('VendorRequirementsService.unassign', () => {
  it('removes the link and returns what was removed', async () => {
    const { prisma, service } = setup();
    await expect(service.unassign(owner, VENDOR, REQ)).resolves.toEqual(
      response,
    );
    expect(prisma.vendorRequirement.deleteMany).toHaveBeenCalledWith({
      where: { id: 'link-1' },
    });
  });

  it('is a 404 when the job is not shared with this vendor, and deletes nothing', async () => {
    const { prisma, service } = setup();
    prisma.vendorRequirement.findFirst.mockResolvedValue(null);
    await expect(service.unassign(owner, VENDOR, REQ)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.vendorRequirement.deleteMany).not.toHaveBeenCalled();
  });

  it('is a 404 for a vendor outside the scope', async () => {
    const { prisma, service } = setup();
    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.unassign(manager, VENDOR, REQ)).rejects.toThrow(
      'This vendor was not found.',
    );
    expect(prisma.vendorRequirement.findFirst).not.toHaveBeenCalled();
  });
});
