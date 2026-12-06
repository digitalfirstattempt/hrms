import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import {
  coveredProspectWhere,
  leadNoticeRows,
  moveLeadsToCover,
  recordRoutedMove,
  returnLeadsFromCover,
  routingCover,
  type LeadCover,
} from './client-cover-leads.js';

const cover: LeadCover = {
  id: 'cov-1',
  agencyId: 'agy-1',
  clientId: 'cli-1',
  fromUser: { id: 'away', name: 'Deepa Away' },
  toUser: { id: 'cover', name: 'Deepa Cover' },
  endsOn: new Date('2026-11-25T00:00:00.000Z'),
  createdById: 'boss',
};

/** A transaction stub with the delegates the lead moves and `createNotifications` use. */
function txWith(parts: {
  prospects: { id: string; inquiryId?: string | null }[];
  inquiries: { id: string }[];
  moves?: { prospectId: string; inquiryId: string | null }[];
}) {
  const tx = {
    clientProspect: {
      updateManyAndReturn: vi.fn().mockResolvedValue(parts.prospects),
    },
    clientInquiry: {
      updateManyAndReturn: vi.fn().mockResolvedValue(parts.inquiries),
    },
    clientLeadCoverMove: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue(parts.moves ?? []),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'away',
          agencyId: 'agy-1',
          name: 'Deepa Away',
          role: 'MANAGER',
          archivedAt: null,
          mutedNotificationKinds: [],
        },
        {
          id: 'cover',
          agencyId: 'agy-1',
          name: 'Deepa Cover',
          role: 'MANAGER',
          archivedAt: null,
          mutedNotificationKinds: [],
        },
      ]),
    },
    platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 2 }) },
    notificationEmail: { createMany: vi.fn() },
  };
  return { tx, db: tx as unknown as Prisma.TransactionClient };
}

describe('coveredProspectWhere (T-2156)', () => {
  it('takes live open prospects of the person that are not a client, source-routed or about the covered client', () => {
    expect(coveredProspectWhere(cover, 'away')).toEqual({
      agencyId: 'agy-1',
      ownerId: 'away',
      archivedAt: null,
      clientId: null,
      stage: { notIn: ['WON', 'LOST'] },
      OR: [
        { inquiryId: null },
        { inquiry: { clientId: null } },
        { inquiry: { clientId: 'cli-1' } },
      ],
    });
  });
});

describe('leadNoticeRows (T-2156)', () => {
  it('tells both people once per moment, and nobody when nothing moved', () => {
    expect(leadNoticeRows(cover, 'started', 0)).toEqual([]);
    const started = leadNoticeRows(cover, 'started', 2);
    expect(started.map((r) => [r.userId, r.kind, r.documentKey])).toEqual([
      ['cover', 'CLIENT_INQUIRY_ROUTED', 'client-cover:cov-1:leads-started'],
      ['away', 'CLIENT_INQUIRY_ROUTED', 'client-cover:cov-1:leads-started'],
    ]);
    expect(started[0]?.message).toBe(
      'While you cover Deepa Away, 2 open client prospects and their inquiries are yours until 25 Nov 2026.',
    );
    const ended = leadNoticeRows(cover, 'ended', 1);
    expect(ended.map((r) => r.userId)).toEqual(['away', 'cover']);
    expect(ended[0]?.message).toBe(
      'The cover by Deepa Cover has ended: 1 open client prospect and their inquiries are back with you.',
    );
  });
});

