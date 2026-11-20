import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../generated/prisma/client.js';
import {
  coveredProspectWhere,
  leadNoticeRows,
  moveLeadsToCover,
  returnLeadsFromCover,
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
