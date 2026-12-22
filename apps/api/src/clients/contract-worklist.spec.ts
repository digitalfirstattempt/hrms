import { describe, expect, it, vi } from 'vitest';
import { addDays, toDbDate } from '../common/date-only.js';
import { renewalOpenWhere } from './agreement-expiry.js';
import {
  clientEndsWhere,
  contractEnd,
  contractsEnding,
  contractsToRenew,
  countContractsToRenew,
} from './contract-worklist.js';

const TODAY = '2026-12-06';
const WINDOW = 7;
const MANAGER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'MANAGER' as const,
  reportsToId: null,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const inDays = (days: number) => toDbDate(addDays(TODAY, days));
type Client = Parameters<typeof contractEnd>[0];
type Agreement = Client['agreements'][number];
const agreement = (
  days: number | null,
  over: Partial<Agreement> = {},
): Agreement => ({
  status: 'ACTIVE',
  expiresOn: days === null ? null : inDays(days),
  renewalStatus: null,
  ...over,
});
const client = (days: number | null, over: Partial<Client> = {}): Client => ({
  status: 'ACTIVE',
  archivedAt: null,
  contractEndsOn: days === null ? null : inDays(days),
  agreements: [],
  ...over,
});
const end = (c: Client) => contractEnd(c, TODAY, WINDOW);

describe('contractEnd (T-2507)', () => {
  it.each([
    [0, 0],
    [7, 7],
  ])('answers the client date %i days away', (days, daysLeft) => {
    expect(end(client(days))).toEqual({ daysLeft, from: 'CLIENT' });
  });

  it.each([null, 8, -1])('is null for a client date of %j days', (days) => {
    expect(end(client(days))).toBeNull();
  });

  it('puts an open agreement in the window before the client date', () => {
    expect(end(client(2, { agreements: [agreement(5)] }))).toEqual({
      daysLeft: 5,
      from: 'AGREEMENT',
    });
  });

  it('answers an agreement past its end with a negative day, the soonest first', () => {
    expect(
      end(client(null, { agreements: [agreement(3), agreement(-4)] })),
    ).toEqual({ daysLeft: -4, from: 'AGREEMENT' });
  });

  it('counts an agreement renewed once and ending again', () => {
    expect(
      end(
        client(null, {
          agreements: [agreement(1, { renewalStatus: 'RENEWED' })],
        }),
      ),
    ).toEqual({ daysLeft: 1, from: 'AGREEMENT' });
  });

  it.each(['NOT_RENEWING', 'LAPSED'] as const)(
    'has nothing to decide once the agreement in the window is %s',
    (renewalStatus) => {
      expect(
        end(client(3, { agreements: [agreement(3, { renewalStatus })] })),
      ).toBeNull();
    },
  );

  it.each([
    ['ends after the window', agreement(8)],
    ['has no expiry', agreement(null)],
    ['is terminated', agreement(1, { status: 'TERMINATED' })],
  ])('falls back to the client date when the agreement %s', (_name, a) => {
    expect(end(client(3, { agreements: [a] }))).toEqual({
      daysLeft: 3,
      from: 'CLIENT',
    });
  });

  it.each([{ status: 'CLOSED' as const }, { archivedAt: new Date() }])(
    'is null for %j, agreement or not',
    (over) => {
      expect(
        end(client(3, { ...over, agreements: [agreement(1)] })),
      ).toBeNull();
    },
  );
});

const named = (id: string, code: number) => ({ id, code, name: `Deepa ${id}` });

function setup(
  agreements: { id: string; days: number }[],
  clients: { id: string; days: number }[],
) {
  const db = {
    clientAgreement: {
      count: vi.fn().mockResolvedValue(agreements.length),
      findMany: vi.fn(({ take }: { take: number }) =>
        Promise.resolve(
          agreements.slice(0, take).map((a, i) => ({
            id: a.id,
            title: `MSA ${a.id}`,
            expiresOn: inDays(a.days),
            client: named(`of-${a.id}`, i),
          })),
        ),
      ),
    },
    client: {
      count: vi.fn().mockResolvedValue(clients.length),
      findMany: vi.fn(({ take }: { take: number }) =>
        Promise.resolve(
          clients.slice(0, take).map((c, i) => ({
            ...named(c.id, 100 + i),
            contractEndsOn: inDays(c.days),
          })),
        ),
      ),
    },
  };
  return { db, tx: db as unknown as Parameters<typeof contractsToRenew>[0] };
}
const input = { today: TODAY, alertDays: WINDOW };