describe('moveLeadsToCover (T-2156)', () => {
  it('moves the prospects, only the inquiries routed to the away person, and logs one row per prospect', async () => {
    const { tx, db } = txWith({
      prospects: [
        { id: 'p1', inquiryId: 'i1' },
        { id: 'p2', inquiryId: 'i2' },
        { id: 'p3', inquiryId: null },
      ],
      inquiries: [{ id: 'i1' }],
    });
    expect(await moveLeadsToCover(db, cover)).toBe(3);
    expect(tx.clientProspect.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({ data: { ownerId: 'cover' } }),
    );
    expect(tx.clientInquiry.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['i1', 'i2'] }, assigneeId: 'away' },
        data: { assigneeId: 'cover' },
      }),
    );
    const rows = tx.clientLeadCoverMove.createMany.mock.calls[0]?.[0].data;
    expect(
      rows.map((r: { prospectId: string; inquiryId: string | null }) => [
        r.prospectId,
        r.inquiryId,
      ]),
    ).toEqual([
      ['p1', 'i1'],
      ['p2', null],
      ['p3', null],
    ]);
    expect(rows[0]).toMatchObject({
      fromUserId: 'away',
      toUserId: 'cover',
      changedById: 'boss',
    });
    expect(tx.notification.createMany).toHaveBeenCalledTimes(1);
  });

  it('writes nothing and tells nobody when the person has no open prospect', async () => {
    const { tx, db } = txWith({ prospects: [], inquiries: [] });
    expect(await moveLeadsToCover(db, cover)).toBe(0);
    expect(tx.clientInquiry.updateManyAndReturn).not.toHaveBeenCalled();
    expect(tx.clientLeadCoverMove.createMany).not.toHaveBeenCalled();
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });
});

describe('returnLeadsFromCover (T-2156)', () => {
  it('hands back only what is still with the covering person, and logs the way back', async () => {
    const { tx, db } = txWith({
      moves: [
        { prospectId: 'p1', inquiryId: 'i1' },
        { prospectId: 'p2', inquiryId: 'i2' },
      ],
      prospects: [{ id: 'p1' }],
      inquiries: [{ id: 'i1' }],
    });
    expect(await returnLeadsFromCover(db, cover, true)).toBe(1);
    expect(tx.clientProspect.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: ['p1', 'p2'] },
          ownerId: 'cover',
          archivedAt: null,
          clientId: null,
          stage: { notIn: ['WON', 'LOST'] },
        },
        data: { ownerId: 'away' },
      }),
    );
    expect(tx.clientInquiry.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['i1'] }, assigneeId: 'cover' },
      }),
    );
    expect(tx.clientLeadCoverMove.createMany).toHaveBeenCalledWith({
      data: [
        {
          coverId: 'cov-1',
          prospectId: 'p1',
          inquiryId: 'i1',
          back: true,
          fromUserId: 'cover',
          toUserId: 'away',
          changedById: 'boss',
        },
      ],
    });
  });

  it('leaves everything with the covering person when the covered person has left', async () => {
    const { tx, db } = txWith({
      moves: [{ prospectId: 'p1', inquiryId: null }],
      prospects: [{ id: 'p1' }],
      inquiries: [],
    });
    expect(await returnLeadsFromCover(db, cover, false)).toBe(0);
    expect(tx.clientLeadCoverMove.findMany).not.toHaveBeenCalled();
    expect(tx.clientProspect.updateManyAndReturn).not.toHaveBeenCalled();
  });
});

