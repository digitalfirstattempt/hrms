import type { Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { attendancePeopleScope } from '../common/data-scope.js';
import type { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ACTIVITY_WRITE_EVERY_MS,
  PresenceService,
} from './presence.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
const caller = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role,
});

/** India is UTC+05:30, so 04:15 UTC on the 13th is 09:45 there. */
const NOW = new Date('2026-10-13T04:15:00Z');
const TODAY = new Date('2026-10-13T00:00:00.000Z');

function setup(
  rows: object[] = [],
  upsert = vi.fn().mockResolvedValue({}),
  idleOf: Record<string, number> = {},
) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const prisma = {
    userPresence: { upsert },
    user: { findMany, count: vi.fn().mockResolvedValue(rows.length) },
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const settings = { get: vi.fn().mockResolvedValue(10) };
  const service = new PresenceService(
    prisma as unknown as PrismaService,
    settings as unknown as AppSettingsService,
    {
      rulesFor: vi.fn((_agency: string, people: { id: string }[]) =>
        Promise.resolve(
          new Map(
            people.map((p) => [
              p.id,
              { idleMinutes: { value: idleOf[p.id] ?? 10 } },
            ]),
          ),
        ),
      ),
    } as unknown as AttendanceRulesService,
  );
  return { service, prisma, findMany, upsert, settings };
}

const person = (over: object = {}) => ({
  id: OTHER,
  shiftStartMinute: null,
  shiftEndMinute: null,
  presence: { lastActiveAt: new Date(NOW.getTime() - 60_000) },
  attendanceDays: [{ day: TODAY, checkOutAt: null, breaks: [] }],
  ...over,
});

