import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import { attendanceScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ShortfallsService,
  SHORTFALL_SELECT,
  canDecideShortfall,
  shortfallDecidedMessage,
  toShortfallResponse,
} from './shortfalls.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PERSON = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SHORTFALL = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const NOW = new Date('2026-11-19T06:00:00.000Z');
const as = (role: Role, id = ME) => ({
  id,
  name: 'Deepa Manager',
  role,
  agencyId: AGENCY,
});

const row = (
  over: Partial<{
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    decidedAt: Date | null;
    note: string | null;
    person: { id: string; role: Role; reportsToId: string | null };
  }> = {},
) => ({
  id: SHORTFALL,
  shortMinutes: 180,
  targetMinutes: 480,
  status: over.status ?? ('PENDING' as const),
  decidedAt: over.decidedAt ?? null,
  note: over.note ?? null,
  decidedBy: null,
  attendanceDay: {
    day: new Date('2026-11-18T00:00:00.000Z'),
    user: {
      name: 'Deepa',
      ...(over.person ?? { id: PERSON, role: 'RECRUITER', reportsToId: ME }),
    },
  },
});

describe('shortfallDecidedMessage', () => {
  it('words an approval and a rejection, with and without a note', () => {
    expect(
      shortfallDecidedMessage('Deepa', 'APPROVED', '2026-11-18', null),
    ).toBe(
      'Deepa approved your hours shortfall of 18 Nov 2026: it counts as a half day',
    );
    expect(
      shortfallDecidedMessage('Deepa', 'REJECTED', '2026-11-18', 'Late log'),
    ).toBe(
      'Deepa rejected your hours shortfall of 18 Nov 2026: it stays a full day. Late log',
    );
  });

  it('drops an empty note', () => {
    expect(
      shortfallDecidedMessage('Deepa', 'APPROVED', '2026-11-18', ''),
    ).not.toContain('. ');
  });
});

describe('canDecideShortfall', () => {
  it('lets the Owner decide anyone, their own included', () => {
    expect(
      canDecideShortfall(as('BOSS'), { id: PERSON, reportsToId: null }),
    ).toBe(true);
    expect(canDecideShortfall(as('BOSS'), { id: ME, reportsToId: null })).toBe(
      true,
    );
  });

  it('lets a manager decide a direct report only', () => {
    expect(
      canDecideShortfall(as('MANAGER'), { id: PERSON, reportsToId: ME }),
    ).toBe(true);
    expect(
      canDecideShortfall(as('MANAGER'), { id: PERSON, reportsToId: 'other' }),
    ).toBe(false);
  });

  it('never lets a non-Owner decide their own, even when they report to themselves', () => {
    expect(canDecideShortfall(as('MANAGER'), { id: ME, reportsToId: ME })).toBe(
      false,
    );
  });

  it('refuses a person with no manager', () => {
    expect(
      canDecideShortfall(as('MANAGER'), { id: PERSON, reportsToId: null }),
    ).toBe(false);
  });

  it('checks the reporting line only, so a TL a person reports to may decide', () => {
    expect(canDecideShortfall(as('TL'), { id: PERSON, reportsToId: ME })).toBe(
      true,
    );
  });
});

describe('toShortfallResponse', () => {
  it('marks APPROVED as a half day and never decidable', () => {
    const out = toShortfallResponse(
      as('BOSS'),
      row({ status: 'APPROVED', decidedAt: NOW, note: 'ok' }),
    );
    expect(out).toMatchObject({
      countsAsHalfDay: true,
      canDecide: false,
      decidedAt: NOW.toISOString(),
      note: 'ok',
      day: '2026-11-18',
      targetMinutes: 480,
      shortMinutes: 180,
      person: { id: PERSON, name: 'Deepa', role: 'RECRUITER' },
    });
  });

  it('marks REJECTED as neither', () => {
    const out = toShortfallResponse(as('BOSS'), row({ status: 'REJECTED' }));
    expect(out.countsAsHalfDay).toBe(false);
    expect(out.canDecide).toBe(false);
  });

  it('lets a deciding caller decide a PENDING row, and nobody else', () => {
    const pending = row();
    expect(toShortfallResponse(as('MANAGER'), pending).canDecide).toBe(true);
    expect(toShortfallResponse(as('MANAGER', 'other'), pending).canDecide).toBe(
      false,
    );
    expect(
      toShortfallResponse(as('RECRUITER', PERSON), pending).canDecide,
    ).toBe(false);
  });

  it('passes a null decidedAt and note through', () => {
    const out = toShortfallResponse(as('BOSS'), row());
    expect(out.decidedAt).toBeNull();
    expect(out.note).toBeNull();
  });
});

