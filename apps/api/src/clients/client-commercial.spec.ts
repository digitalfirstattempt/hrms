import type { CommercialTerms } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import type { SetClientCommercialDto } from './dto/set-client-commercial.dto.js';
import {
  applyTerms,
  normaliseTerms,
  recordSnapshot,
  rulesJson,
  sameTerms,
  termsOf,
  type TermsRow,
} from './client-commercial.js';

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const USER = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

const row = (over: Partial<TermsRow> = {}): TermsRow => ({
  commercialModel: 'FLAT',
  feePaise: 500000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  feeRules: null,
  ...over,
});

const terms = (over: Partial<CommercialTerms> = {}): CommercialTerms => ({
  model: 'FLAT',
  feePaise: 100000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
  ...over,
});

const dto = (over: Partial<SetClientCommercialDto>): SetClientCommercialDto =>
  ({ model: 'FLAT', ...over }) as SetClientCommercialDto;

describe('termsOf', () => {
  it('reads the model from commercialModel, and from model on a snapshot row', () => {
    const snapshot = row({ commercialModel: undefined, model: 'FLAT' });
    expect(termsOf(snapshot)).toEqual({
      model: 'FLAT',
      feePaise: 500000,
      feeBasisPoints: null,
      minFeePaise: null,
      feeBase: null,
      slabs: [],
      milestones: [],
    });
    expect(
      termsOf(row({ commercialModel: 'RETAINER', model: 'FLAT' })).model,
    ).toBe('RETAINER');
  });

  it('gives no slabs or milestones when feeRules is not an array', () => {
    expect(
      termsOf(row({ commercialModel: 'SLAB', feeRules: null })).slabs,
    ).toEqual([]);
    expect(
      termsOf(row({ commercialModel: 'SLAB', feeRules: {} })).slabs,
    ).toEqual([]);
    expect(
      termsOf(row({ commercialModel: 'MILESTONE', feeRules: null })).milestones,
    ).toEqual([]);
  });

  it('maps feeRules to slabs for SLAB and to milestones for MILESTONE, never across', () => {
    const slabs = [
      { upToCtcPaise: 1000000, flatPaise: null, basisPoints: 500 },
    ];
    const milestones = [
      { label: 'Kickoff', shareBasisPoints: 5000, afterDays: 0 },
    ];
    const slab = termsOf(row({ commercialModel: 'SLAB', feeRules: slabs }));
    expect(slab.slabs).toEqual(slabs);
    expect(slab.milestones).toEqual([]);
    const mile = termsOf(
      row({ commercialModel: 'MILESTONE', feeRules: milestones }),
    );
    expect(mile.milestones).toEqual(milestones);
    expect(mile.slabs).toEqual([]);
  });

  it('ignores a stale rule list on a model that does not read it', () => {
    const stale = termsOf(
      row({
        commercialModel: 'FLAT',
        feeRules: [{ upToCtcPaise: 1, flatPaise: 1, basisPoints: null }],
      }),
    );
    expect(stale.slabs).toEqual([]);
    expect(stale.milestones).toEqual([]);
  });
});

describe('rulesJson', () => {
  it('copies the slabs of a SLAB fee and the milestones of a MILESTONE fee', () => {
    const slabs = [
      { upToCtcPaise: 100, flatPaise: 5, basisPoints: null },
      { upToCtcPaise: null, flatPaise: null, basisPoints: 300 },
    ];
    const out = rulesJson(terms({ model: 'SLAB', slabs }));
    expect(out).toEqual(slabs);
    expect(out).not.toBe(slabs);
    expect((out as unknown[])[0]).not.toBe(slabs[0]);

    const milestones = [
      { label: 'Kickoff', afterDays: 0, shareBasisPoints: 10000 },
    ];
    const mile = rulesJson(terms({ model: 'MILESTONE', milestones }));
    expect(mile).toEqual(milestones);
    expect((mile as unknown[])[0]).not.toBe(milestones[0]);
  });

  it.each(['FLAT', 'RETAINER', 'PERCENT_OF_CTC'] as const)(
    'is null for %s, even with a stale list',
    (model) => {
      expect(
        rulesJson(
          terms({
            model,
            slabs: [{ upToCtcPaise: 1, flatPaise: 1, basisPoints: null }],
          }),
        ),
      ).toBeNull();
    },
  );
});

