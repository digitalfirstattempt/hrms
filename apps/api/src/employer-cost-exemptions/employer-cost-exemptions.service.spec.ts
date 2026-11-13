import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmployerCostExemptionsService } from './employer-cost-exemptions.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const owner = { id: 'owner', role: 'BOSS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const row = (over: Record<string, unknown> = {}) => ({ id: 'x1', componentName: 'EPF', reason: null, createdAt: NOW, user: { id: 'u1', name: 'Deepa' }, ...over });

function setup() {
  const tx = {
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'u1' }) },
    employerContributionComponent: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    employerCostExemption: { create: vi.fn().mockResolvedValue(row()), findFirst: vi.fn().mockResolvedValue(row()), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    employerCostExemptionChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    employerCostExemption: { findMany: vi.fn().mockResolvedValue([row()]), count: vi.fn().mockResolvedValue(1) },
  };
  return { service: new EmployerCostExemptionsService(db as unknown as PrismaService), db, tx };
}

describe('list', () => {
  it('lists the caller agency live exemptions, optionally one person, never another agency', async () => {
    const { service, db } = setup();
    const out = await service.list(owner, { page: 2, pageSize: 10, userId: 'u1' } as never);
    expect(db.employerCostExemption.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, archivedAt: null, userId: 'u1' });
    expect(out.items[0].createdAt).toBe(NOW.toISOString());
    await service.list(owner, { page: 1, pageSize: 10 } as never);
    expect(db.employerCostExemption.findMany.mock.calls[1][0].where).toEqual({ agencyId: AGENCY, archivedAt: null });
  });
});

describe('create', () => {
  const dto = { userId: 'u1', componentName: 'EPF', reason: 'Not eligible' } as never;

  it('is 404 for a person outside the caller agency or archived, and for a cost the agency does not have', async () => {
    const a = setup();
    a.tx.user.findFirst.mockResolvedValue(null);
    await expect(a.service.create(owner, dto)).rejects.toThrow('This person was not found.');
    expect(a.tx.user.findFirst.mock.calls[0][0].where).toEqual({ id: 'u1', agencyId: AGENCY, archivedAt: null });
    const b = setup();
    b.tx.employerContributionComponent.findFirst.mockResolvedValue(null);
    await expect(b.service.create(owner, dto)).rejects.toThrow('This employer cost was not found.');
    expect(b.tx.employerContributionComponent.findFirst.mock.calls[0][0].where).toEqual({ agencyId: AGENCY, name: 'EPF', archivedAt: null });
    expect(b.tx.employerCostExemption.create).not.toHaveBeenCalled();
  });

  it('saves the exemption for the agency by cost name and logs a CREATED audit row, with a missing reason as null', async () => {
    const { service, tx } = setup();
    await service.create(owner, { userId: 'u1', componentName: 'EPF' } as never);
    expect(tx.employerCostExemption.create.mock.calls[0][0].data).toEqual({ agencyId: AGENCY, userId: 'u1', componentName: 'EPF', reason: null, createdById: 'owner' });
    expect(tx.employerCostExemptionChange.create.mock.calls[0][0].data).toEqual({ agencyId: AGENCY, exemptionId: 'x1', action: 'CREATED', changedById: 'owner' });
  });

  it('answers a second live exemption for the same person and cost with 409 and rethrows other errors', async () => {
    const a = setup();
    a.tx.employerCostExemption.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.create(owner, dto)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.tx.employerCostExemption.create.mockRejectedValue(new Error('db'));
    await expect(b.service.create(owner, dto)).rejects.toThrow('db');
  });
});

describe('archive', () => {
  it('archives a live exemption of the caller agency and logs it', async () => {
    const { service, tx } = setup();
    const out = await service.archive(owner, 'x1');
    expect(tx.employerCostExemption.findFirst.mock.calls[0][0].where).toEqual({ id: 'x1', agencyId: AGENCY, archivedAt: null });
    expect(tx.employerCostExemption.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'x1', archivedAt: null }, data: { archivedAt: expect.any(Date) } });
    expect(tx.employerCostExemptionChange.create.mock.calls[0][0].data).toEqual({ agencyId: AGENCY, exemptionId: 'x1', action: 'ARCHIVED', changedById: 'owner' });
    expect(out.id).toBe('x1');
  });

  it('is 404 for another agency exemption, one already archived, or one archived by a racing request', async () => {
    const a = setup();
    a.tx.employerCostExemption.findFirst.mockResolvedValue(null);
    await expect(a.service.archive(owner, 'x9')).rejects.toThrow('This exemption was not found.');
    const b = setup();
    b.tx.employerCostExemption.updateMany.mockResolvedValue({ count: 0 });
    await expect(b.service.archive(owner, 'x1')).rejects.toBeInstanceOf(NotFoundException);
    expect(b.tx.employerCostExemptionChange.create).not.toHaveBeenCalled();
  });
});
