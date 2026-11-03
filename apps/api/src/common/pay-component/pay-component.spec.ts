import { BASIS_POINTS_MAX } from '@fa/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  lockPayComponents,
  parsePayComponentFields,
  payComponentFieldsError,
} from './pay-component.js';

describe('payComponentFieldsError', () => {
  it('accepts a percentage up to 100 per cent', () => {
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: BASIS_POINTS_MAX,
        capPaise: null,
      }),
    ).toBeNull();
  });

  it('refuses a percentage over 100 per cent', () => {
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: BASIS_POINTS_MAX + 1,
        capPaise: null,
      }),
    ).toBe('A percentage can be at most 100%.');
  });

  it('accepts a percentage with a cap', () => {
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: 50_000,
      }),
    ).toBeNull();
  });

  it('accepts a flat amount without a cap', () => {
    expect(
      payComponentFieldsError({
        kind: 'FLAT_PAISE',
        value: 50_000,
        capPaise: null,
      }),
    ).toBeNull();
  });

  it('refuses a cap on a flat amount, since a cap only applies to a percentage', () => {
    expect(
      payComponentFieldsError({
        kind: 'FLAT_PAISE',
        value: 50_000,
        capPaise: 1,
      }),
    ).toBe('A cap only applies to a percentage.');
  });
});

describe('parsePayComponentFields', () => {
  it('reads every field of an audit row', () => {
    expect(
      parsePayComponentFields({
        name: 'PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: 15_000,
        active: false,
        sortOrder: 3,
      }),
    ).toEqual({
      name: 'PF',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 15_000,
      active: false,
      sortOrder: 3,
    });
  });

  it('gives a missing key its default', () => {
    expect(parsePayComponentFields({})).toEqual({
      name: '',
      kind: 'FLAT_PAISE',
      value: 0,
      capPaise: null,
      active: true,
      sortOrder: 0,
    });
  });

  it('keeps an explicit zero and false rather than replacing them with a default', () => {
    const parsed = parsePayComponentFields({
      value: 0,
      active: false,
      sortOrder: 0,
      capPaise: 0,
    });
    expect(parsed.value).toBe(0);
    expect(parsed.active).toBe(false);
    expect(parsed.capPaise).toBe(0);
  });
});

describe('lockPayComponents', () => {
  it('takes the transaction lock for the table it is given', async () => {
    const $executeRaw = vi.fn().mockResolvedValue(0);
    const tx = { $executeRaw } as unknown as Prisma.TransactionClient;

    await lockPayComponents(tx, 'deduction_components');
    await lockPayComponents(tx, 'earning_components');

    expect($executeRaw.mock.calls[0][1]).toBe('deduction_components');
    expect($executeRaw.mock.calls[1][1]).toBe('earning_components');
  });
});