describe('returnLeadsFromCover edge cases (r2-06)', () => {
  it('returns 0 and touches nothing when the cover has no open move', async () => {
    const { tx, db } = txWith({ moves: [], prospects: [], inquiries: [] });
    expect(await returnLeadsFromCover(db, cover, true)).toBe(0);
    expect(tx.clientProspect.updateManyAndReturn).not.toHaveBeenCalled();
    expect(tx.clientLeadCoverMove.createMany).not.toHaveBeenCalled();
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('reads only the moves of this cover that were not already handed back', async () => {
    const { tx, db } = txWith({ moves: [], prospects: [], inquiries: [] });
    await returnLeadsFromCover(db, cover, true);
    expect(tx.clientLeadCoverMove.findMany).toHaveBeenCalledWith({
      where: { coverId: 'cov-1', back: false },
      select: { prospectId: true, inquiryId: true },
    });
  });

  it('writes nothing and tells nobody when no prospect is still with the covering person', async () => {
    const { tx, db } = txWith({
      moves: [
        { prospectId: 'p1', inquiryId: 'i1' },
        { prospectId: 'p2', inquiryId: null },
      ],
      prospects: [],
      inquiries: [],
    });
    expect(await returnLeadsFromCover(db, cover, true)).toBe(0);
    expect(tx.clientInquiry.updateManyAndReturn).not.toHaveBeenCalled();
    expect(tx.clientLeadCoverMove.createMany).not.toHaveBeenCalled();
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('logs the way back with no inquiry when the inquiry was reassigned meanwhile', async () => {
    const { tx, db } = txWith({
      moves: [{ prospectId: 'p1', inquiryId: 'i1' }],
      prospects: [{ id: 'p1' }],
      inquiries: [],
    });
    expect(await returnLeadsFromCover(db, cover, true)).toBe(1);
    expect(tx.clientLeadCoverMove.createMany).toHaveBeenCalledWith({
      data: [
        {
          coverId: 'cov-1',
          prospectId: 'p1',
          inquiryId: null,
          back: true,
          fromUserId: 'cover',
          toUserId: 'away',
          changedById: 'boss',
        },
      ],
    });
  });

  it('asks only for the inquiries of the prospects that went back and tells both people once', async () => {
    const { tx, db } = txWith({
      moves: [
        { prospectId: 'p1', inquiryId: 'i1' },
        { prospectId: 'p2', inquiryId: 'i2' },
      ],
      prospects: [{ id: 'p2' }],
      inquiries: [{ id: 'i2' }],
    });
    expect(await returnLeadsFromCover(db, cover, true)).toBe(1);
    expect(tx.clientInquiry.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['i2'] }, assigneeId: 'cover' },
      }),
    );
    const rows = tx.clientLeadCoverMove.createMany.mock.calls[0]?.[0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ prospectId: 'p2', inquiryId: 'i2' });
    const notices = tx.notification.createMany.mock.calls[0]?.[0].data;
    expect(notices.map((n: { documentKey: string }) => n.documentKey)).toEqual([
      'client-cover:cov-1:leads-ended',
      'client-cover:cov-1:leads-ended',
    ]);
  });
});

describe('leadNoticeRows ended (r2-06)', () => {
  it('tells nobody when nothing went back, and words both people once otherwise', () => {
    expect(leadNoticeRows(cover, 'ended', 0)).toEqual([]);
    const rows = leadNoticeRows(cover, 'ended', 3);
    expect(rows[1]?.message).toBe(
      'Your cover of Deepa Away has ended: 3 open client prospects went back to them.',
    );
  });
});

