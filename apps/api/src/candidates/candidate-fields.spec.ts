import { BadRequestException } from '@nestjs/common';
import {
  adoptedCustomValues,
  applyCustomChanges,
  compareCustom,
  customFilterWhere,
  FIELD_GONE,
  liveFieldOf,
  normalizeCustomChanges,
  readCustomValues,
  type FieldDef,
} from './candidate-fields.js';
import { adoptedCustomFieldsOf } from './candidate-merge.js';

const defs: FieldDef[] = [
  { id: 't', label: 'Languages', type: 'TEXT', options: [] },
  { id: 'n', label: 'Vehicles', type: 'NUMBER', options: [] },
  { id: 'd', label: 'Available from', type: 'DATE', options: [] },
  { id: 'b', label: 'Has laptop', type: 'BOOLEAN', options: [] },
  { id: 's', label: 'Shift', type: 'SELECT', options: ['Day', 'Night'] },
];

function failure(input: Record<string, unknown>) {
  try {
    normalizeCustomChanges(defs, input);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as {
      message: string[];
      fields: Record<string, string[]>;
    };
  }
  throw new Error('expected a 400');
}

describe('normalizeCustomChanges', () => {
  it('returns each value in its stored form', () => {
    expect(
      normalizeCustomChanges(defs, {
        t: '  Hindi  ',
        n: -2.5,
        d: '2028-02-29',
        b: false,
        s: 'Night',
      }),
    ).toEqual({
      t: 'Hindi',
      n: -2.5,
      d: '2028-02-29',
      b: false,
      s: 'Night',
    });
  });

  it('reads null and empty text as a clear', () => {
    expect(normalizeCustomChanges(defs, { t: '  ', n: null, s: '' })).toEqual({
      t: null,
      n: null,
      s: null,
    });
    expect(normalizeCustomChanges(defs, {})).toEqual({});
  });

  it.each([
    ['text of the wrong type', { t: 5 }],
    ['text over 500 characters', { t: 'x'.repeat(501) }],
    ['a number sent as text', { n: '5' }],
    ['a number that is not finite', { n: Infinity }],
    ['a number past the limit', { n: 1e13 }],
    ['an impossible day', { d: '2026-02-30' }],
    ['a day in another format', { d: '30/01/2026' }],
    ['a date that is not text', { d: 20260101 }],
    ['yes or no sent as text', { b: 'true' }],
    ['a choice that is not listed', { s: 'night' }],
    ['a choice that is not text', { s: 1 }],
  ])('refuses %s with one sentence for that field', (_name, input) => {
    const key = Object.keys(input)[0];
    const body = failure(input);
    expect(body.fields[`customFields.${key}`]).toHaveLength(1);
    expect(body.message).toEqual(body.fields[`customFields.${key}`]);
  });

  it('refuses an id that is not a live field and reports every problem at once', () => {
    const body = failure({ missing: 'x', n: 'abc', b: 'no' });
    expect(body.fields['customFields.missing']).toEqual([FIELD_GONE]);
    expect(Object.keys(body.fields)).toHaveLength(3);
    expect(body.message).toHaveLength(3);
  });
});

describe('stored values', () => {
  it('reads only scalars from an object', () => {
    expect(
      readCustomValues({ a: 'x', b: 1, c: true, d: null, e: [1] }),
    ).toEqual({ a: 'x', b: 1, c: true });
    expect(readCustomValues(null)).toEqual({});
    expect(readCustomValues([1])).toEqual({});
    expect(readCustomValues('x')).toEqual({});
  });

  it('applies changes: a value sets, null removes, archived keys stay', () => {
    expect(
      applyCustomChanges(
        { a: 'old', gone: 'kept', b: 1 },
        { a: 'new', b: null },
      ),
    ).toEqual({ a: 'new', gone: 'kept' });
  });

  it('adopts only what the survivor has no value for', () => {
    expect(
      adoptedCustomValues(
        { a: 'mine', f: false },
        { a: 'theirs', b: 2, f: true, c: 'x' },
      ),
    ).toEqual({ b: 2, c: 'x' });
    expect(adoptedCustomValues(null, null)).toEqual({});
  });

  it('counts the adopted values of a merge row, also for an old row without them', () => {
    expect(adoptedCustomFieldsOf({ customFields: { a: 1, b: 2 } })).toBe(2);
    expect(adoptedCustomFieldsOf({ submissions: [] })).toBe(0);
    expect(adoptedCustomFieldsOf({ customFields: [1] })).toBe(0);
    expect(adoptedCustomFieldsOf(null)).toBe(0);
  });
});

describe('filter and sort by a custom field (T-986)', () => {
  const [text, num, date, flag, shift] = defs;

  it('reads a filter value into the stored form of the type', () => {
    expect(customFilterWhere(shift, 'Day')).toEqual({
      customFields: { path: ['s'], equals: 'Day' },
    });
    expect(customFilterWhere(num, '5')).toEqual({
      customFields: { path: ['n'], equals: 5 },
    });
    expect(customFilterWhere(flag, 'false')).toEqual({
      customFields: { path: ['b'], equals: false },
    });
    expect(customFilterWhere(date, '2026-02-01')).toEqual({
      customFields: { path: ['d'], equals: '2026-02-01' },
    });
    expect(customFilterWhere(text, ' Hin ')).toEqual({
      customFields: { path: ['t'], string_contains: 'Hin' },
    });
  });

  it('refuses a value that does not fit the field, naming customValue', () => {
    for (const [def, value] of [
      [shift, 'Evening'],
      [num, 'abc'],
      [num, ''],
      [flag, 'maybe'],
      [date, '2026-02-31'],
    ] as const) {
      let body: { fields: Record<string, string[]> } | undefined;
      try {
        customFilterWhere(def, value);
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        body = (error as BadRequestException).getResponse() as {
          fields: Record<string, string[]>;
        };
      }
      expect(body?.fields.customValue).toHaveLength(1);
    }
  });

  it('finds a live field or says it is gone', () => {
    expect(liveFieldOf(defs, 'n', 'sortField').label).toBe('Vehicles');
    expect(() => liveFieldOf(defs, 'zzz', 'sortField')).toThrow(
      BadRequestException,
    );
  });

  it('orders values by type with no value last either way', () => {
    const asc = [3, undefined, 1, 2].sort((a, b) => compareCustom(a, b, 'asc'));
    expect(asc).toEqual([1, 2, 3, undefined]);
    const desc = ['b', undefined, 'c', 'a'].sort((a, b) =>
      compareCustom(a, b, 'desc'),
    );
    expect(desc).toEqual(['c', 'b', 'a', undefined]);
    expect([true, false].sort((a, b) => compareCustom(a, b, 'asc'))).toEqual([
      false,
      true,
    ]);
  });
});
