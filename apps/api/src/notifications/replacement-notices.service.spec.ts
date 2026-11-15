import { describe, expect, it, vi } from 'vitest';
import {
  ReplacementNoticesService,
  replacementMessage,
} from './replacement-notices.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

function make(overrides: Record<string, unknown> = {}) {
  const prisma = {
    replacementCase: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    ...overrides,
  };
  return {
    prisma,
    service: new ReplacementNoticesService(prisma as unknown as PrismaService),
  };
}

describe('ReplacementNoticesService (T-1719)', () => {
  it('reads no staff and writes nothing when no open case is inside the window', async () => {
    const { prisma, service } = make();
    expect(await service.raiseDue()).toBe(0);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('looks at active people of the read roles only, never archived ones', async () => {
    const { prisma, service } = make();
    prisma.replacementCase.findFirst.mockResolvedValue({ id: 'c1' });
    await service.raiseDue();
    const where = prisma.user.findMany.mock.calls[0]![0].where;
    expect(where.archivedAt).toBeNull();
    expect(where.role.in).not.toContain('ACCOUNTS');
  });

  it('refuses a role that may not read replacement cases without a query', async () => {
    const { prisma, service } = make();
    const written = await service.raiseFor({
      id: 'u',
      agencyId: 'a',
      role: 'ACCOUNTS',
    });
    expect(written).toBe(0);
    expect(prisma.replacementCase.findMany).not.toHaveBeenCalled();
  });

  it('words each level', () => {
    expect(replacementMessage('Deepa', 'Acme', 0)).toContain('due today');
    expect(replacementMessage('Deepa', 'Acme', 1)).toContain('1 day');
    expect(replacementMessage('Deepa', 'Acme', 3)).toContain('3 days');
  });
});