describe('routingCover (r2-06)', () => {
  const found = {
    id: 'cov-9',
    fromUserId: 'away',
    toUserId: 'cover',
    createdById: 'boss',
  };
  function routingTx(
    row: typeof found | null,
    locked: { status: string }[] = [{ status: 'ACTIVE' }],
  ) {
    const tx = {
      clientCover: { findFirst: vi.fn().mockResolvedValue(row) },
      $queryRaw: vi.fn().mockResolvedValue(locked),
    };
    return { tx, db: tx as unknown as Prisma.TransactionClient };
  }

  it('finds a running cover of that client, also one swapped to the assignee as its manager', async () => {
    const { tx, db } = routingTx(found);
    expect(await routingCover(db, 'agy-1', 'away', 'cli-1')).toEqual(found);
    expect(tx.clientCover.findFirst).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        client: { agencyId: 'agy-1' },
        toUser: { archivedAt: null },
        clientId: 'cli-1',
        OR: [
          { fromUserId: 'away' },
          { toUserId: 'away', client: { managerId: 'away' } },
        ],
      },
      orderBy: [{ startsOn: 'asc' }, { id: 'asc' }],
      select: { id: true, fromUserId: true, toUserId: true, createdById: true },
    });
  });

  it('follows the first-started cover of the person for a source-routed inquiry', async () => {
    const { tx, db } = routingTx(found);
    await routingCover(db, 'agy-1', 'away', null);
    expect(tx.clientCover.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'ACTIVE',
          client: { agencyId: 'agy-1' },
          toUser: { archivedAt: null },
          fromUserId: 'away',
        },
        orderBy: [{ startsOn: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('is null and takes no lock when no cover is running', async () => {
    const { tx, db } = routingTx(null);
    expect(await routingCover(db, 'agy-1', 'away', 'cli-1')).toBeNull();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('locks the cover row by its id and keeps it while still active', async () => {
    const { tx, db } = routingTx(found, [{ status: 'ACTIVE' }]);
    expect(await routingCover(db, 'agy-1', 'away', 'cli-1')).toEqual(found);
    const [strings, ...values] = tx.$queryRaw.mock.calls[0] ?? [];
    expect(strings.join('?')).toContain('FOR UPDATE');
    expect(values).toEqual(['cov-9']);
  });

  it('drops a cover that ended while it was being locked', async () => {
    const { db } = routingTx(found, [{ status: 'ENDED' }]);
    expect(await routingCover(db, 'agy-1', 'away', 'cli-1')).toBeNull();
  });

  it('is null when the locking read finds no row', async () => {
    const { db } = routingTx(found, []);
    expect(await routingCover(db, 'agy-1', 'away', 'cli-1')).toBeNull();
  });
});

describe('recordRoutedMove (r2-06)', () => {
  it('writes one forward move row in the cover direction, by the cover creator', async () => {
    const create = vi.fn().mockResolvedValue({});
    const tx = { clientLeadCoverMove: { create } };
    await recordRoutedMove(
      tx as unknown as Prisma.TransactionClient,
      {
        id: 'cov-9',
        fromUserId: 'away',
        toUserId: 'cover',
        createdById: 'boss',
      },
      { prospectId: 'p1', inquiryId: 'i1' },
    );
    expect(create).toHaveBeenCalledWith({
      data: {
        coverId: 'cov-9',
        prospectId: 'p1',
        inquiryId: 'i1',
        fromUserId: 'away',
        toUserId: 'cover',
        changedById: 'boss',
      },
    });
  });
});

describe('moveLeadsToCover more cases (r2-06 round 2)', () => {
  it('moves a prospect with no inquiry alone: no inquiry is asked for and the move row has a null inquiry', async () => {
    const { tx, db } = txWith({
      prospects: [{ id: 'p1', inquiryId: null }],
      inquiries: [],
    });
    expect(await moveLeadsToCover(db, cover)).toBe(1);
    expect(tx.clientInquiry.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: { in: [] }, assigneeId: 'away' },
      data: { assigneeId: 'cover' },
      select: { id: true },
    });
    expect(tx.clientLeadCoverMove.createMany).toHaveBeenCalledWith({
      data: [
        {
          coverId: 'cov-1',
          prospectId: 'p1',
          inquiryId: null,
          fromUserId: 'away',
          toUserId: 'cover',
          changedById: 'boss',
        },
      ],
    });
  });

  it('keeps the prospect move but drops the inquiry link when the inquiry was reassigned meanwhile', async () => {
    const { tx, db } = txWith({
      prospects: [{ id: 'p1', inquiryId: 'i1' }],
      inquiries: [],
    });
    expect(await moveLeadsToCover(db, cover)).toBe(1);
    const rows = tx.clientLeadCoverMove.createMany.mock.calls[0]?.[0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ prospectId: 'p1', inquiryId: null });
  });

  it('selects the prospects with the scoped where of the covered person, in the cover agency', async () => {
    const { tx, db } = txWith({
      prospects: [{ id: 'p1', inquiryId: null }],
      inquiries: [],
    });
    await moveLeadsToCover(db, cover);
    expect(tx.clientProspect.updateManyAndReturn).toHaveBeenCalledWith({
      where: coveredProspectWhere(cover, 'away'),
      data: { ownerId: 'cover' },
      select: { id: true, inquiryId: true },
    });
    expect(coveredProspectWhere(cover, 'away')).toMatchObject({
      agencyId: 'agy-1',
      archivedAt: null,
      clientId: null,
    });
  });

  it('tells both people once, keyed by the moment, with the singular wording', async () => {
    const { tx, db } = txWith({
      prospects: [{ id: 'p1', inquiryId: null }],
      inquiries: [],
    });
    await moveLeadsToCover(db, cover);
    const rows = tx.notification.createMany.mock.calls[0]?.[0].data;
    expect(rows).toHaveLength(2);
    expect(rows.map((r: { documentKey: string }) => r.documentKey)).toEqual([
      'client-cover:cov-1:leads-started',
      'client-cover:cov-1:leads-started',
    ]);
    expect(tx.notification.createMany.mock.calls[0]?.[0].skipDuplicates).toBe(
      true,
    );
  });
});

describe('leadNoticeRows wording (r2-06 round 2)', () => {
  it('uses the singular for one prospect and the plural from two, when the cover starts', () => {
    const one = leadNoticeRows(cover, 'started', 1);
    expect(one[0]?.message).toBe(
      'While you cover Deepa Away, 1 open client prospect and their inquiries are yours until 25 Nov 2026.',
    );
    expect(one[1]?.message).toBe(
      'Deepa Cover has 1 open client prospect of yours and their inquiries until 25 Nov 2026.',
    );
    const two = leadNoticeRows(cover, 'started', 2);
    expect(two[1]?.message).toContain('2 open client prospects of yours');
  });

  it('uses the singular for one prospect when the cover ends', () => {
    const rows = leadNoticeRows(cover, 'ended', 1);
    expect(rows[0]?.message).toContain('1 open client prospect and their');
    expect(rows[0]?.message).not.toContain('prospects');
    expect(rows[1]?.message).toBe(
      'Your cover of Deepa Away has ended: 1 open client prospect went back to them.',
    );
  });

  it('names the end day by its India calendar date, not the UTC day before', () => {
    const rows = leadNoticeRows(
      { ...cover, endsOn: new Date('2026-12-31T00:00:00.000Z') },
      'started',
      1,
    );
    expect(rows[0]?.message).toContain('until 31 Dec 2026.');
  });
});

describe('returnLeadsFromCover more cases (r2-06 round 2)', () => {
  it('counts only the prospects that came back when the covering person won one meanwhile', async () => {
    const { tx, db } = txWith({
      moves: [
        { prospectId: 'p1', inquiryId: null },
        { prospectId: 'p2', inquiryId: null },
        { prospectId: 'p3', inquiryId: null },
      ],
      prospects: [{ id: 'p1' }, { id: 'p3' }],
      inquiries: [],
    });
    expect(await returnLeadsFromCover(db, cover, true)).toBe(2);
    const rows = tx.clientLeadCoverMove.createMany.mock.calls[0]?.[0].data;
    expect(rows.map((r: { prospectId: string }) => r.prospectId)).toEqual([
      'p1',
      'p3',
    ]);
    expect(rows.every((r: { back: boolean }) => r.back)).toBe(true);
  });

  it('asks for no inquiry when none of the returned prospects had one', async () => {
    const { tx, db } = txWith({
      moves: [{ prospectId: 'p1', inquiryId: null }],
      prospects: [{ id: 'p1' }],
      inquiries: [],
    });
    await returnLeadsFromCover(db, cover, true);
    expect(tx.clientInquiry.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [] }, assigneeId: 'cover' },
      }),
    );
  });
});

