import { Prisma } from '../generated/prisma/client.js';
import {
  applyTerms,
  normaliseTerms,
  recordSnapshot,
  rulesJson,
  sameTerms,
  termsOf,
} from './client-commercial.js';

const slab = { fromPaise: 0, toPaise: 100, feePaise: 10 };
const milestone = { label: 'Joining', percent: 50 };
const row = (over: Record<string, unknown> = {}) => ({
  commercialModel: 'FLAT', feePaise: 500, feeBasisPoints: null, minFeePaise: null, feeBase: null, feeRules: null, ...over,
});

describe('termsOf', () => {
  it('reads a client row and a snapshot row (which names the model column differently) the same way', () => {
    expect(termsOf(row() as never)).toEqual({ model: 'FLAT', feePaise: 500, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] });
    const snap = { ...row(), commercialModel: undefined, model: 'PERCENT_OF_CTC', feePaise: null, feeBasisPoints: 833 };
    expect(termsOf(snap as never)).toMatchObject({ model: 'PERCENT_OF_CTC', feeBasisPoints: 833 });
  });

  it('keeps the stored rule list only for the model that uses it', () => {
    expect(termsOf(row({ commercialModel: 'SLAB', feeRules: [slab] }) as never)).toMatchObject({ slabs: [slab], milestones: [] });
    expect(termsOf(row({ commercialModel: 'MILESTONE', feeRules: [milestone] }) as never)).toMatchObject({ slabs: [], milestones: [milestone] });
    expect(termsOf(row({ commercialModel: 'FLAT', feeRules: [slab] }) as never)).toMatchObject({ slabs: [], milestones: [] });
  });

  it('treats a missing or non-list rule column as no rules', () => {
    expect(termsOf(row({ commercialModel: 'SLAB', feeRules: null }) as never).slabs).toEqual([]);
    expect(termsOf(row({ commercialModel: 'SLAB', feeRules: { not: 'a list' } }) as never).slabs).toEqual([]);
  });
});

describe('rulesJson', () => {
  it('writes the list the model uses, as copies, and null for every other model', () => {
    const slabs = [slab];
    const out = rulesJson({ model: 'SLAB', slabs, milestones: [] } as never) as unknown[];
    expect(out).toEqual([slab]);
    expect(out[0]).not.toBe(slab);
    expect(rulesJson({ model: 'MILESTONE', slabs: [], milestones: [milestone] } as never)).toEqual([milestone]);
    expect(rulesJson({ model: 'FLAT', slabs: [slab], milestones: [] } as never)).toBeNull();
  });
});

describe('normaliseTerms', () => {
  it.each([
    ['FLAT', { feePaise: 500, feeBasisPoints: null, feeBase: null }],
    ['PER_HEAD', { feePaise: 500, feeBasisPoints: null, feeBase: null }],
    ['RETAINER', { feePaise: 500, feeBasisPoints: null, feeBase: null }],
    ['MILESTONE', { feePaise: 500, feeBasisPoints: null, feeBase: null }],
    ['PERCENT_OF_CTC', { feePaise: null, feeBasisPoints: 833, feeBase: null }],
    ['MARKUP', { feePaise: null, feeBasisPoints: 833, feeBase: 'GROSS' }],
    ['COST_PLUS', { feePaise: null, feeBasisPoints: 833, feeBase: 'GROSS' }],
    ['SLAB', { feePaise: null, feeBasisPoints: null, feeBase: null }],
  ])('keeps only the fields %s reads', (model, expected) => {
    const out = normaliseTerms({ model, feePaise: 500, feeBasisPoints: 833, minFeePaise: 100, feeBase: 'GROSS', slabs: [slab], milestones: [milestone] } as never);
    expect(out).toMatchObject({ model, minFeePaise: 100, ...expected });
    expect(out.slabs).toEqual(model === 'SLAB' ? [slab] : []);
    expect(out.milestones).toEqual(model === 'MILESTONE' ? [milestone] : []);
  });

  it('turns every field a model reads but the body left out into null or an empty list', () => {
    expect(normaliseTerms({ model: 'FLAT' } as never)).toEqual({ model: 'FLAT', feePaise: null, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] });
    expect(normaliseTerms({ model: 'MARKUP' } as never)).toMatchObject({ feeBasisPoints: null, feeBase: null });
    expect(normaliseTerms({ model: 'SLAB' } as never).slabs).toEqual([]);
    expect(normaliseTerms({ model: 'MILESTONE' } as never).milestones).toEqual([]);
  });
});

describe('sameTerms', () => {
  it('compares by value', () => {
    const a = normaliseTerms({ model: 'FLAT', feePaise: 500 } as never);
    expect(sameTerms(a, normaliseTerms({ model: 'FLAT', feePaise: 500 } as never))).toBe(true);
    expect(sameTerms(a, normaliseTerms({ model: 'FLAT', feePaise: 600 } as never))).toBe(false);
  });
});

describe('applyTerms and recordSnapshot', () => {
  function tx(last: number | null, client: Record<string, unknown> = row()) {
    return {
      client: { update: vi.fn(), findUniqueOrThrow: vi.fn().mockResolvedValue(client) },
      clientCommercialSnapshot: { aggregate: vi.fn().mockResolvedValue({ _max: { version: last } }), create: vi.fn() },
    };
  }

  it('writes the terms onto the client and appends the next snapshot version by the caller', async () => {
    const t = tx(3);
    await applyTerms(t as never, 'c1', normaliseTerms({ model: 'SLAB', slabs: [slab] } as never), 'owner');
    const data = t.client.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ commercialModel: 'SLAB', feePaise: null, feeRules: [slab] });
    expect(t.clientCommercialSnapshot.create.mock.calls[0][0].data).toMatchObject({ clientId: 'c1', version: 4, model: 'FLAT', changedById: 'owner' });
  });

  it('clears the rule column with a database null for a model with no rules', async () => {
    const t = tx(null);
    await applyTerms(t as never, 'c1', normaliseTerms({ model: 'FLAT', feePaise: 1 } as never), 'owner');
    expect(t.client.update.mock.calls[0][0].data.feeRules).toBe(Prisma.DbNull);
    expect(t.clientCommercialSnapshot.create.mock.calls[0][0].data.version).toBe(1);
  });

  it('snapshots the client current terms and leaves the rules undefined when there are none', async () => {
    const t = tx(0, row({ feeRules: [slab], commercialModel: 'SLAB' }));
    await recordSnapshot(t as never, 'c1', 'u1');
    expect(t.clientCommercialSnapshot.create.mock.calls[0][0].data).toMatchObject({ feeRules: [slab], model: 'SLAB', version: 1 });
    const none = tx(0);
    await recordSnapshot(none as never, 'c1', 'u1');
    expect(none.clientCommercialSnapshot.create.mock.calls[0][0].data.feeRules).toBeUndefined();
  });
});
