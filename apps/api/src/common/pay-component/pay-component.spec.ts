import type { Prisma } from '../../generated/prisma/client.js';
import {
  lockPayComponents,
  parsePayComponentFields,
  payComponentFieldsError,
} from './pay-component.js';

describe('payComponentFieldsError', () => {
  it('accepts a percentage of exactly 100% and refuses one basis point more', () => {
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: 10000,
        capPaise: null,
      }),
    ).toBeNull();
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: 10001,
        capPaise: null,
      }),
    ).toBe('A percentage can be at most 100%.');
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: 0,
        capPaise: null,
      }),
    ).toBeNull();
  });

  it('refuses a cap on a flat amount, a cap of zero included', () => {
    const sentence = 'A cap only applies to a percentage.';
    expect(
      payComponentFieldsError({ kind: 'FLAT_PAISE', value: 500, capPaise: 0 }),
    ).toBe(sentence);
    expect(
      payComponentFieldsError({
        kind: 'FLAT_PAISE',
        value: 500,
        capPaise: 100000,
      }),
    ).toBe(sentence);
    expect(
      payComponentFieldsError({
        kind: 'FLAT_PAISE',
        value: 500,
        capPaise: null,
      }),
    ).toBeNull();
  });

  it('allows a cap on a percentage', () => {
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: 50000,
      }),
    ).toBeNull();
  });

  it('does not limit a flat amount by the percentage ceiling', () => {
    expect(
      payComponentFieldsError({
        kind: 'FLAT_PAISE',
        value: 5_000_000,
        capPaise: null,
      }),
    ).toBeNull();
  });
});

describe('payComponentFieldsError bounds the DTO owns', () => {
  it('accepts a cap of zero on a percentage (only a flat amount refuses a cap)', () => {
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: 0,
      }),
    ).toBeNull();
  });

  it('checks only the upper bound; a negative value is the DTO @Min(1) job', () => {
    expect(
      payComponentFieldsError({
        kind: 'PERCENT_OF_GROSS',
        value: -1,
        capPaise: null,
      }),
    ).toBeNull();
    expect(
      payComponentFieldsError({
        kind: 'FLAT_PAISE',
        value: -500,
        capPaise: null,
      }),
    ).toBeNull();
  });
});

describe('parsePayComponentFields', () => {
  it('falls back to every default when the audit JSON is an array', () => {
    expect(parsePayComponentFields([])).toEqual({
      name: '',
      kind: 'FLAT_PAISE',
      value: 0,
      capPaise: null,
      active: true,
      sortOrder: 0,
    });
  });

  it('fills a default for every key a sparse audit row lacks', () => {
    expect(parsePayComponentFields({})).toEqual({
      name: '',
      kind: 'FLAT_PAISE',
      value: 0,
      capPaise: null,
      active: true,
      sortOrder: 0,
    });
  });

  it('keeps the values that are present, one key missing at a time', () => {
    const full = {
      name: 'PF',
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
      capPaise: 180000,
      active: false,
      sortOrder: 3,
    };
    expect(parsePayComponentFields(full)).toEqual(full);
    for (const key of Object.keys(full)) {
      const { [key]: _dropped, ...rest } = full as Record<string, unknown>;
      const parsed = parsePayComponentFields(rest as Prisma.JsonObject);
      expect(parsed).toMatchObject(rest);
    }
  });

  it('keeps falsy values that are present (active false, cap 0, value 0)', () => {
    expect(
      parsePayComponentFields({
        name: 'PF',
        active: false,
        capPaise: 0,
        value: 0,
        sortOrder: 0,
      }),
    ).toEqual({
      name: 'PF',
      kind: 'FLAT_PAISE',
      value: 0,
      capPaise: 0,
      active: false,
      sortOrder: 0,
    });
  });

  it('treats a null audit JSON as an empty row', () => {
    expect(parsePayComponentFields(null)).toEqual({
      name: '',
      kind: 'FLAT_PAISE',
      value: 0,
      capPaise: null,
      active: true,
      sortOrder: 0,
    });
  });
});

describe('lockPayComponents', () => {
  it.each([
    'earning_components',
    'deduction_components',
    'employer_contribution_components',
  ] as const)('takes the advisory lock for %s', (key) => {
    const $executeRaw = vi.fn().mockResolvedValue(1);
    const tx = { $executeRaw } as unknown as Prisma.TransactionClient;

    lockPayComponents(tx, 'agency-1', key);

    expect($executeRaw).toHaveBeenCalledTimes(1);
    const [strings, ...bound] = $executeRaw.mock.calls[0] as [
      string[],
      ...string[],
    ];
    expect(strings.join('?')).toContain(
      'pg_advisory_xact_lock(hashtext(?), hashtext(?))',
    );
    expect(bound).toEqual([key, 'agency-1']);
  });

  it('keys the lock by agency, so two agencies never share one', () => {
    const $executeRaw = vi.fn().mockResolvedValue(1);
    const tx = { $executeRaw } as unknown as Prisma.TransactionClient;
    lockPayComponents(tx, 'agency-1', 'earning_components');
    lockPayComponents(tx, 'agency-2', 'earning_components');
    expect($executeRaw.mock.calls[0]?.[2]).toBe('agency-1');
    expect($executeRaw.mock.calls[1]?.[2]).toBe('agency-2');
  });
});
