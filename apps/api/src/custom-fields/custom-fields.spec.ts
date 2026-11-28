import { BadRequestException } from '@nestjs/common';
import {
  adoptedCustomValues,
  applyCustomChanges,
  compareCustom,
  customFilterWhere,
  customValueText,
  FIELD_GONE,
  liveFieldOf,
  normalizeCustomChanges,
  readCustomValues,
  type FieldDef,
} from './custom-fields.js';
import { adoptedCustomFieldsOf } from '../candidates/candidate-merge.js';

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

describe('the types added by T-2419 (D-22407)', () => {
  const more: FieldDef[] = [
    { id: 'ta', label: 'Notes', type: 'TEXTAREA', options: [] },
    {
      id: 'ms',
      label: 'Skills',
      type: 'MULTISELECT',
      options: ['A', 'B', 'C'],
    },
    { id: 'u', label: 'Portfolio', type: 'URL', options: [] },
    { id: 'e', label: 'Alt email', type: 'EMAIL', options: [] },
    { id: 'p', label: 'Alt phone', type: 'PHONE', options: [] },
  ];

  function problem(input: Record<string, unknown>) {
    try {
      normalizeCustomChanges(more, input);
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      return (error as BadRequestException).getResponse() as {
        message: string[];
        fields: Record<string, string[]>;
      };
    }
    throw new Error('expected a 400');
  }

  describe('TEXTAREA', () => {
    it('trims and keeps line breaks', () => {
      expect(normalizeCustomChanges(more, { ta: ' a\nb ' })).toEqual({
        ta: 'a\nb',
      });
    });

    it('allows exactly 2000 characters and refuses 2001', () => {
      const ok = 'x'.repeat(2000);
      expect(normalizeCustomChanges(more, { ta: ok })).toEqual({ ta: ok });
      expect(problem({ ta: ok + 'x' }).fields['customFields.ta']).toHaveLength(
        1,
      );
    });

    it('refuses a value that is not text', () => {
      expect(problem({ ta: 5 }).fields['customFields.ta']).toHaveLength(1);
    });
  });

  describe('MULTISELECT', () => {
    it('stores the chosen options in the order given', () => {
      expect(normalizeCustomChanges(more, { ms: ['C', 'A'] })).toEqual({
        ms: ['C', 'A'],
      });
    });

    it('reads an empty list, null and empty text as a clear', () => {
      expect(normalizeCustomChanges(more, { ms: [] })).toEqual({ ms: null });
      expect(normalizeCustomChanges(more, { ms: null })).toEqual({ ms: null });
      expect(normalizeCustomChanges(more, { ms: '' })).toEqual({ ms: null });
    });

    it.each([
      ['an option that is not listed', ['A', 'Z']],
      ['a repeated option', ['A', 'A']],
      ['a list holding a non-text item', ['A', 1]],
      ['a single text instead of a list', 'A'],
      ['a number', 3],
      ['an object', { A: true }],
    ])('refuses %s', (_name, value) => {
      expect(problem({ ms: value }).fields['customFields.ms']).toHaveLength(1);
    });
  });

  describe('URL', () => {
    it.each([
      'https://example.com',
      'http://example.com/a?b=1#c',
      'https://sub.example.co.in:8080/x',
    ])('accepts %s', (url) => {
      expect(normalizeCustomChanges(more, { u: ` ${url} ` })).toEqual({
        u: url,
      });
    });

    it.each([
      'example.com',
      'ftp://example.com',
      'javascript:alert(1)',
      'https://',
      'https://exa mple.com',
      'mailto:a@b.co',
      '//example.com',
    ])('refuses %s', (url) => {
      expect(problem({ u: url }).fields['customFields.u']).toHaveLength(1);
    });

    it('refuses a link over 500 characters and a non-text value', () => {
      const long = 'https://example.com/' + 'a'.repeat(481);
      expect(long.length).toBe(501);
      expect(problem({ u: long }).fields['customFields.u']).toHaveLength(1);
      expect(problem({ u: 5 }).fields['customFields.u']).toHaveLength(1);
    });
  });

  describe('EMAIL', () => {
    it('stores it trimmed and in lower case', () => {
      expect(
        normalizeCustomChanges(more, { e: '  Deepa@Example.COM ' }),
      ).toEqual({ e: 'deepa@example.com' });
    });

    it.each(['deepa', 'deepa@', '@example.com', 'a b@example.com', 'a@b'])(
      'refuses %s',
      (value) => {
        expect(problem({ e: value }).fields['customFields.e']).toHaveLength(1);
      },
    );

    it('refuses a non-text value', () => {
      expect(problem({ e: 5 }).fields['customFields.e']).toHaveLength(1);
    });
  });

  describe('PHONE', () => {
    it.each([
      ['9876543210', '9876543210'],
      ['+91 98765-43210', '9876543210'],
      ['09876543210', '9876543210'],
      ['(91) 98765 43210', '9876543210'],
    ])('stores %s as %s', (input, stored) => {
      expect(normalizeCustomChanges(more, { p: input })).toEqual({
        p: stored,
      });
    });

    it.each(['12345', '5876543210', '98765432101', 'abcdefghij'])(
      'refuses %s',
      (value) => {
        expect(problem({ p: value }).fields['customFields.p']).toHaveLength(1);
      },
    );

    it('refuses a number sent as a number', () => {
      expect(problem({ p: 9876543210 }).fields['customFields.p']).toHaveLength(
        1,
      );
    });
  });

  it('names every wrong value at once and every unknown id', () => {
    const body = problem({ ms: ['Z'], u: 'x', gone: 'y' });
    expect(Object.keys(body.fields).sort()).toEqual([
      'customFields.gone',
      'customFields.ms',
      'customFields.u',
    ]);
  });

  describe('stored lists', () => {
    it('reads a list of text and drops a list with anything else', () => {
      expect(readCustomValues({ a: ['x', 'y'], b: ['x', 1], c: [] })).toEqual({
        a: ['x', 'y'],
        c: [],
      });
    });

    it('applies a list, replaces it and removes it with null', () => {
      expect(applyCustomChanges({ ms: ['A'] }, { ms: ['B', 'C'] })).toEqual({
        ms: ['B', 'C'],
      });
      expect(applyCustomChanges({ ms: ['A'] }, { ms: null })).toEqual({});
    });

    it('adopts a list the survivor lacks', () => {
      expect(adoptedCustomValues({}, { ms: ['A'] })).toEqual({ ms: ['A'] });
    });
  });

  describe('filter', () => {
    const [ta, ms, u, e, p] = more;

    it('matches a listed option inside a MULTISELECT list', () => {
      expect(customFilterWhere(ms, ' B ')).toEqual({
        customFields: { path: ['ms'], array_contains: ['B'] },
      });
    });

    it('refuses an option that is not listed', () => {
      expect(() => customFilterWhere(ms, 'Z')).toThrow(BadRequestException);
    });

    it('matches long text and links by containment', () => {
      expect(customFilterWhere(ta, 'abc')).toEqual({
        customFields: { path: ['ta'], string_contains: 'abc' },
      });
      expect(customFilterWhere(u, 'example')).toEqual({
        customFields: { path: ['u'], string_contains: 'example' },
      });
    });

    it('matches an email and a phone in their stored form', () => {
      expect(customFilterWhere(e, ' A@B.CO ')).toEqual({
        customFields: { path: ['e'], equals: 'a@b.co' },
      });
      expect(customFilterWhere(p, '+91 98765 43210')).toEqual({
        customFields: { path: ['p'], equals: '9876543210' },
      });
    });

    it('matches a partial phone by its digits and refuses non-digits', () => {
      expect(customFilterWhere(p, '123')).toEqual({
        customFields: { path: ['p'], string_contains: '123' },
      });
      expect(customFilterWhere(p, ' +98 76-5 ')).toEqual({
        customFields: { path: ['p'], string_contains: '9876' + '5' },
      });
      expect(() => customFilterWhere(p, 'abc')).toThrow(BadRequestException);
      expect(() => customFilterWhere(p, '98a')).toThrow(BadRequestException);
      expect(() => customFilterWhere(p, ' ')).toThrow(BadRequestException);
      expect(() => customFilterWhere(p, '+')).toThrow(BadRequestException);
    });
  });

  describe('text and order', () => {
    it('writes a list joined by commas, yes or no for a boolean, and others as they are', () => {
      expect(customValueText(['A', 'B'])).toBe('A, B');
      expect(customValueText([])).toBe('');
      expect(customValueText(true)).toBe('Yes');
      expect(customValueText(false)).toBe('No');
      expect(customValueText(5)).toBe(5);
      expect(customValueText('x')).toBe('x');
    });

    it('orders lists by their text, with no value last', () => {
      const asc = [['B'], undefined, ['A', 'Z'], ['A']].sort((a, b) =>
        compareCustom(a, b, 'asc'),
      );
      expect(asc).toEqual([['A'], ['A', 'Z'], ['B'], undefined]);
    });
  });
});
