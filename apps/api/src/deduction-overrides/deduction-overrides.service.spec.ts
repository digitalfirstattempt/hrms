import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DeductionOverridesService } from './deduction-overrides.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const owner = { id: 'owner', role: 'BOSS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');
const PAGE = { page: 2, pageSize: 10 } as never;

const row = (over: Record<string, unknown> = {}) => ({
  id: 'o1', exempt: false, kind: 'PERCENT_OF_GROSS', value: 1200, capPaise: 180_000, updatedAt: NOW,
  user: { id: 'u1', name: 'Deepa' }, component: { id: 'c1', name: 'PF' }, ...over,
});

function setup() {
  const tx = {
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'u1' }) },
    deductionComponent: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    deductionOverride: { create: vi.fn().mockResolvedValue(row()), findFirst: vi.fn().mockResolvedValue(row()), update: vi.fn().mockResolvedValue(row()) },
    deductionOverrideChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
    ),
    deductionOverride: { findMany: vi.fn().mockResolvedValue([row()]), count: vi.fn().mockResolvedValue(1) },
    deductionOverrideChange: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  return { service: new DeductionOverridesService(db as unknown as PrismaService), db, tx };
}

describe('list and changes', () => {
  it('lists live exceptions, optionally one person, newest change first', async () => {
    const { service, db } = setup();
    const out = await service.list({ ...(PAGE as object), userId: 'u1' } as never);
    expect(db.deductionOverride.findMany.mock.calls[0][0].where).toEqual({ archivedAt: null, userId: 'u1' });
    expect(out.items[0].updatedAt).toBe(NOW.toISOString());
    await service.list(PAGE);
    expect(db.deductionOverride.findMany.mock.calls[1][0].where).toEqual({ archivedAt: null });
  });

  it('reads the audit log newest first, turning stored JSON back into fields with defaults for keys it lacks', async () => {
    const { service, db } = setup();
    db.deductionOverrideChange.findMany.mockResolvedValue([
      {
        id: 'ch1', action: 'UPDATED', fromValue: { exempt: false, kind: 'FLAT_PAISE', value: 500, capPaise: null }, toValue: { exempt: true },
        changedBy: { id: 'owner', name: 'Owner' }, createdAt: NOW, override: { user: { id: 'u1', name: 'Deepa' }, component: { id: 'c1', name: 'PF' } },
      },
      {
        id: 'ch2', action: 'CREATED', fromValue: null, toValue: {}, changedBy: { id: 'owner', name: 'Owner' }, createdAt: NOW,
        override: { user: { id: 'u1', name: 'Deepa' }, component: { id: 'c1', name: 'PF' } },
      },
    ]);
    const out = await service.changes(PAGE);
    expect(out.items[0].from).toEqual({ exempt: false, kind: 'FLAT_PAISE', value: 500, capPaise: null });
    expect(out.items[0].to).toEqual({ exempt: true, kind: null, value: null, capPaise: null });
    expect(out.items[1].from).toBeNull();
    expect(out.items[1].to).toEqual({ exempt: false, kind: null, value: null, capPaise: null });
    expect(out.items[0].createdAt).toBe(NOW.toISOString());
  });
});