describe('routingCover more cases (r2-06 round 2)', () => {
  const found = {
    id: 'cov-9',
    fromUserId: 'm2',
    toUserId: 'cover',
    createdById: 'boss',
  };
  function routingTx(row: typeof found | null) {
    const tx = {
      clientCover: { findFirst: vi.fn().mockResolvedValue(row) },
      $queryRaw: vi.fn().mockResolvedValue([{ status: 'ACTIVE' }]),
    };
    return { tx, db: tx as unknown as Prisma.TransactionClient };
  }

  it('matches only covers of that client in the agency, with an active covering person', async () => {
    const { tx, db } = routingTx(found);
    await routingCover(db, 'agy-1', 'm2', 'c1');
    const where = tx.clientCover.findFirst.mock.calls[0]?.[0].where;
    expect(where).toMatchObject({
      status: 'ACTIVE',
      client: { agencyId: 'agy-1' },
      toUser: { archivedAt: null },
      clientId: 'c1',
      OR: [
        { fromUserId: 'm2' },
        { toUserId: 'm2', client: { managerId: 'm2' } },
      ],
    });
  });

  it('takes no clientId term and no OR for a source-routed inquiry', async () => {
    const { tx, db } = routingTx(found);
    await routingCover(db, 'agy-1', 'm2', null);
    const where = tx.clientCover.findFirst.mock.calls[0]?.[0].where;
    expect(where).not.toHaveProperty('clientId');
    expect(where).not.toHaveProperty('OR');
    expect(where.fromUserId).toBe('m2');
  });
});
