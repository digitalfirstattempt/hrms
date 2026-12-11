import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyActivity } from './activity-notice.js';

const created = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
}));
vi.mock('./create-notifications.js', () => ({
  createNotifications: vi.fn((_db: unknown, rows: Record<string, unknown>[]) => {
    created.rows = rows;
    return Promise.resolve(rows.length);
  }),
}));

const ACTOR = { id: 'actor', agencyId: 'agency-1' };

function build(audience: string[]) {
  const findMany = vi.fn().mockResolvedValue(audience.map((id) => ({ id })));
  const findUniqueOrThrow = vi.fn().mockResolvedValue({ name: 'Tina' });
  const tx = { user: { findMany, findUniqueOrThrow } } as never;
  return { tx, findMany, findUniqueOrThrow };
}

beforeEach(() => {
  created.rows = [];
});

describe('notifyActivity (T-2452)', () => {
  it('tells the named people and the Owners, in the actor agency, never the actor or an archived person', async () => {
    const { tx, findMany } = build(['owner', 'manager']);
    await expect(
      notifyActivity(tx, ACTOR, {
        kind: 'CLIENT_CREATED',
        message: (by) => `${by} added the client Acme.`,
        userIds: ['manager', 'manager', null, undefined],
      }),
    ).resolves.toBe(2);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { OR: [{ id: { in: ['manager'] } }, { role: 'BOSS' }] },
          {
            agencyId: 'agency-1',
            archivedAt: null,
            id: { not: 'actor' },
          },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 5001,
    });
  });

  it("words the sentence with the actor's name, one row per person, stamped with the client", async () => {
    const { tx, findUniqueOrThrow } = build(['owner', 'manager']);
    await notifyActivity(tx, ACTOR, {
      kind: 'CLIENT_CREATED',
      message: (by) => `${by} added the client Acme.`,
      userIds: ['manager'],
      clientId: 'c1',
    });
    expect(findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'actor' },
      select: { name: true },
    });
    expect(created.rows).toEqual([
      {
        userId: 'owner',
        kind: 'CLIENT_CREATED',
        message: 'Tina added the client Acme.',
        clientId: 'c1',
      },
      {
        userId: 'manager',
        kind: 'CLIENT_CREATED',
        message: 'Tina added the client Acme.',
        clientId: 'c1',
      },
    ]);
  });

  it('leaves out the client when there is none', async () => {
    const { tx } = build(['owner']);
    await notifyActivity(tx, ACTOR, {
      kind: 'EMPLOYEE_CREATED',
      message: () => 'x',
      userIds: [],
    });
    expect(created.rows[0]).not.toHaveProperty('clientId');
  });

  it('writes nothing and reads no name when nobody is left to tell', async () => {
    const { tx, findUniqueOrThrow } = build([]);
    await expect(
      notifyActivity(tx, ACTOR, {
        kind: 'EMPLOYEE_CREATED',
        message: () => 'x',
        userIds: [],
      }),
    ).resolves.toBe(0);
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
    expect(created.rows).toEqual([]);
  });
});