describe('normaliseTerms', () => {
  it.each(['FLAT', 'MILESTONE', 'PER_HEAD', 'RETAINER'] as const)(
    'keeps feePaise and drops the percentage and base for %s',
    (model) => {
      const out = normaliseTerms(
        dto({
          model,
          feePaise: 750000,
          feeBasisPoints: 300,
          feeBase: 'GROSS_PAY',
        }),
      );
      expect(out.feePaise).toBe(750000);
      expect(out.feeBasisPoints).toBeNull();
      expect(out.feeBase).toBeNull();
    },
  );

  it('keeps feeBasisPoints and drops feePaise for PERCENT_OF_CTC, with no base', () => {
    const out = normaliseTerms(
      dto({
        model: 'PERCENT_OF_CTC',
        feePaise: 999,
        feeBasisPoints: 250,
        feeBase: 'GROSS_PAY',
      }),
    );
    expect(out.feePaise).toBeNull();
    expect(out.feeBasisPoints).toBe(250);
    expect(out.feeBase).toBeNull();
  });

  it.each(['MARKUP', 'COST_PLUS'] as const)(
    'keeps the percentage and the base for %s',
    (model) => {
      const out = normaliseTerms(
        dto({ model, feePaise: 5, feeBasisPoints: 1200, feeBase: 'GROSS_PAY' }),
      );
      expect(out.feeBasisPoints).toBe(1200);
      expect(out.feeBase).toBe('GROSS_PAY');
      expect(out.feePaise).toBeNull();
    },
  );

  it('keeps the slabs only for SLAB and the milestones only for MILESTONE', () => {
    const slabs = [{ upToCtcPaise: 1, flatPaise: 1, basisPoints: null }];
    const milestones = [{ label: 'A', afterDays: 1, shareBasisPoints: 10000 }];
    const flat = normaliseTerms(
      dto({ model: 'FLAT', feePaise: 1000, slabs, milestones }),
    );
    expect(flat.slabs).toEqual([]);
    expect(flat.milestones).toEqual([]);
    expect(
      normaliseTerms(dto({ model: 'SLAB', slabs, milestones })),
    ).toMatchObject({ slabs, milestones: [] });
    expect(
      normaliseTerms(
        dto({ model: 'MILESTONE', feePaise: 1, slabs, milestones }),
      ),
    ).toMatchObject({ slabs: [], milestones });
  });

  it('turns a missing figure or list into null or empty', () => {
    expect(normaliseTerms(dto({ model: 'SLAB', slabs: undefined }))).toEqual({
      model: 'SLAB',
      feePaise: null,
      feeBasisPoints: null,
      minFeePaise: null,
      feeBase: null,
      slabs: [],
      milestones: [],
    });
    expect(normaliseTerms(dto({ model: 'FLAT' })).feePaise).toBeNull();
    expect(normaliseTerms(dto({ model: 'MILESTONE' })).milestones).toEqual([]);
    expect(normaliseTerms(dto({ model: 'MARKUP' })).feeBase).toBeNull();
  });

  it('keeps the minimum fee for every model, and zero stays zero', () => {
    expect(
      normaliseTerms(dto({ model: 'FLAT', minFeePaise: 0 })).minFeePaise,
    ).toBe(0);
    expect(
      normaliseTerms(dto({ model: 'PERCENT_OF_CTC', minFeePaise: 25000 }))
        .minFeePaise,
    ).toBe(25000);
    expect(
      normaliseTerms(dto({ model: 'FLAT', minFeePaise: null })).minFeePaise,
    ).toBeNull();
  });
});