describe('PresenceService.touch (T-798)', () => {
  it('writes the first request and then at most one write per interval', async () => {
    const { service, upsert } = setup();
    await service.touch(ME, NOW);
    await service.touch(
      ME,
      new Date(NOW.getTime() + ACTIVITY_WRITE_EVERY_MS - 1),
    );
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledWith({
      where: { userId: ME },
      create: { userId: ME, lastActiveAt: NOW },
      update: { lastActiveAt: NOW },
      select: { id: true },
    });
    await service.touch(ME, new Date(NOW.getTime() + ACTIVITY_WRITE_EVERY_MS));
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it('keeps each person on their own clock', async () => {
    const { service, upsert } = setup();
    await service.touch(ME, NOW);
    await service.touch(OTHER, NOW);
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it('does not fail the request when the write fails, and tries again on the next one', async () => {
    const upsert = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue({});
    const { service } = setup([], upsert);
    await expect(service.touch(ME, NOW)).resolves.toBeUndefined();
    await service.touch(ME, new Date(NOW.getTime() + 1));
    expect(upsert).toHaveBeenCalledTimes(2);
  });
});

describe('PresenceService.touch eviction', () => {
  const size = (service: PresenceService) =>
    (service as unknown as { lastWrite: Map<string, number> }).lastWrite.size;

  it('forgets people idle for a full interval and keeps recent ones', async () => {
    const { service } = setup();
    await service.touch('a', NOW);
    await service.touch('b', new Date(NOW.getTime() + 20_000));
    expect(size(service)).toBe(2);
    // 'a' is now 30s old, 'b' 10s old: the sweep drops only 'a'.
    await service.touch('c', new Date(NOW.getTime() + ACTIVITY_WRITE_EVERY_MS));
    const map = (service as unknown as { lastWrite: Map<string, number> })
      .lastWrite;
    expect([...map.keys()].sort()).toEqual(['b', 'c']);
  });

  it('sweeps at most once per interval', async () => {
    const { service } = setup();
    await service.touch('a', NOW);
    await service.touch('b', new Date(NOW.getTime() + 1));
    // Inside the interval of the last sweep: nothing is removed even for old entries.
    await service.touch(
      'c',
      new Date(NOW.getTime() + ACTIVITY_WRITE_EVERY_MS - 1),
    );
    expect(size(service)).toBe(3);
  });

  it('a person dropped by the sweep is written again on their next request', async () => {
    const { service, upsert } = setup();
    await service.touch('a', NOW);
    await service.touch('b', new Date(NOW.getTime() + ACTIVITY_WRITE_EVERY_MS));
    await service.touch(
      'a',
      new Date(NOW.getTime() + ACTIVITY_WRITE_EVERY_MS + 1),
    );
    expect(upsert).toHaveBeenCalledTimes(3);
  });
});

describe('PresenceService.statuses', () => {
  it.each<Role>(['RECRUITER', 'ACCOUNTS'])(
    'gives a %s nothing and reads nothing',
    async (role) => {
      const { service, findMany } = setup();
      const map = await service.statuses(caller(role), [OTHER], NOW);
      expect(map.size).toBe(0);
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('reads only people in the lead scope, active ones', async () => {
    const { service, findMany } = setup([person()]);
    await service.statuses(caller('TL'), [OTHER], NOW);
    expect(findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { id: { in: [OTHER] } },
        attendancePeopleScope(caller('TL')),
        { archivedAt: null },
      ],
    });
  });

  it('derives the status per person from the open check-in, break and activity', async () => {
    const started = new Date(NOW.getTime() - 5 * 60_000);
    const { service } = setup([
      person({ id: 'online' }),
      person({
        id: 'idle',
        presence: { lastActiveAt: new Date(NOW.getTime() - 11 * 60_000) },
      }),
      person({
        id: 'break',
        attendanceDays: [
          { day: TODAY, checkOutAt: null, breaks: [{ startedAt: started }] },
        ],
      }),
      person({
        id: 'out',
        attendanceDays: [{ day: TODAY, checkOutAt: NOW, breaks: [] }],
      }),
      person({ id: 'absent', attendanceDays: [] }),
    ]);
    const map = await service.statuses(
      caller('BOSS'),
      ['online', 'idle', 'break', 'out', 'absent'],
      NOW,
    );
    expect([...map].map(([id, info]) => [id, info.status])).toEqual([
      ['online', 'ONLINE'],
      ['idle', 'IDLE'],
      ['break', 'ON_BREAK'],
      ['out', 'OFFLINE'],
      ['absent', 'OFFLINE'],
    ]);
    expect(map.get('break')?.breakStartedAt).toEqual(started);
    expect(map.get('online')?.breakStartedAt).toBeNull();
  });

  it("reads each person's own business day: an overnight shift after midnight is yesterday's row", async () => {
    const night = {
      shiftStartMinute: 22 * 60,
      shiftEndMinute: 6 * 60,
      attendanceDays: [
        {
          day: new Date('2026-10-12T00:00:00.000Z'),
          checkOutAt: null,
          breaks: [],
        },
      ],
    };
    const { service } = setup([person(night)]);
    // 04:15 UTC is 09:45 India: after the shift, so today's row (none) counts and they are offline.
    const after = await service.statuses(caller('BOSS'), [OTHER], NOW);
    expect(after.get(OTHER)?.status).toBe('OFFLINE');
    // 22:30 UTC on the 12th is 04:00 India on the 13th, inside the shift that began on the 12th.
    const inside = new Date('2026-10-12T22:30:00Z');
    const during = await setup([
      person({ ...night, presence: { lastActiveAt: inside } }),
    ]).service.statuses(caller('BOSS'), [OTHER], inside);
    expect(during.get(OTHER)?.status).toBe('ONLINE');
  });
});

describe('PresenceService.list', () => {
  it('scopes the page, orders by name and reports the idle threshold', async () => {
    const { service, findMany } = setup([person()]);
    const page = await service.list(
      caller('MANAGER'),
      { page: 1, pageSize: 25, q: 'dee' },
      NOW,
    );
    const args = findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({
      AND: [
        attendancePeopleScope(caller('MANAGER')),
        { archivedAt: null },
        { name: { contains: 'dee', mode: 'insensitive' } },
      ],
    });
    expect(args.orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
    expect(page).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 25,
      idleMinutes: 10,
    });
    expect(page.items[0]).toMatchObject({
      status: 'ONLINE',
      breakStartedAt: null,
    });
  });

  it("derives each person's status with their own scoped inactivity threshold (T-2331)", async () => {
    // Quiet for 3 minutes: Online under the agency's 10, Idle under a 2-minute department rule.
    const quiet = {
      presence: { lastActiveAt: new Date(NOW.getTime() - 3 * 60_000) },
    };
    const { service } = setup(
      [
        person({ ...quiet, id: OTHER, name: 'Deepa', role: 'RECRUITER' }),
        person({ ...quiet, id: ME, name: 'Asha', role: 'RECRUITER' }),
      ],
      undefined,
      { [OTHER]: 2 },
    );
    const page = await service.list(
      caller('MANAGER'),
      { page: 1, pageSize: 25 },
      NOW,
    );
    expect(page.idleMinutes).toBe(10);
    expect(page.items.map((i) => [i.status, i.idleMinutes])).toEqual([
      ['IDLE', 2],
      ['ONLINE', 10],
    ]);
  });
});
