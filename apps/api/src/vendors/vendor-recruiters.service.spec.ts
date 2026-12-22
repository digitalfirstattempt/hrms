import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { peopleScope, vendorScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorRecruitersService } from './vendor-recruiters.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const boss = { agencyId: AGENCY, id: 'boss-1', role: 'BOSS' as const };
const manager = { agencyId: AGENCY, id: 'mgr-1', role: 'MANAGER' as const };
const recruiter = { agencyId: AGENCY, id: 'rec-1', role: 'RECRUITER' as const };

const NOT_FOUND = 'This vendor was not found.';
const NOT_APPROVED =
  'Only an approved vendor can be mapped to a recruiter. Approve its onboarding first.';
const NOT_A_RECRUITER =
  'Choose an active recruiter in your team to map this vendor to.';
const CHANGED =
  'This vendor was changed by someone else. Reload and try again.';

// T-1902, D-1735: vendor to recruiter mapping.
describe('VendorRecruitersService', () => {
  const vendor = {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    updateMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  };
  const user = { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() };
  const vendorRecruiterChange = { create: vi.fn() };
  const queryRaw = vi.fn();
  const tx = { vendor, user, vendorRecruiterChange, $queryRaw: queryRaw };
  const prisma = {
    ...tx,
    $transaction: vi.fn((arg: unknown[] | ((t: typeof tx) => unknown)) =>
      typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  };
  let service: VendorRecruitersService;

  const person = { id: 'rec-9', name: 'Deepa', role: 'RECRUITER' };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new VendorRecruitersService(prisma as unknown as PrismaService);
  });

  describe('set', () => {
    beforeEach(() => {
      vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        verificationStatus: 'APPROVED',
      });
      user.findFirst.mockResolvedValue({ id: 'rec-9' });
      queryRaw.mockResolvedValue([{ recruiterId: null }]);
      vendor.count.mockResolvedValue(1);
      vendor.updateMany.mockResolvedValue({ count: 1 });
      vendorRecruiterChange.create.mockResolvedValue(undefined);
      vendor.findUniqueOrThrow.mockResolvedValue({
        id: 'v-1',
        recruiter: person,
      });
    });

    it('maps an approved vendor to an active recruiter and logs who moved it from where to where', async () => {
      const res = await service.set(boss, 'v-1', { recruiterId: 'rec-9' });
      expect(res).toEqual({ vendorId: 'v-1', recruiter: person });
      expect(vendor.updateMany).toHaveBeenCalledWith({
        where: { id: 'v-1', recruiterId: null },
        data: { recruiterId: 'rec-9' },
      });
      expect(vendorRecruiterChange.create).toHaveBeenCalledWith({
        data: {
          vendorId: 'v-1',
          fromRecruiterId: null,
          toRecruiterId: 'rec-9',
          changedById: boss.id,
        },
      });
    });

    it('looks the vendor up in the caller scope, active only', async () => {
      await service.set(manager, 'v-1', { recruiterId: 'rec-9' });
      expect(vendor.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: 'v-1' }, vendorScope(manager), { archivedAt: null }],
        },
        select: { id: true, verificationStatus: true },
      });
    });

    it('a vendor outside the scope or archived is 404 and nothing else is read or written', async () => {
      vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.set(manager, 'v-9', { recruiterId: 'rec-9' }),
      ).rejects.toThrow(new NotFoundException(NOT_FOUND));
      expect(user.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each(['NOT_SUBMITTED', 'PENDING_REVIEW', 'IN_VERIFICATION', 'REJECTED'])(
      'refuses a vendor that is %s (400) and never looks up the recruiter',
      async (verificationStatus) => {
        vendor.findFirst.mockResolvedValue({ id: 'v-1', verificationStatus });
        await expect(
          service.set(boss, 'v-1', { recruiterId: 'rec-9' }),
        ).rejects.toThrow(new BadRequestException(NOT_APPROVED));
        expect(user.findFirst).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('refuses a person who is not an active recruiter in the caller people scope (400)', async () => {
      user.findFirst.mockResolvedValue(null);
      await expect(
        service.set(manager, 'v-1', { recruiterId: 'rec-other' }),
      ).rejects.toThrow(new BadRequestException(NOT_A_RECRUITER));
      expect(user.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: 'rec-other' },
            {
              AND: [
                peopleScope(manager),
                { agencyId: AGENCY },
                { role: 'RECRUITER', archivedAt: null },
              ],
            },
          ],
        },
        select: { id: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(vendor.updateMany).not.toHaveBeenCalled();
    });

    it('unmapping skips the approval and recruiter checks, and logs the old recruiter as the from id', async () => {
      vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        verificationStatus: 'PENDING_REVIEW',
      });
      queryRaw.mockResolvedValue([{ recruiterId: 'rec-1' }]);
      vendor.findUniqueOrThrow.mockResolvedValue({
        id: 'v-1',
        recruiter: null,
      });
      const res = await service.set(boss, 'v-1', { recruiterId: null });
      expect(res).toEqual({ vendorId: 'v-1', recruiter: null });
      expect(user.findFirst).not.toHaveBeenCalled();
      expect(vendor.updateMany).toHaveBeenCalledWith({
        where: { id: 'v-1', recruiterId: 'rec-1' },
        data: { recruiterId: null },
      });
      expect(vendorRecruiterChange.create.mock.calls[0][0].data).toEqual({
        vendorId: 'v-1',
        fromRecruiterId: 'rec-1',
        toRecruiterId: null,
        changedById: boss.id,
      });
    });

    it('moving from one recruiter to another conditions the write on the recruiter it read under the lock', async () => {
      queryRaw.mockResolvedValue([{ recruiterId: 'rec-1' }]);
      await service.set(boss, 'v-1', { recruiterId: 'rec-9' });
      expect(vendor.updateMany.mock.calls[0][0].where).toEqual({
        id: 'v-1',
        recruiterId: 'rec-1',
      });
      expect(vendorRecruiterChange.create.mock.calls[0][0].data).toMatchObject({
        fromRecruiterId: 'rec-1',
        toRecruiterId: 'rec-9',
      });
    });

    it('the same recruiter again is a no-op: no write, no change row, still the re-read recruiter', async () => {
      queryRaw.mockResolvedValue([{ recruiterId: 'rec-9' }]);
      const res = await service.set(boss, 'v-1', { recruiterId: 'rec-9' });
      expect(vendor.updateMany).not.toHaveBeenCalled();
      expect(vendorRecruiterChange.create).not.toHaveBeenCalled();
      expect(res.recruiter).toEqual(person);
    });

    it('unmapping a vendor with no recruiter is a no-op too', async () => {
      queryRaw.mockResolvedValue([{ recruiterId: null }]);
      await service.set(boss, 'v-1', { recruiterId: null });
      expect(vendor.updateMany).not.toHaveBeenCalled();
      expect(vendorRecruiterChange.create).not.toHaveBeenCalled();
    });

    it('locks the row FOR UPDATE on a live vendor before it writes', async () => {
      await service.set(boss, 'v-1', { recruiterId: 'rec-9' });
      const [strings, ...values] = queryRaw.mock.calls[0];
      const text = strings.join('?');
      expect(text).toContain('FOR UPDATE');
      expect(text).toContain('"archivedAt" IS NULL');
      expect(values).toEqual(['v-1']);
      expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        vendor.updateMany.mock.invocationCallOrder[0],
      );
    });

    it('a vendor archived between the check and the lock is 404 and nothing is written', async () => {
      queryRaw.mockResolvedValue([]);
      await expect(
        service.set(boss, 'v-1', { recruiterId: 'rec-9' }),
      ).rejects.toThrow(new NotFoundException(NOT_FOUND));
      expect(vendor.count).not.toHaveBeenCalled();
      expect(vendor.updateMany).not.toHaveBeenCalled();
    });

    it('a vendor that left the caller scope after the first check is 404 on the locked row', async () => {
      vendor.count.mockResolvedValue(0);
      await expect(
        service.set(manager, 'v-1', { recruiterId: 'rec-9' }),
      ).rejects.toThrow(new NotFoundException(NOT_FOUND));
      expect(vendor.count).toHaveBeenCalledWith({
        where: { AND: [{ id: 'v-1' }, vendorScope(manager)] },
      });
      expect(vendor.updateMany).not.toHaveBeenCalled();
      expect(vendorRecruiterChange.create).not.toHaveBeenCalled();
    });

    it('is 409 and writes no change row when the conditional update matches nothing', async () => {
      queryRaw.mockResolvedValue([{ recruiterId: 'rec-0' }]);
      vendor.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.set(boss, 'v-1', { recruiterId: 'rec-9' }),
      ).rejects.toThrow(new ConflictException(CHANGED));
      expect(vendorRecruiterChange.create).not.toHaveBeenCalled();
      expect(vendor.findUniqueOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('counts', () => {
    const recruiterTerm = (caller: typeof boss | typeof manager) => ({
      AND: [
        peopleScope(caller),
        { agencyId: AGENCY },
        { role: 'RECRUITER', archivedAt: null },
      ],
    });

    it('lists the recruiters the caller may name with the count of the caller vendors each holds', async () => {
      user.findMany.mockResolvedValue([
        { id: 'r-1', name: 'Deepa', _count: { mappedVendors: 3 } },
        { id: 'r-2', name: 'Deepa', _count: { mappedVendors: 0 } },
      ]);
      user.count.mockResolvedValue(2);
      vendor.count.mockResolvedValue(4);
      const res = await service.counts(manager, { page: 1, pageSize: 20 });
      expect(res).toEqual({
        items: [
          { recruiter: { id: 'r-1', name: 'Deepa' }, vendorCount: 3 },
          { recruiter: { id: 'r-2', name: 'Deepa' }, vendorCount: 0 },
        ],
        total: 2,
        unmappedCount: 4,
        page: 1,
        pageSize: 20,
      });
      const vendorWhere = {
        AND: [vendorScope(manager), { archivedAt: null }],
      };
      const args = user.findMany.mock.calls[0][0];
      expect(args.where).toEqual(recruiterTerm(manager));
      expect(args.select._count).toEqual({
        select: { mappedVendors: { where: vendorWhere } },
      });
      expect(args.orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
      expect(args.skip).toBe(0);
      expect(args.take).toBe(20);
      // The total counts the same recruiters; the unmapped count follows the vendor scope.
      expect(user.count).toHaveBeenCalledWith({ where: args.where });
      expect(vendor.count).toHaveBeenCalledWith({
        where: { AND: [vendorWhere, { recruiterId: null }] },
      });
    });

    it('the Owner counts are bound to the agency', async () => {
      user.findMany.mockResolvedValue([]);
      user.count.mockResolvedValue(0);
      vendor.count.mockResolvedValue(0);
      await service.counts(boss, { page: 1, pageSize: 20 });
      expect(user.findMany.mock.calls[0][0].where).toEqual(recruiterTerm(boss));
      expect(vendor.count.mock.calls[0][0].where.AND[0]).toEqual({
        AND: [{ agencyId: AGENCY }, { archivedAt: null }],
      });
    });

    it('a page past the end is empty and keeps the real total', async () => {
      user.findMany.mockResolvedValue([]);
      user.count.mockResolvedValue(2);
      vendor.count.mockResolvedValue(0);
      const res = await service.counts(boss, { page: 9, pageSize: 20 });
      expect(res).toEqual({
        items: [],
        total: 2,
        unmappedCount: 0,
        page: 9,
        pageSize: 20,
      });
      expect(user.findMany.mock.calls[0][0].skip).toBe(160);
    });
  });

  describe('mine', () => {
    const vendorRow = {
      id: 'v-1',
      code: 7,
      name: 'Deepa Staffing',
      city: 'Pune',
      status: 'ACTIVE',
    };

    it('reads only the session recruiter active vendors in the agency, by name', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);
      await service.mine(recruiter, { page: 2, pageSize: 5 });
      const expectedWhere = {
        agencyId: AGENCY,
        recruiterId: recruiter.id,
        archivedAt: null,
      };
      const args = vendor.findMany.mock.calls[0][0];
      expect(args.where).toEqual(expectedWhere);
      expect(args.orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
      expect(args.skip).toBe(5);
      expect(args.take).toBe(5);
      expect(vendor.count).toHaveBeenCalledWith({ where: expectedWhere });
    });

    it('with no vendors it runs no SQL and answers an empty page', async () => {
      vendor.findMany.mockResolvedValue([]);
      vendor.count.mockResolvedValue(0);
      const res = await service.mine(recruiter, { page: 1, pageSize: 20 });
      expect(queryRaw).not.toHaveBeenCalled();
      expect(res).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    });

    it('binds the session recruiter, the agency and the page vendor ids, and counts live candidates and submissions only', async () => {
      vendor.findMany.mockResolvedValue([
        vendorRow,
        { ...vendorRow, id: 'v-2' },
      ]);
      vendor.count.mockResolvedValue(2);
      queryRaw.mockResolvedValue([]);
      await service.mine(recruiter, { page: 1, pageSize: 20 });
      const [strings, ...values] = queryRaw.mock.calls[0];
      const text = strings.join('?');
      expect(values[0]).toBe(recruiter.id);
      expect(values[1]).toBe(AGENCY);
      expect(values[2].values).toEqual(['v-1', 'v-2']);
      expect(text).toContain('c."archivedAt" IS NULL');
      expect(text).toContain('s."archivedAt" IS NULL');
      expect(text).toContain(`s."stage"::text IN ('SELECTED', 'JOINED')`);
      expect(text).toContain(`s."stage"::text = 'JOINED'`);
      expect(text).toContain('c."vendorRecruiterId" =');
      expect(text).toContain('c."agencyId" =');
    });

    it('counts interviews and submissions as the dashboard My vendors card does (T-2507)', async () => {
      vendor.findMany.mockResolvedValue([vendorRow]);
      vendor.count.mockResolvedValue(1);
      queryRaw.mockResolvedValue([]);
      await service.mine(recruiter, { page: 1, pageSize: 20 });
      const text = (queryRaw.mock.calls[0][0] as string[])
        .join('?')
        .replace(/\s+/g, ' ');
      // A cancelled round is no interview.
      expect(text).toContain(
        `LEFT JOIN "interviews" i ON i."submissionId" = s."id" AND i."status" <> 'CANCELLED'`,
      );
      // LIVE_SUBMISSION: nothing on an archived requirement.
      expect(text).toContain(
        `EXISTS (SELECT 1 FROM "requirements" r WHERE r."id" = s."requirementId" AND r."archivedAt" IS NULL)`,
      );
    });

    it('carries the counts of each vendor and zeros for a vendor with no candidates', async () => {
      vendor.findMany.mockResolvedValue([
        vendorRow,
        { ...vendorRow, id: 'v-2' },
      ]);
      vendor.count.mockResolvedValue(2);
      queryRaw.mockResolvedValue([
        {
          vendorId: 'v-1',
          candidates: 5,
          submissions: 4,
          interviews: 3,
          selections: 2,
          joinings: 1,
        },
      ]);
      const res = await service.mine(recruiter, { page: 1, pageSize: 20 });
      expect(res.items).toEqual([
        {
          ...vendorRow,
          candidates: 5,
          submissions: 4,
          interviews: 3,
          selections: 2,
          joinings: 1,
        },
        {
          ...vendorRow,
          id: 'v-2',
          candidates: 0,
          submissions: 0,
          interviews: 0,
          selections: 0,
          joinings: 0,
        },
      ]);
      expect(res.total).toBe(2);
    });
  });
});
