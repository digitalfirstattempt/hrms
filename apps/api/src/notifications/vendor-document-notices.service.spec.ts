import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VENDOR_DOCUMENT_KINDS,
  VENDOR_DOCUMENT_KIND_LABEL,
  type Role,
} from '@fa/shared';
import { vendorScopeSql } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  VendorDocumentNoticesService,
  vendorDocumentMessage,
} from './vendor-document-notices.service.js';

const { createNotifications } = vi.hoisted(() => ({
  createNotifications: vi.fn(),
}));
vi.mock('../common/create-notifications.js', () => ({ createNotifications }));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = (role: Role, id = 'u1') => ({ id, agencyId: AGENCY, role });

function build() {
  const prisma = { $queryRaw: vi.fn().mockResolvedValue([]) };
  const service = new VendorDocumentNoticesService(
    prisma as unknown as PrismaService,
  );
  return { prisma, service };
}

/** The tagged-template call: the SQL text pieces, then each interpolated value. */
function query(prisma: ReturnType<typeof build>['prisma'], call = 0) {
  const [strings, ...values] = prisma.$queryRaw.mock.calls[call] as [
    readonly string[],
    ...unknown[],
  ];
  return { sql: strings.join('?'), values };
}

const row = (over: Record<string, unknown> = {}) => ({
  id: 'd1',
  kind: 'AGREEMENT',
  dueOn: new Date('2026-12-01T00:00:00Z'),
  expiresOn: null,
  name: 'Deepa Staffing',
  code: 3,
  ...over,
});

beforeEach(() => {
  createNotifications.mockReset().mockResolvedValue(0);
});

describe('vendorDocumentMessage', () => {
  it('says a document is due for re-verification', () => {
    expect(vendorDocumentMessage('Insurance', 'Acme', 3, 'DUE')).toBe(
      'Insurance of Acme (VEN-0003) is due for re-verification.',
    );
  });
  it('says a document has expired', () => {
    expect(vendorDocumentMessage('Insurance', 'Acme', 3, 'EXPIRED')).toBe(
      'Insurance of Acme (VEN-0003) has expired.',
    );
  });
  it('uses the due sentence for a document that is still current', () => {
    expect(vendorDocumentMessage('PAN', 'Acme', 3, 'CURRENT')).toBe(
      'PAN of Acme (VEN-0003) is due for re-verification.',
    );
  });
  it('pads the vendor code to four digits and never truncates a longer one', () => {
    expect(vendorDocumentMessage('PAN', 'Acme', 7, 'DUE')).toContain(
      '(VEN-0007)',
    );
    expect(vendorDocumentMessage('PAN', 'Acme', 12345, 'DUE')).toContain(
      '(VEN-12345)',
    );
  });
});

