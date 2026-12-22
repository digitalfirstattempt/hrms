import { describe, expect, it, vi } from 'vitest';
import { billingTermsFor } from './billing-terms.js';

const DAY = '2026-12-15';
const fee = (over: Record<string, unknown> = {}) => ({
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  feeRules: null,
  ...over,
});
const client = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  serviceType: 'RECRUITMENT',
  feeCtcBasis: null,
  commercialModel: 'FLAT',
  ...fee({ feePaise: 500000 }),
  ...over,
});
const agreement = (clientId: string, over: Record<string, unknown> = {}) => ({
  id: `ag-${clientId}`,
  title: 'Deepa MSA',
  clientId,
  serviceType: 'RECRUITMENT',
  effectiveOn: new Date('2026-04-01T00:00:00Z'),
  commercialModel: 'PERCENT_OF_CTC',
  ...fee({ feeBasisPoints: 1000 }),
  ...over,
});

function setup(rows: {
  clients: unknown[];
  agreements?: unknown[];
  revisions?: unknown[];
}) {
  const db = {
    client: { findMany: vi.fn().mockResolvedValue(rows.clients) },
    clientAgreement: {
      findMany: vi.fn().mockResolvedValue(rows.agreements ?? []),
    },
    clientFeeRevision: {
      findMany: vi.fn().mockResolvedValue(rows.revisions ?? []),
    },
  };
  return { db, tx: db as unknown as Parameters<typeof billingTermsFor>[0] };
}

describe('billingTermsFor (T-2507)', () => {
  it('reads nothing for no clients, and each client once', async () => {
    const none = setup({ clients: [] });
    expect((await billingTermsFor(none.tx, [], DAY)).size).toBe(0);
    expect(none.db.client.findMany).not.toHaveBeenCalled();
    const { db, tx } = setup({ clients: [client('a')] });
    await billingTermsFor(tx, ['a', 'a'], DAY);
    expect(db.client.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['a'] } } }),
    );
  });

  it('answers the client row with its basis when nothing overrides it', async () => {
    const { tx } = setup({
      clients: [client('a', { feeCtcBasis: 'MONTHLY_CTC' })],
    });
    expect((await billingTermsFor(tx, ['a'], DAY)).get('a')).toMatchObject({
      model: 'FLAT',
      feePaise: 500000,
      feeCtcBasis: 'MONTHLY_CTC',
      agreement: null,
    });
  });

  it('puts the approved revision in force before the row', async () => {
    const { db, tx } = setup({
      clients: [client('a')],
      revisions: [
        { clientId: 'a', model: 'FLAT', ...fee({ feePaise: 700000 }) },
      ],
    });
    expect((await billingTermsFor(tx, ['a'], DAY)).get('a')?.feePaise).toBe(
      700000,
    );
    expect(db.clientFeeRevision.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clientId: { in: ['a'] },
          status: 'APPROVED',
          effectiveFrom: { lte: new Date('2026-12-15T00:00:00.000Z') },
        },
        distinct: ['clientId'],
      }),
    );
  });

  it('puts the active agreement first, keeps the client basis and names the agreement', async () => {
    const { tx } = setup({
      clients: [client('a', { feeCtcBasis: 'TAKE_HOME' }), client('b')],
      revisions: [
        { clientId: 'a', model: 'FLAT', ...fee({ feePaise: 700000 }) },
      ],
      agreements: [
        agreement('a'),
        agreement('a', { id: 'older', feeBasisPoints: 500 }),
      ],
    });
    const out = await billingTermsFor(tx, ['a', 'b'], DAY);
    expect(out.get('a')).toMatchObject({
      model: 'PERCENT_OF_CTC',
      feeBasisPoints: 1000,
      feeCtcBasis: 'TAKE_HOME',
      agreement: { id: 'ag-a', title: 'Deepa MSA' },
    });
    expect(out.get('b')?.agreement).toBeNull();
  });

  it('ignores an agreement of the other service', async () => {
    const { tx } = setup({
      clients: [client('a')],
      agreements: [agreement('a', { serviceType: 'PAYROLL_STAFFING' })],
    });
    expect(
      (await billingTermsFor(tx, ['a'], DAY)).get('a')?.agreement,
    ).toBeNull();
  });

  it.each([
    ['PER_HEAD', 'staff'],
    ['FLAT', 'hire'],
  ])(
    'reads for a client with both services and own model %s the %s agreement',
    async (commercialModel, id) => {
      const { tx } = setup({
        clients: [client('a', { serviceType: 'BOTH', commercialModel })],
        agreements: [
          agreement('a', { id: 'hire' }),
          agreement('a', {
            id: 'staff',
            serviceType: 'PAYROLL_STAFFING',
            commercialModel: 'PER_HEAD',
          }),
        ],
      });
      expect(
        (await billingTermsFor(tx, ['a'], DAY)).get('a')?.agreement?.id,
      ).toBe(id);
    },
  );
});