describe('sameTerms', () => {
  it('is true for equal terms and false when one paisa differs', () => {
    expect(sameTerms(terms(), terms())).toBe(true);
    expect(sameTerms(terms(), terms({ feePaise: 100001 }))).toBe(false);
  });

  it('is false when the model, a list or the base differs', () => {
    expect(sameTerms(terms(), terms({ model: 'RETAINER' }))).toBe(false);
    expect(
      sameTerms(
        terms({ model: 'MARKUP', feeBase: 'GROSS_PAY' }),
        terms({ model: 'MARKUP', feeBase: null }),
      ),
    ).toBe(false);
    expect(
      sameTerms(
        terms({
          model: 'SLAB',
          slabs: [{ upToCtcPaise: 1, flatPaise: 5, basisPoints: null }],
        }),
        terms({
          model: 'SLAB',
          slabs: [{ upToCtcPaise: 1, flatPaise: 6, basisPoints: null }],
        }),
      ),
    ).toBe(false);
  });

  it('is false when a list is reordered (order is meaning)', () => {
    const a = { upToCtcPaise: 100, flatPaise: 5, basisPoints: null };
    const b = { upToCtcPaise: null, flatPaise: 9, basisPoints: null };
    expect(
      sameTerms(
        terms({ model: 'SLAB', slabs: [a, b] }),
        terms({ model: 'SLAB', slabs: [b, a] }),
      ),
    ).toBe(false);
  });

  it('is true for slabs whose keys come back from JSONB in another order', () => {
    // Postgres JSONB returns shorter key names first: flatPaise, basisPoints, upToCtcPaise.
    const fromDto = terms({
      model: 'SLAB',
      slabs: [{ upToCtcPaise: 1000000, flatPaise: 50000, basisPoints: null }],
    });
    const fromDb = termsOf(
      row({
        commercialModel: 'SLAB',
        feePaise: 100000,
        feeRules: [
          { flatPaise: 50000, basisPoints: null, upToCtcPaise: 1000000 },
        ],
      }),
    );
    expect(sameTerms(fromDto, fromDb)).toBe(true);
  });

  it('is true for milestones whose keys are in another order, false when one share differs', () => {
    const a = terms({
      model: 'MILESTONE',
      milestones: [{ label: 'Kickoff', afterDays: 0, shareBasisPoints: 10000 }],
    });
    const reordered = terms({
      model: 'MILESTONE',
      milestones: [{ shareBasisPoints: 10000, afterDays: 0, label: 'Kickoff' }],
    });
    const other = terms({
      model: 'MILESTONE',
      milestones: [{ label: 'Kickoff', afterDays: 0, shareBasisPoints: 9999 }],
    });
    expect(sameTerms(a, reordered)).toBe(true);
    expect(sameTerms(a, other)).toBe(false);
  });

  it('is true for the same terms built with keys in another order', () => {
    const a = terms();
    const b = {
      milestones: [],
      slabs: [],
      feeBase: null,
      minFeePaise: null,
      feeBasisPoints: null,
      feePaise: 100000,
      model: 'FLAT',
    } as CommercialTerms;
    expect(sameTerms(a, b)).toBe(true);
  });
});

function txMock(over: { max?: number | null; client?: unknown } = {}) {
  const client =
    over.client === undefined
      ? {
          commercialModel: 'SLAB',
          feePaise: null,
          feeBasisPoints: null,
          minFeePaise: 25000,
          feeBase: null,
          feeRules: [{ flatPaise: 5, basisPoints: null, upToCtcPaise: null }],
        }
      : over.client;
  const order: string[] = [];
  const tx = {
    client: {
      update: vi.fn(() => {
        order.push('update');
        return Promise.resolve({});
      }),
      findUniqueOrThrow:
        client instanceof Error
          ? vi.fn().mockRejectedValue(client)
          : vi.fn().mockResolvedValue(client),
    },
    clientCommercialSnapshot: {
      aggregate: vi.fn(() => {
        order.push('aggregate');
        return Promise.resolve({ _max: { version: over.max ?? null } });
      }),
      create: vi.fn(() => {
        order.push('create');
        return Promise.resolve({});
      }),
    },
  };
  return { tx, order };
}