describe('VendorDocumentNoticesService.raiseFor (T-885)', () => {
  it.each(['TL', 'RECRUITER', 'ACCOUNTS'] as const)(
    'gives a %s no check and no query',
    async (role) => {
      const { prisma, service } = build();
      await service.raiseFor(caller(role), new Date('2026-12-05T06:00:00Z'));
      // The role never started a check, so an Owner polling later is not held back either.
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(createNotifications).not.toHaveBeenCalled();
    },
  );

  it.each(['BOSS', 'MANAGER'] as const)('checks a %s', async (role) => {
    const { prisma, service } = build();
    await service.raiseFor(caller(role), new Date('2026-12-05T06:00:00Z'));
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  describe('the 60 second throttle', () => {
    it('does nothing for a second check inside 60 seconds', async () => {
      const { prisma, service } = build();
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z'));
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:30Z'));
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });
    it('still blocks at 59.999 seconds and runs again at exactly 60', async () => {
      const { prisma, service } = build();
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z'));
      await service.raiseFor(
        caller('BOSS'),
        new Date('2026-12-05T06:00:59.999Z'),
      );
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:01:00Z'));
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    });
    it('runs again 61 seconds later', async () => {
      const { prisma, service } = build();
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z'));
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:01:01Z'));
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    });
    it('is per person', async () => {
      const { prisma, service } = build();
      await service.raiseFor(
        caller('BOSS', 'u1'),
        new Date('2026-12-05T06:00:00Z'),
      );
      await service.raiseFor(
        caller('MANAGER', 'u2'),
        new Date('2026-12-05T06:00:10Z'),
      );
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    });
  });

  describe('the query', () => {
    it('uses the India day, not the UTC day, for what is due', async () => {
      const { prisma, service } = build();
      // 20:00 UTC on 5 Dec is 01:30 IST on 6 Dec.
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T20:00:00Z'));
      const { sql, values } = query(prisma);
      expect(sql).toContain('d."dueOn" <= ');
      expect(values[0]).toBe('2026-12-06');
    });

    it('binds the Owner to the agency and a Manager to their own vendors, through vendorScopeSql', async () => {
      for (const role of ['BOSS', 'MANAGER'] as const) {
        const { prisma, service } = build();
        const who = caller(role, 'u9');
        await service.raiseFor(who, new Date('2026-12-05T06:00:00Z'));
        const { values } = query(prisma);
        expect(values[1]).toEqual(vendorScopeSql(who));
      }
      const owner = vendorScopeSql(caller('BOSS'));
      expect(owner.sql).toContain('"agencyId"');
      expect(owner.values).toEqual([AGENCY]);
      const manager = vendorScopeSql(caller('MANAGER', 'u9'));
      expect(manager.sql).toContain('"ownerId"');
      expect(manager.values).toEqual(['u9']);
    });

    it('leaves out archived vendors, and documents already told for the same due day', async () => {
      const { prisma, service } = build();
      await service.raiseFor(
        caller('BOSS', 'u7'),
        new Date('2026-12-05T06:00:00Z'),
      );
      const { sql, values } = query(prisma);
      expect(sql).toContain('v."archivedAt" IS NULL');
      expect(sql).toContain('NOT EXISTS');
      expect(sql).toContain(
        `d."id" || ':' || to_char(d."dueOn", 'YYYY-MM-DD')`,
      );
      // The told check is for this caller only.
      expect(values[2]).toBe('u7');
    });

    it('caps a check at 50 rows, oldest due first', async () => {
      const { prisma, service } = build();
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z'));
      const { sql, values } = query(prisma);
      expect(sql).toContain('ORDER BY d."dueOn" ASC, d."id" ASC');
      expect(values[3]).toBe(50);
    });
  });

  describe('what is written', () => {
    it('writes one notice per fresh document with the due-period key', async () => {
      const { prisma, service } = build();
      prisma.$queryRaw.mockResolvedValue([row()]);
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z'));
      expect(createNotifications).toHaveBeenCalledWith(
        prisma,
        [
          {
            userId: 'u1',
            kind: 'VENDOR_DOCUMENT_DUE',
            documentKey: 'd1:2026-12-01',
            message:
              'Agreement of Deepa Staffing (VEN-0003) is due for re-verification.',
          },
        ],
        { skipDuplicates: true },
      );
    });

    it('says expired once the expiry day has passed, and due on that day, later or with none', async () => {
      const { prisma, service } = build();
      prisma.$queryRaw.mockResolvedValue([
        row({ id: 'd1', expiresOn: new Date('2026-12-04T00:00:00Z') }),
        row({ id: 'd2', expiresOn: new Date('2026-12-30T00:00:00Z') }),
        row({ id: 'd3', expiresOn: null }),
        row({ id: 'd4', expiresOn: new Date('2026-12-05T00:00:00Z') }),
      ]);
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z'));
      const rows = createNotifications.mock.calls[0]![1] as {
        message: string;
      }[];
      expect(rows[0]!.message).toBe(
        'Agreement of Deepa Staffing (VEN-0003) has expired.',
      );
      expect(rows[1]!.message).toContain('is due for re-verification');
      expect(rows[2]!.message).toContain('is due for re-verification');
      expect(rows[3]!.message).toContain('is due for re-verification');
    });

    it('moves the key with the due day, so the next period is told again', async () => {
      const { prisma, service } = build();
      prisma.$queryRaw.mockResolvedValue([
        row({ dueOn: new Date('2027-03-01T00:00:00Z') }),
      ]);
      await service.raiseFor(caller('BOSS'), new Date('2027-03-02T06:00:00Z'));
      const rows = createNotifications.mock.calls[0]![1] as {
        documentKey: string;
      }[];
      expect(rows.map((r) => r.documentKey)).toEqual(['d1:2027-03-01']);
    });

    it('hands an empty list over when nothing is fresh, and does not fail', async () => {
      const { service } = build();
      await expect(
        service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z')),
      ).resolves.toBeUndefined();
      expect(createNotifications).toHaveBeenCalledWith(expect.anything(), [], {
        skipDuplicates: true,
      });
    });
  });

  describe('errors', () => {
    it('lets a failing query reach the caller, and holds the retry back for the throttle window', async () => {
      const { prisma, service } = build();
      prisma.$queryRaw.mockRejectedValueOnce(new Error('db down'));
      await expect(
        service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z')),
      ).rejects.toThrow('db down');
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:10Z'));
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(createNotifications).not.toHaveBeenCalled();
    });

    it('lets a failing write reach the caller', async () => {
      const { prisma, service } = build();
      prisma.$queryRaw.mockResolvedValue([row()]);
      createNotifications.mockRejectedValueOnce(new Error('write failed'));
      await expect(
        service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z')),
      ).rejects.toThrow('write failed');
    });
  });
});

describe('VendorDocumentNoticesService.raiseFor, gaps (r2-11)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('checks against the current India day when no instant is passed', async () => {
    vi.useFakeTimers();
    // 20:00 UTC on 5 Dec is 01:30 IST on 6 Dec.
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
    const { prisma, service } = build();
    await service.raiseFor(caller('BOSS'));
    expect(query(prisma).values[0]).toBe('2026-12-06');
  });

  it('judges expiry on the India day, not the UTC day', async () => {
    const { prisma, service } = build();
    // Expiry 5 Dec; at 20:00 UTC on 5 Dec it is already 6 Dec in India.
    prisma.$queryRaw.mockResolvedValue([
      row({ expiresOn: new Date('2026-12-05T00:00:00Z') }),
    ]);
    await service.raiseFor(caller('BOSS'), new Date('2026-12-05T20:00:00Z'));
    const rows = createNotifications.mock.calls[0]![1] as {
      message: string;
    }[];
    expect(rows[0]!.message).toBe(
      'Agreement of Deepa Staffing (VEN-0003) has expired.',
    );
  });

  it('is still due, not expired, on the expiry day itself in India', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw.mockResolvedValue([
      row({ expiresOn: new Date('2026-12-05T00:00:00Z') }),
    ]);
    // 18:29 UTC on 5 Dec is 23:59 IST on 5 Dec.
    await service.raiseFor(caller('BOSS'), new Date('2026-12-05T18:29:00Z'));
    const rows = createNotifications.mock.calls[0]![1] as {
      message: string;
    }[];
    expect(rows[0]!.message).toContain('is due for re-verification');
  });

  it('writes all 50 rows of a full check in one call, with the LIMIT bound at 50', async () => {
    const { prisma, service } = build();
    prisma.$queryRaw.mockResolvedValue(
      Array.from({ length: 50 }, (_, i) => row({ id: `d${i}` })),
    );
    await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z'));
    expect(createNotifications).toHaveBeenCalledTimes(1);
    expect(createNotifications.mock.calls[0]![1]).toHaveLength(50);
    expect(createNotifications.mock.calls[0]![2]).toEqual({
      skipDuplicates: true,
    });
    expect(query(prisma).values[3]).toBe(50);
  });

  it('runs the query once for two checks by the same person at the same instant', async () => {
    const { prisma, service } = build();
    const now = new Date('2026-12-05T06:00:00Z');
    await Promise.all([
      service.raiseFor(caller('BOSS'), now),
      service.raiseFor(caller('BOSS'), now),
    ]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('does not hold the Owner back because a Manager was checked at the same instant', async () => {
    const { prisma, service } = build();
    const now = new Date('2026-12-05T06:00:00Z');
    await service.raiseFor(caller('MANAGER', 'u9'), now);
    await service.raiseFor(caller('BOSS', 'u1'), now);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(query(prisma, 0).values[2]).toBe('u9');
    expect(query(prisma, 1).values[2]).toBe('u1');
  });

  it.each(VENDOR_DOCUMENT_KINDS)(
    'starts the %s notice with its own label',
    async (kind) => {
      const { prisma, service } = build();
      prisma.$queryRaw.mockResolvedValue([row({ kind })]);
      await service.raiseFor(caller('BOSS'), new Date('2026-12-05T06:00:00Z'));
      const rows = createNotifications.mock.calls[0]![1] as {
        message: string;
      }[];
      expect(
        rows[0]!.message.startsWith(`${VENDOR_DOCUMENT_KIND_LABEL[kind]} of `),
      ).toBe(true);
    },
  );
});