describe('create', () => {
  it('refuses an exempt person who is also given a rate', async () => {
    const { service, db } = setup();
    for (const extra of [{ kind: 'FLAT_PAISE' }, { value: 5 }, { capPaise: 5 }]) {
      await expect(service.create(owner, { userId: 'u1', componentId: 'c1', exempt: true, ...extra } as never)).rejects.toThrow('An exempt person has no rate.');
    }
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('needs a rate unless the person is exempt', async () => {
    const { service } = setup();
    await expect(service.create(owner, { userId: 'u1', componentId: 'c1', exempt: false, kind: 'FLAT_PAISE' } as never)).rejects.toThrow('Enter the rate');
    await expect(service.create(owner, { userId: 'u1', componentId: 'c1', exempt: false, value: 5 } as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a percentage over 100% and a cap on a flat amount', async () => {
    const { service } = setup();
    await expect(service.create(owner, { userId: 'u1', componentId: 'c1', exempt: false, kind: 'PERCENT_OF_GROSS', value: 10_001 } as never)).rejects.toThrow('at most 100%');
    await expect(service.create(owner, { userId: 'u1', componentId: 'c1', exempt: false, kind: 'FLAT_PAISE', value: 500, capPaise: 10 } as never)).rejects.toThrow('A cap only applies to a percentage.');
  });

  it('is 404 for a person outside the caller agency or archived, and for a deduction of another agency', async () => {
    const a = setup();
    a.tx.user.findFirst.mockResolvedValue(null);
    await expect(a.service.create(owner, { userId: 'u9', componentId: 'c1', exempt: true } as never)).rejects.toThrow('This person was not found.');
    expect(a.tx.user.findFirst.mock.calls[0][0].where).toEqual({ id: 'u9', agencyId: AGENCY, archivedAt: null });
    const b = setup();
    b.tx.deductionComponent.findFirst.mockResolvedValue(null);
    await expect(b.service.create(owner, { userId: 'u1', componentId: 'c9', exempt: true } as never)).rejects.toThrow('This deduction was not found.');
    expect(b.tx.deductionComponent.findFirst.mock.calls[0][0].where).toEqual({ id: 'c9', agencyId: AGENCY, archivedAt: null });
    expect(b.tx.deductionOverride.create).not.toHaveBeenCalled();
  });

  it('saves an exemption with no rate and logs a CREATED audit row by the caller in the same transaction', async () => {
    const { service, tx } = setup();
    tx.deductionOverride.create.mockResolvedValue(row({ exempt: true, kind: null, value: null, capPaise: null }));
    await service.create(owner, { userId: 'u1', componentId: 'c1', exempt: true } as never);
    expect(tx.deductionOverride.create.mock.calls[0][0].data).toEqual({
      userId: 'u1', componentId: 'c1', exempt: true, kind: null, value: null, capPaise: null, createdById: 'owner',
    });
    expect(tx.deductionOverrideChange.create.mock.calls[0][0].data).toEqual({
      overrideId: 'o1', action: 'CREATED', toValue: { exempt: true, kind: null, value: null, capPaise: null }, changedById: 'owner',
    });
  });

  it('saves a replacement rate with the cap, and a missing cap as null', async () => {
    const { service, tx } = setup();
    await service.create(owner, { userId: 'u1', componentId: 'c1', exempt: false, kind: 'PERCENT_OF_GROSS', value: 800 } as never);
    expect(tx.deductionOverride.create.mock.calls[0][0].data).toMatchObject({ exempt: false, kind: 'PERCENT_OF_GROSS', value: 800, capPaise: null });
  });

  it('answers a second exception for the same person and deduction with 409 and rethrows other errors', async () => {
    const a = setup();
    a.tx.deductionOverride.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.create(owner, { userId: 'u1', componentId: 'c1', exempt: true } as never)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.tx.deductionOverride.create.mockRejectedValue(new Error('db'));
    await expect(b.service.create(owner, { userId: 'u1', componentId: 'c1', exempt: true } as never)).rejects.toThrow('db');
  });
});

describe('update', () => {
  it('is 404 for an unknown or archived exception', async () => {
    const { service, tx } = setup();
    tx.deductionOverride.findFirst.mockResolvedValue(null);
    await expect(service.update(owner, 'o1', {} as never)).rejects.toThrow('This exception was not found.');
    expect(tx.deductionOverride.findFirst.mock.calls[0][0].where).toEqual({ id: 'o1', archivedAt: null });
  });

  it('writes nothing when the edit changes nothing', async () => {
    const { service, tx } = setup();
    await service.update(owner, 'o1', { kind: 'PERCENT_OF_GROSS', value: 1200 } as never);
    await service.update(owner, 'o1', {} as never);
    expect(tx.deductionOverride.update).not.toHaveBeenCalled();
    expect(tx.deductionOverrideChange.create).not.toHaveBeenCalled();
  });

  it('changes the rate and logs the before and after', async () => {
    const { service, tx } = setup();
    await service.update(owner, 'o1', { value: 1000, capPaise: null } as never);
    expect(tx.deductionOverride.update.mock.calls[0][0].data).toEqual({ exempt: false, kind: 'PERCENT_OF_GROSS', value: 1000, capPaise: null });
    expect(tx.deductionOverrideChange.create.mock.calls[0][0].data).toMatchObject({
      overrideId: 'o1', action: 'UPDATED', fromValue: { value: 1200, capPaise: 180_000 }, toValue: { value: 1000, capPaise: null }, changedById: 'owner',
    });
  });

  it('turning exempt on drops the rate and the cap', async () => {
    const { service, tx } = setup();
    await service.update(owner, 'o1', { exempt: true, kind: 'FLAT_PAISE' } as never);
    expect(tx.deductionOverride.update.mock.calls[0][0].data).toEqual({ exempt: true, kind: null, value: null, capPaise: null });
  });

  it('turning exempt off without a rate asks for one', async () => {
    const { service, tx } = setup();
    tx.deductionOverride.findFirst.mockResolvedValue(row({ exempt: true, kind: null, value: null, capPaise: null }));
    await expect(service.update(owner, 'o1', { exempt: false } as never)).rejects.toThrow('Enter the rate');
  });

  it('refuses a cap on a flat amount after the change', async () => {
    const { service } = setup();
    await expect(service.update(owner, 'o1', { kind: 'FLAT_PAISE' } as never)).rejects.toThrow('A cap only applies to a percentage.');
  });
});

describe('archive', () => {
  it('archives and logs the fields it had, 404 when gone', async () => {
    const { service, tx } = setup();
    const out = await service.archive(owner, 'o1');
    expect(tx.deductionOverride.update.mock.calls[0][0]).toMatchObject({ where: { id: 'o1' }, data: { archivedAt: expect.any(Date) } });
    expect(tx.deductionOverrideChange.create.mock.calls[0][0].data).toEqual({
      overrideId: 'o1', action: 'ARCHIVED', fromValue: { exempt: false, kind: 'PERCENT_OF_GROSS', value: 1200, capPaise: 180_000 },
      toValue: { exempt: false, kind: 'PERCENT_OF_GROSS', value: 1200, capPaise: 180_000 }, changedById: 'owner',
    });
    expect(out.id).toBe('o1');
    tx.deductionOverride.findFirst.mockResolvedValue(null);
    await expect(service.archive(owner, 'o1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