describe('contractsToRenew', () => {
  const agreements = [
    { id: 'a1', days: -3 },
    { id: 'a2', days: 4 },
    { id: 'a3', days: 6 },
  ];
  const clients = [
    { id: 'c1', days: 1 },
    { id: 'c2', days: 4 },
  ];
  const idsOf = async (page: number, pageSize: number) => {
    const { tx } = setup(agreements, clients);
    const out = await contractsToRenew(tx, MANAGER, input, { page, pageSize });
    expect(out.total).toBe(5);
    return out.items.map((i) => i.agreement?.id ?? i.client.id);
  };

  it('merges both sources by end day, an agreement first on the same day', async () => {
    expect(await idsOf(1, 20)).toEqual(['a1', 'c1', 'a2', 'c2', 'a3']);
  });

  it('pages without a gap or a repeat, and past the end is empty', async () => {
    expect(await idsOf(1, 2)).toEqual(['a1', 'c1']);
    expect(await idsOf(2, 2)).toEqual(['a2', 'c2']);
    expect(await idsOf(3, 2)).toEqual(['a3']);
    expect(await idsOf(4, 2)).toEqual([]);
  });

  it('reads only live rows of the caller scope, and counts the same rows', async () => {
    const { db, tx } = setup(agreements, clients);
    await contractsToRenew(tx, MANAGER, input, { page: 1, pageSize: 20 });
    const agreementWhere = db.clientAgreement.findMany.mock.calls[0]![0];
    expect(agreementWhere).toMatchObject({
      where: {
        AND: [
          { client: { managerId: MANAGER.id } },
          renewalOpenWhere(TODAY, WINDOW),
        ],
      },
    });
    const clientArgs = db.client.findMany.mock.calls[0]![0];
    expect(clientArgs).toMatchObject({
      where: {
        AND: [{ managerId: MANAGER.id }, clientEndsWhere(TODAY, WINDOW)],
      },
    });
    expect(db.clientAgreement.count).toHaveBeenCalledWith({
      where: (agreementWhere as unknown as { where: unknown }).where,
    });
    expect(db.client.count).toHaveBeenCalledWith({
      where: (clientArgs as unknown as { where: unknown }).where,
    });
  });

  it('narrows both sources by client and search', async () => {
    const { db, tx } = setup([], []);
    await countContractsToRenew(tx, MANAGER, {
      ...input,
      clientId: 'c9',
      q: 'deepa',
    });
    const contains = { contains: 'deepa', mode: 'insensitive' };
    expect(
      db.clientAgreement.count.mock.calls[0]![0].where.AND.slice(2),
    ).toEqual([
      { clientId: 'c9' },
      { OR: [{ title: contains }, { client: { name: contains } }] },
    ]);
    expect(db.client.count.mock.calls[0]![0].where.AND.slice(2)).toEqual([
      { id: 'c9' },
      { name: contains },
    ]);
  });
});

describe('contractsEnding', () => {
  it('lists the five soonest of the same rows with their total', async () => {
    const { tx } = setup(
      [1, 2, 3].map((days) => ({ id: `a${days}`, days })),
      [0, 5, 6].map((days) => ({ id: `c${days}`, days })),
    );
    const out = await contractsEnding(tx, MANAGER, TODAY, WINDOW);
    expect(out).toMatchObject({ withinDays: 7, total: 6 });
    expect(out.items).toHaveLength(5);
    expect(out.items[0]).toEqual({
      id: 'c0',
      code: 100,
      name: 'Deepa c0',
      agreement: null,
      contractEndsOn: TODAY,
      daysLeft: 0,
    });
    expect(out.items[1]).toMatchObject({
      id: 'of-a1',
      agreement: { id: 'a1', title: 'MSA a1' },
      daysLeft: 1,
    });
  });
});

describe('clientEndsWhere', () => {
  it('leaves out a client whose agreement answers for the window', () => {
    expect(clientEndsWhere(TODAY, WINDOW)).toEqual({
      archivedAt: null,
      status: { not: 'CLOSED' },
      contractEndsOn: { gte: inDays(0), lte: inDays(7) },
      agreements: {
        none: {
          archivedAt: null,
          status: { not: 'TERMINATED' },
          expiresOn: { lte: inDays(7) },
        },
      },
    });
  });
});