describe('ShortfallsService', () => {
  const findFirst = vi.fn();
  const findFirstOrThrow = vi.fn();
  const findMany = vi.fn();
  const count = vi.fn();
  const updateMany = vi.fn();
  const tx = { attendanceShortfall: { updateMany } };
  const prisma = {
    attendanceShortfall: { findFirst, findFirstOrThrow, findMany, count },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const service = new ShortfallsService(prisma as unknown as PrismaService);

  beforeEach(() => {
    prisma.$transaction.mockClear();
    for (const fn of [
      findFirst,
      findFirstOrThrow,
      findMany,
      count,
      updateMany,
      vi.mocked(createNotifications),
    ]) {
      fn.mockReset();
    }
  });

  describe('list', () => {
    it('reads one page in the attendance scope, newest first, with the same where for the count', async () => {
      const caller = as('MANAGER');
      findMany.mockResolvedValue([row()]);
      count.mockResolvedValue(21);
      const page = await service.list(caller, {
        page: 2,
        pageSize: 10,
        status: 'PENDING',
      });
      const where = {
        AND: [
          { attendanceDay: attendanceScope(caller) },
          { status: 'PENDING' },
        ],
      };
      expect(findMany).toHaveBeenCalledWith({
        where,
        select: SHORTFALL_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      });
      expect(count).toHaveBeenCalledWith({ where });
      expect(page).toMatchObject({ total: 21, page: 2, pageSize: 10 });
      expect(page.items).toHaveLength(1);
    });

    it('adds no status filter when none is given, and returns an empty page past the end', async () => {
      const caller = as('BOSS');
      findMany.mockResolvedValue([]);
      count.mockResolvedValue(3);
      const page = await service.list(caller, { page: 9, pageSize: 20 });
      expect(findMany.mock.calls[0]?.[0].where).toEqual({
        AND: [{ attendanceDay: attendanceScope(caller) }, {}],
      });
      expect(page).toEqual({ items: [], total: 3, page: 9, pageSize: 20 });
    });
  });

  describe('decide', () => {
    it('answers 404 outside the attendance scope and writes nothing', async () => {
      const caller = as('MANAGER');
      findFirst.mockResolvedValue(null);
      await expect(
        service.decide(caller, SHORTFALL, 'APPROVED', null, NOW),
      ).rejects.toThrow(new NotFoundException('This shortfall was not found.'));
      expect(findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id: SHORTFALL }, { attendanceDay: attendanceScope(caller) }],
        },
        select: SHORTFALL_SELECT,
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each<[string, Role, string]>([
      ['a Recruiter viewing their own row', 'RECRUITER', PERSON],
      ['a TL viewing a peer row', 'TL', 'peer'],
    ])('answers 403 for %s', async (_name, role, id) => {
      findFirst.mockResolvedValue(row());
      await expect(
        service.decide(as(role, id), SHORTFALL, 'APPROVED', null, NOW),
      ).rejects.toThrow(
        new ForbiddenException(
          'Only their manager or the Owner can approve or reject this shortfall.',
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('approves a pending shortfall, stamps the decider and tells the person', async () => {
      findFirst.mockResolvedValue(row());
      updateMany.mockResolvedValue({ count: 1 });
      findFirstOrThrow.mockResolvedValue(
        row({ status: 'APPROVED', decidedAt: NOW, note: 'ok' }),
      );
      const out = await service.decide(
        as('MANAGER'),
        SHORTFALL,
        'APPROVED',
        'ok',
        NOW,
      );
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: SHORTFALL, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          decidedById: ME,
          decidedAt: NOW,
          note: 'ok',
        },
      });
      expect(createNotifications).toHaveBeenCalledWith(tx, [
        {
          userId: PERSON,
          kind: 'SHORTFALL_DECIDED',
          message:
            'Deepa Manager approved your hours shortfall of 18 Nov 2026: it counts as a half day. ok',
        },
      ]);
      expect(findFirstOrThrow).toHaveBeenCalledWith({
        where: { id: SHORTFALL },
        select: SHORTFALL_SELECT,
      });
      expect(out).toMatchObject({ status: 'APPROVED', countsAsHalfDay: true });
    });

    it('stores a null note and words the rejection as a full day', async () => {
      findFirst.mockResolvedValue(row());
      updateMany.mockResolvedValue({ count: 1 });
      findFirstOrThrow.mockResolvedValue(row({ status: 'REJECTED' }));
      await service.decide(as('MANAGER'), SHORTFALL, 'REJECTED', null, NOW);
      expect(updateMany.mock.calls[0]?.[0].data.note).toBeNull();
      const message =
        vi.mocked(createNotifications).mock.calls[0]?.[1][0]?.message;
      expect(message).toContain('it stays a full day');
    });

    it('answers 409 to the second decider and sends no notice', async () => {
      findFirst.mockResolvedValue(row());
      updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.decide(as('MANAGER'), SHORTFALL, 'APPROVED', null, NOW),
      ).rejects.toThrow(
        new ConflictException('This shortfall has already been decided.'),
      );
      expect(createNotifications).not.toHaveBeenCalled();
      expect(findFirstOrThrow).not.toHaveBeenCalled();
    });

    it('sends no notice when the Owner decides their own shortfall', async () => {
      findFirst.mockResolvedValue(
        row({ person: { id: ME, role: 'BOSS', reportsToId: null } }),
      );
      updateMany.mockResolvedValue({ count: 1 });
      findFirstOrThrow.mockResolvedValue(row({ status: 'APPROVED' }));
      await service.decide(as('BOSS'), SHORTFALL, 'APPROVED', null, NOW);
      expect(updateMany).toHaveBeenCalledOnce();
      expect(createNotifications).not.toHaveBeenCalled();
    });
  });
});
