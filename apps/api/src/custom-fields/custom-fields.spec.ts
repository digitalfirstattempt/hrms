import { BadRequestException } from '@nestjs/common';
import { CUSTOM_FIELD_NUMBER_MAX, CUSTOM_FIELD_TEXT_MAX } from '@fa/shared';
import {
  adoptedCustomValues,
  applyCustomChanges,
  assertRequiredFilled,
  compareCustom,
  customFilterWhere,
  customValueText,
  FIELD_GONE,
  liveFieldOf,
  missingRequiredSentence,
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

describe('exact sentences, limits and edge values (r2-23)', () => {
  const all: FieldDef[] = [
    { id: 't', label: 'Languages', type: 'TEXT', options: [] },
    { id: 'n', label: 'Ctc', type: 'NUMBER', options: [] },
    { id: 'd', label: 'Available', type: 'DATE', options: [] },
    { id: 'b', label: 'Consent', type: 'BOOLEAN', options: [] },
    { id: 's', label: 'Shift', type: 'SELECT', options: ['A', 'B'] },
    { id: 'ms', label: 'Skills', type: 'MULTISELECT', options: ['A', 'B'] },
    { id: 'u', label: 'Portfolio', type: 'URL', options: [] },
    { id: 'e', label: 'Alt email', type: 'EMAIL', options: [] },
    { id: 'p', label: 'Alt phone', type: 'PHONE', options: [] },
  ];

  const sentenceFor = (id: string, value: unknown): string[] => {
    try {
      normalizeCustomChanges(all, { [id]: value });
    } catch (error) {
      const body = (error as BadRequestException).getResponse() as {
        fields: Record<string, string[]>;
      };
      return body.fields[`customFields.${id}`];
    }
    throw new Error('expected a 400');
  };

  it('refuses a number past the limit in either direction, and accepts the limit itself', () => {
    expect(sentenceFor('n', CUSTOM_FIELD_NUMBER_MAX + 1)).toEqual([
      'Ctc is too large.',
    ]);
    expect(sentenceFor('n', -(CUSTOM_FIELD_NUMBER_MAX + 1))).toEqual([
      'Ctc is too large.',
    ]);
    expect(normalizeCustomChanges(all, { n: CUSTOM_FIELD_NUMBER_MAX })).toEqual(
      { n: CUSTOM_FIELD_NUMBER_MAX },
    );
    expect(
      normalizeCustomChanges(all, { n: -CUSTOM_FIELD_NUMBER_MAX }),
    ).toEqual({ n: -CUSTOM_FIELD_NUMBER_MAX });
    expect(normalizeCustomChanges(all, { n: 0 })).toEqual({ n: 0 });
  });

  it.each([NaN, Infinity, -Infinity, '5', true])(
    'refuses %s as a number with the number sentence',
    (value) => {
      expect(sentenceFor('n', value)).toEqual(['Enter a number for Ctc.']);
    },
  );

  it('measures text after trimming: 500 characters inside spaces pass, 501 do not', () => {
    const ok = 'x'.repeat(CUSTOM_FIELD_TEXT_MAX);
    expect(normalizeCustomChanges(all, { t: `  ${ok}  ` })).toEqual({ t: ok });
    expect(sentenceFor('t', `  ${ok}x  `)).toEqual([
      `Keep Languages to ${CUSTOM_FIELD_TEXT_MAX} characters.`,
    ]);
    expect(sentenceFor('t', 7)).toEqual(['Enter text for Languages.']);
  });

  it.each(['2026-02-30', '2026/01/01', '2026-1-1', 20260101])(
    'refuses the date %s with the date sentence',
    (value) => {
      expect(sentenceFor('d', value)).toEqual([
        'Enter a real date for Available, as YYYY-MM-DD.',
      ]);
    },
  );

  it('accepts a leap day and a real date as they are', () => {
    expect(normalizeCustomChanges(all, { d: '2028-02-29' })).toEqual({
      d: '2028-02-29',
    });
    expect(sentenceFor('d', '2027-02-29')).toHaveLength(1);
  });

  it('keeps a stored No as a value, and refuses text and numbers for yes or no', () => {
    expect(normalizeCustomChanges(all, { b: false })).toEqual({ b: false });
    expect(normalizeCustomChanges(all, { b: true })).toEqual({ b: true });
    for (const value of ['yes', 1, 0]) {
      expect(sentenceFor('b', value)).toEqual(['Consent must be yes or no.']);
    }
  });

  it('refuses an option that is not listed, case-sensitively', () => {
    expect(sentenceFor('s', 'C')).toEqual([
      'Choose one of the listed options for Shift.',
    ]);
    expect(sentenceFor('s', 'a')).toHaveLength(1);
    expect(normalizeCustomChanges(all, { s: 'A' })).toEqual({ s: 'A' });
  });

  it('gives the multi-select its own sentences for an unlisted and a repeated option', () => {
    expect(sentenceFor('ms', ['A', 'X'])).toEqual([
      'Choose only listed options for Skills.',
    ]);
    expect(sentenceFor('ms', ['A', 'A'])).toEqual([
      'Choose each option for Skills once.',
    ]);
  });

  it('refuses an email over the limit with the same sentence as an invalid one', () => {
    const long = `${'a'.repeat(CUSTOM_FIELD_TEXT_MAX)}@example.com`;
    expect(sentenceFor('e', long)).toEqual([
      'Enter a valid email address for Alt email.',
    ]);
    expect(sentenceFor('e', 'Not An Email')).toEqual([
      'Enter a valid email address for Alt email.',
    ]);
    expect(sentenceFor('e', 5)).toEqual([
      'Enter an email address for Alt email.',
    ]);
  });

  it('refuses a phone that does not normalise, and stores the normalised form of one that does', () => {
    expect(sentenceFor('p', 'abc')).toEqual([
      'Enter a valid phone number for Alt phone.',
    ]);
    expect(sentenceFor('p', '123')).toHaveLength(1);
    expect(sentenceFor('p', 9876543210)).toEqual([
      'Enter a phone number for Alt phone.',
    ]);
    expect(normalizeCustomChanges(all, { p: '+91 98765-43210' })).toEqual({
      p: '9876543210',
    });
  });

  it('gives the link sentence for a non-http link, and accepts localhost and a query', () => {
    expect(sentenceFor('u', 'ftp://x.com')).toEqual([
      'Enter a web link for Portfolio that starts with http:// or https://.',
    ]);
    expect(sentenceFor('u', 5)).toEqual(['Enter a web link for Portfolio.']);
    expect(
      normalizeCustomChanges(all, {
        u: 'https://example.com/path?q=1',
        t: 'x',
      }),
    ).toEqual({ u: 'https://example.com/path?q=1', t: 'x' });
    expect(normalizeCustomChanges(all, { u: 'http://localhost' })).toEqual({
      u: 'http://localhost',
    });
  });

  it('reports several bad fields together in a 400 with the fields map, leaving good values out', () => {
    let response: unknown;
    try {
      normalizeCustomChanges(all, { n: 'x', ghost: 1, t: 'fine' });
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      response = (error as BadRequestException).getResponse();
    }
    expect(response).toEqual({
      statusCode: 400,
      message: ['Enter a number for Ctc.', FIELD_GONE],
      error: 'Bad Request',
      fields: {
        'customFields.n': ['Enter a number for Ctc.'],
        'customFields.ghost': [FIELD_GONE],
      },
    });
  });

  it('clears a field with an empty list, empty text or null, even when the type would refuse the value', () => {
    expect(
      normalizeCustomChanges(all, { ms: [], t: '   ', b: null, n: '' }),
    ).toEqual({ ms: null, t: null, b: null, n: null });
  });

  it('keeps stored false and zero when reading and applying values', () => {
    expect(readCustomValues({ b: false, n: 0, t: '' })).toEqual({
      b: false,
      n: 0,
      t: '',
    });
    expect(applyCustomChanges({}, { b: false, n: 0 })).toEqual({
      b: false,
      n: 0,
    });
  });

  it('drops nested objects and mixed arrays, keeping lists of text', () => {
    expect(
      readCustomValues({
        a: { x: 1 },
        b: [1, 'x'],
        c: null,
        d: 'ok',
        e: ['p', 'q'],
      }),
    ).toEqual({ d: 'ok', e: ['p', 'q'] });
    expect(readCustomValues('text')).toEqual({});
    expect(readCustomValues(7)).toEqual({});
  });

  describe('filters', () => {
    const [, num, date, flag, shift, multi, , email, phone] = all;

    const rejected = (def: FieldDef, text: string) => {
      try {
        customFilterWhere(def, text);
      } catch (error) {
        return (error as BadRequestException).getResponse();
      }
      throw new Error('expected a 400');
    };

    it('names the number sentence on customValue', () => {
      expect(rejected(num, 'abc')).toEqual({
        statusCode: 400,
        message: ['Enter a number to filter Ctc.'],
        error: 'Bad Request',
        fields: { customValue: ['Enter a number to filter Ctc.'] },
      });
      expect(rejected(num, '')).toMatchObject({
        fields: { customValue: ['Enter a number to filter Ctc.'] },
      });
      expect(rejected(num, 'Infinity')).toMatchObject({
        fields: { customValue: ['Enter a number to filter Ctc.'] },
      });
    });

    it('accepts true or false for a yes or no filter and nothing else', () => {
      expect(customFilterWhere(flag, 'true')).toEqual({
        customFields: { path: ['b'], equals: true },
      });
      expect(rejected(flag, 'yes')).toMatchObject({
        fields: { customValue: ['Choose yes or no for Consent.'] },
      });
    });

    it('refuses an option that is not listed for a single select', () => {
      expect(rejected(shift, 'Z')).toMatchObject({
        fields: {
          customValue: ['Choose one of the listed options for Shift.'],
        },
      });
      expect(rejected(multi, 'Z')).toMatchObject({
        fields: {
          customValue: ['Choose one of the listed options for Skills.'],
        },
      });
    });

    it('matches a date exactly and refuses a month 13', () => {
      expect(customFilterWhere(date, '2026-03-01')).toEqual({
        customFields: { path: ['d'], equals: '2026-03-01' },
      });
      expect(rejected(date, '2026-13-01')).toMatchObject({
        fields: {
          customValue: ['Enter a real date for Available, as YYYY-MM-DD.'],
        },
      });
    });

    it('normalises an email before matching', () => {
      expect(customFilterWhere(email, '  Me@X.COM ')).toEqual({
        customFields: { path: ['e'], equals: 'me@x.com' },
      });
    });

    it('matches partial phone digits with spaces and brackets, a full number exactly, and refuses letters', () => {
      expect(customFilterWhere(phone, '(98765) 43')).toEqual({
        customFields: { path: ['p'], string_contains: '9876543' },
      });
      expect(customFilterWhere(phone, '+91 98765 43210')).toEqual({
        customFields: { path: ['p'], equals: '9876543210' },
      });
      expect(rejected(phone, 'ab12')).toMatchObject({
        fields: {
          customValue: [
            'Enter the digits of a phone number to filter Alt phone.',
          ],
        },
      });
    });
  });

  it('says the field is gone, naming the query key', () => {
    let response: unknown;
    try {
      liveFieldOf([], 'x', 'customFilter');
    } catch (error) {
      response = (error as BadRequestException).getResponse();
    }
    expect(response).toEqual({
      statusCode: 400,
      message: [FIELD_GONE],
      error: 'Bad Request',
      fields: { customFilter: [FIELD_GONE] },
    });
  });

  describe('compareCustom', () => {
    it('puts a missing value last in both directions', () => {
      expect(compareCustom(undefined, 5, 'asc')).toBe(1);
      expect(compareCustom(undefined, 5, 'desc')).toBe(1);
      expect(compareCustom(5, undefined, 'asc')).toBe(-1);
      expect(compareCustom(5, undefined, 'desc')).toBe(-1);
      expect(compareCustom(undefined, undefined, 'asc')).toBe(0);
      expect(compareCustom(undefined, undefined, 'desc')).toBe(0);
    });

    it('orders numbers by value, not as text, and flips for desc', () => {
      expect(compareCustom(2, 10, 'asc')).toBeLessThan(0);
      expect(compareCustom(2, 10, 'desc')).toBeGreaterThan(0);
      expect(compareCustom(3, 3, 'asc')).toBe(0);
    });

    it('orders booleans with No before Yes, flipped for desc', () => {
      expect(compareCustom(false, true, 'asc')).toBeLessThan(0);
      expect(compareCustom(false, true, 'desc')).toBeGreaterThan(0);
    });

    it('falls back to the text of mixed types', () => {
      expect(compareCustom('b', 5, 'asc')).toBe('b'.localeCompare('5'));
    });
  });

  describe('missingRequiredSentence', () => {
    const req = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
      { id: 'c', label: 'C' },
    ];

    it('joins one, two and three missing labels', () => {
      expect(missingRequiredSentence(req, {})).toBe(
        'Fill in A, B and C on the candidate before submitting.',
      );
      expect(missingRequiredSentence(req, { c: 'x' })).toBe(
        'Fill in A and B on the candidate before submitting.',
      );
      expect(missingRequiredSentence(req, { b: 1, c: 'x' })).toBe(
        'Fill in A on the candidate before submitting.',
      );
    });

    it('is null when everything is filled or nothing is required', () => {
      expect(
        missingRequiredSentence(req, { a: 1, b: 'x', c: true }),
      ).toBeNull();
      expect(missingRequiredSentence([], {})).toBeNull();
      expect(missingRequiredSentence([], null)).toBeNull();
    });

    it('counts a stored No and a stored zero as filled', () => {
      expect(
        missingRequiredSentence([{ id: 'f1', label: 'Consent' }], {
          f1: false,
        }),
      ).toBeNull();
      expect(
        missingRequiredSentence([{ id: 'f1', label: 'Ctc' }], { f1: 0 }),
      ).toBeNull();
    });

    it('reads a null stored value as everything missing', () => {
      expect(missingRequiredSentence([{ id: 'a', label: 'A' }], null)).toBe(
        'Fill in A on the candidate before submitting.',
      );
    });
  });

  it('writes booleans, lists and numbers as export text', () => {
    expect(customValueText(true)).toBe('Yes');
    expect(customValueText(false)).toBe('No');
    expect(customValueText(['A', 'B'])).toBe('A, B');
    expect(customValueText(7)).toBe(7);
  });

  describe('assertRequiredFilled (T-2425a)', () => {
    const req = [
      { id: 'a', label: 'Region', required: true },
      { id: 'b', label: 'Tier', required: true },
      { id: 'c', label: 'Notes', required: false },
    ];

    it('is a 400 with one sentence per empty required field, under its id', () => {
      let error: unknown;
      try {
        assertRequiredFilled(req, { c: 'x' });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toEqual({
        statusCode: 400,
        message: ['Fill in Region.', 'Fill in Tier.'],
        error: 'Bad Request',
        fields: {
          'customFields.a': ['Fill in Region.'],
          'customFields.b': ['Fill in Tier.'],
        },
      });
    });

    it.each([
      ['a No, a zero and an empty optional field', { a: false, b: 0 }],
      ['every field filled', { a: 'x', b: ['y'], c: 'z' }],
    ])('passes %s', (_n, values) => {
      expect(() => assertRequiredFilled(req, values)).not.toThrow();
    });

    it('passes when no field is defined', () => {
      expect(() => assertRequiredFilled([], {})).not.toThrow();
    });
  });
});