describe('recordSnapshot', () => {
  it('numbers the first snapshot 1 and the next one max plus one', async () => {
    const first = txMock({ max: null });
    await recordSnapshot(
      first.tx as unknown as Prisma.TransactionClient,
      CLIENT,
      USER,
    );
    expect(first.tx.clientCommercialSnapshot.aggregate).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
      _max: { version: true },
    });
    expect(first.tx.clientCommercialSnapshot.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ clientId: CLIENT, version: 1 }),
    });

    const next = txMock({ max: 4 });
    await recordSnapshot(
      next.tx as unknown as Prisma.TransactionClient,
      CLIENT,
      USER,
    );
    expect(next.tx.clientCommercialSnapshot.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ version: 5 }),
    });
  });

  it('copies the live terms and the author into the snapshot', async () => {
    const { tx } = txMock({ max: 2 });
    await recordSnapshot(
      tx as unknown as Prisma.TransactionClient,
      CLIENT,
      USER,
    );
    expect(tx.client.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: CLIENT },
      select: {
        commercialModel: true,
        feePaise: true,
        feeBasisPoints: true,
        minFeePaise: true,
        feeBase: true,
        feeRules: true,
      },
    });
    expect(tx.clientCommercialSnapshot.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        version: 3,
        model: 'SLAB',
        feePaise: null,
        feeBasisPoints: null,
        minFeePaise: 25000,
        feeBase: null,
        feeRules: [{ flatPaise: 5, basisPoints: null, upToCtcPaise: null }],
        changedById: USER,
      },
    });
  });

  it('leaves feeRules undefined when the client has none', async () => {
    const { tx } = txMock({
      client: {
        commercialModel: 'FLAT',
        feePaise: 1,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
        feeRules: null,
      },
    });
    await recordSnapshot(
      tx as unknown as Prisma.TransactionClient,
      CLIENT,
      USER,
    );
    const data = tx.clientCommercialSnapshot.create.mock
      .calls[0] as unknown as [{ data: { feeRules: unknown } }];
    expect(data[0].data.feeRules).toBeUndefined();
  });

  it('passes a missing client up and writes no snapshot', async () => {
    const { tx } = txMock({ client: new Error('No Client found') });
    await expect(
      recordSnapshot(tx as unknown as Prisma.TransactionClient, CLIENT, USER),
    ).rejects.toThrow('No Client found');
    expect(tx.clientCommercialSnapshot.create).not.toHaveBeenCalled();
  });
});

describe('applyTerms', () => {
  it('writes the live terms with feeRules cleared for a FLAT fee, then appends the snapshot', async () => {
    const { tx, order } = txMock();
    await applyTerms(
      tx as unknown as Prisma.TransactionClient,
      CLIENT,
      terms({ feePaise: 300000 }),
      USER,
    );
    expect(tx.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: {
        commercialModel: 'FLAT',
        feePaise: 300000,
        feeBasisPoints: null,
        minFeePaise: null,
        feeBase: null,
        feeRules: Prisma.DbNull,
      },
    });
    expect(order).toEqual(['update', 'aggregate', 'create']);
    expect(tx.clientCommercialSnapshot.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ changedById: USER }),
    });
  });

  it('stores the slab list as feeRules for a SLAB fee', async () => {
    const { tx } = txMock();
    const slabs = [{ upToCtcPaise: null, flatPaise: 5, basisPoints: null }];
    await applyTerms(
      tx as unknown as Prisma.TransactionClient,
      CLIENT,
      terms({ model: 'SLAB', feePaise: null, slabs }),
      USER,
    );
    expect(tx.client.update).toHaveBeenCalledWith({
      where: { id: CLIENT },
      data: expect.objectContaining({
        commercialModel: 'SLAB',
        feeRules: slabs,
      }),
    });
  });
});
