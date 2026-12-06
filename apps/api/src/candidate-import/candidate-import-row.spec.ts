import { CANDIDATE_IMPORT_FIELD_KEYS } from '@fa/shared';
import {
  CellError,
  convertCustomCells,
  convertRow,
  importDay,
  importGender,
  importSource,
  wholeNumber,
  type ImportCells,
} from './candidate-import-row.js';
import type { FieldDef } from '../custom-fields/custom-fields.js';

function cells(given: Partial<ImportCells>): ImportCells {
  const all = {} as ImportCells;
  for (const key of CANDIDATE_IMPORT_FIELD_KEYS) all[key] = given[key] ?? '';
  return all;
}

const base = { name: 'Deepa', phone: '+91 98765 43210' };

describe('convertRow', () => {
  it('turns a full row into the same values POST /candidates stores', async () => {
    const result = await convertRow(
      cells({
        ...base,
        email: 'Deepa@Example.TEST',
        currentCompany: 'Acme',
        experienceMonths: '30',
        currentCtc: '4,50,000',
        expectedCtc: '600000.5',
        noticePeriodDays: '15',
        currentLocation: 'Pune',
        education: 'B.Com',
        skills: 'Tally, GST',
        ownsTwoWheeler: 'Yes',
        notes: 'Good',
        consent: 'y',
        dateOfBirth: '10/03/1995',
        gender: 'F',
        source: 'Walk-in',
      }),
    );
    if ('reason' in result) throw new Error(result.reason);
    expect(result.consent).toBe(true);
    expect(result.dto).toMatchObject({
      name: 'Deepa',
      phone: '9876543210',
      email: 'deepa@example.test',
      currentCompany: 'Acme',
      experienceMonths: 30,
      currentCtcPaise: 45_000_000,
      expectedCtcPaise: 60_000_050,
      noticePeriodDays: 15,
      currentLocation: 'Pune',
      education: 'B.Com',
      skills: 'Tally, GST',
      ownsTwoWheeler: true,
      notes: 'Good',
      dateOfBirth: '1995-03-10',
      gender: 'FEMALE',
      source: 'WALK_IN',
    });
  });

  it('reads an ISO birth date and a source by its label or key', async () => {
    const result = await convertRow(
      cells({
        ...base,
        dateOfBirth: '1995-3-9',
        gender: 'male',
        source: 'job portal',
      }),
    );
    if ('reason' in result) throw new Error(result.reason);
    expect(result.dto).toMatchObject({
      dateOfBirth: '1995-03-09',
      gender: 'MALE',
      source: 'PORTAL',
    });
  });

  it('leaves out empty optional cells and treats a consent "no" as nothing to record', async () => {
    const result = await convertRow(cells({ ...base, consent: 'no' }));
    if ('reason' in result) throw new Error(result.reason);
    expect(result.consent).toBe(false);
    expect(result.dto.email).toBeNull();
    expect(result.dto.experienceMonths).toBeUndefined();
  });

  it.each([
    [{ ...base, phone: '12345' }, 'INVALID_PHONE', /10-digit mobile/],
    [{ ...base, name: '' }, 'INVALID', /full name/],
    [{ ...base, email: 'nope' }, 'INVALID', /valid email/],
    [{ ...base, experienceMonths: '2.5' }, 'INVALID', /whole months/],
    [{ ...base, experienceMonths: '9999' }, 'INVALID', /at most 600/],
    [{ ...base, currentCtc: 'lots' }, 'INVALID', /current CTC in rupees/],
    [{ ...base, expectedCtc: '-5' }, 'INVALID', /expected CTC in rupees/],
    [{ ...base, noticePeriodDays: '400' }, 'INVALID', /at most 365/],
    [{ ...base, ownsTwoWheeler: 'maybe' }, 'INVALID', /yes or no/],
    [{ ...base, consent: 'maybe' }, 'INVALID', /Consent must be yes or no/],
    [{ ...base, dateOfBirth: '31/02/1995' }, 'INVALID', /date of birth as/],
    [
      { ...base, dateOfBirth: '01/01/2999' },
      'INVALID',
      /cannot be in the future/,
    ],
    [{ ...base, gender: 'x' }, 'INVALID', /male, female or other/],
    [{ ...base, source: 'newspaper' }, 'INVALID', /Source must be/],
  ] as const)('refuses %j with one sentence', async (given, code, reason) => {
    const result = await convertRow(cells(given));
    expect(result).toMatchObject({ code });
    expect('reason' in result && result.reason).toMatch(reason);
  });
});

describe('convertCustomCells', () => {
  const defs: FieldDef[] = [
    { id: 'n', label: 'Shift hours', type: 'NUMBER', options: [] },
    { id: 'b', label: 'Night shift', type: 'BOOLEAN', options: [] },
    { id: 'd', label: 'Available from', type: 'DATE', options: [] },
    { id: 's', label: 'Grade', type: 'SELECT', options: ['A', 'B'] },
    { id: 't', label: 'Remark', type: 'TEXT', options: [] },
  ];

  it('reads a multi-choice cell as options separated by semicolons, and the new text types', () => {
    const more: FieldDef[] = [
      { id: 'm', label: 'Skills', type: 'MULTISELECT', options: ['A', 'B'] },
      { id: 'e', label: 'Alt email', type: 'EMAIL', options: [] },
      { id: 'p', label: 'Alt phone', type: 'PHONE', options: [] },
    ];
    expect(
      convertCustomCells(more, {
        m: ' A ; B;',
        e: 'X@Y.CO',
        p: '+91 98765 43210',
      }),
    ).toEqual({
      values: { m: ['A', 'B'], e: 'x@y.co', p: '9876543210' },
    });
    // A cell of only separators clears the field instead of failing.
    expect(convertCustomCells(more, { m: ' ; ' })).toEqual({ values: {} });
    expect(convertCustomCells(more, { m: 'A;Z' })).toHaveProperty('reason');
    expect(convertCustomCells(more, { e: 'nope' })).toHaveProperty('reason');
  });

  it('reads each cell by its field type and skips empty cells', () => {
    expect(
      convertCustomCells(defs, {
        n: '8.5',
        b: 'Yes',
        d: '2026-12-01',
        s: 'A',
        t: ' ok ',
      }),
    ).toEqual({
      values: { n: 8.5, b: true, d: '2026-12-01', s: 'A', t: 'ok' },
    });
    expect(convertCustomCells(defs, { n: '', b: 'no' })).toEqual({
      values: { b: false },
    });
  });

  it('gives the form sentence for a value that does not fit', () => {
    expect(convertCustomCells(defs, { n: 'abc' })).toEqual({
      reason: 'Enter a number for Shift hours.',
    });
    expect(convertCustomCells(defs, { b: 'maybe' })).toEqual({
      reason: 'Night shift must be yes or no.',
    });
    expect(convertCustomCells(defs, { d: '2026-02-31' })).toEqual({
      reason: 'Enter a real date for Available from, as YYYY-MM-DD.',
    });
    expect(convertCustomCells(defs, { s: 'Z' })).toEqual({
      reason: 'Choose one of the listed options for Grade.',
    });
  });
});

describe('convertRow, CTC and date edges', () => {
  it('refuses a rupee CTC with more than nine whole digits, and accepts nine', async () => {
    const over = await convertRow(cells({ ...base, currentCtc: '1234567890' }));
    expect(over).toMatchObject({ code: 'INVALID' });
    expect('reason' in over && over.reason).toMatch(/current CTC in rupees/);
    // 9 whole digits pass the import's own check (the DTO decides the bound after that).
    const nine = await convertRow(cells({ ...base, expectedCtc: '123456789' }));
    expect('reason' in nine && nine.reason).not.toMatch(
      /expected CTC in rupees/,
    );
  });

  it('reads a rupee CTC to exact paise with integer maths', async () => {
    const result = await convertRow(
      cells({
        ...base,
        currentCtc: '450000.5',
        expectedCtc: '₹ 4,50,000.05',
      }),
    );
    if ('reason' in result) throw new Error(result.reason);
    expect(result.dto.currentCtcPaise).toBe(45_000_050);
    expect(result.dto.expectedCtcPaise).toBe(45_000_005);
  });

  it('pins that a rupee CTC with a trailing dot or three decimals is refused', async () => {
    for (const bad of ['450000.', '450000.555']) {
      const result = await convertRow(cells({ ...base, currentCtc: bad }));
      expect(result).toMatchObject({ code: 'INVALID' });
    }
  });

  it('refuses a whole-number experience over nine digits', async () => {
    const result = await convertRow(
      cells({ ...base, experienceMonths: '1234567890' }),
    );
    expect(result).toMatchObject({ code: 'INVALID' });
    expect('reason' in result && result.reason).toMatch(/whole months/);
  });

  it('refuses a birth date that matches neither the ISO nor the Indian shape', async () => {
    const result = await convertRow(
      cells({ ...base, dateOfBirth: 'March 10 1995' }),
    );
    expect(result).toMatchObject({ code: 'INVALID' });
    expect('reason' in result && result.reason).toMatch(/date of birth as/);
  });

  it.each([
    ['10-03-1995', '1995-03-10'],
    ['10.3.1995', '1995-03-10'],
    ['1995-3-5', '1995-03-05'],
  ])('reads the birth date %s as %s', async (typed, stored) => {
    const result = await convertRow(cells({ ...base, dateOfBirth: typed }));
    if ('reason' in result) throw new Error(result.reason);
    expect(result.dto.dateOfBirth).toBe(stored);
  });

  it('accepts a past birth date and refuses one next year', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const ok = await convertRow(cells({ ...base, dateOfBirth: '1990-01-01' }));
    expect('dto' in ok).toBe(true);
    const future = await convertRow(
      cells({ ...base, dateOfBirth: `${Number(today.slice(0, 4)) + 1}-01-01` }),
    );
    expect('reason' in future && future.reason).toMatch(
      /cannot be in the future/,
    );
  });
});

describe('importDay', () => {
  const msg = 'Enter the date of birth as YYYY-MM-DD or DD/MM/YYYY.';

  it('returns undefined for an empty cell', () => {
    expect(importDay('', msg)).toBeUndefined();
  });

  it.each([
    ['5/3/1995', '1995-03-05'],
    ['5.3.1995', '1995-03-05'],
    ['5-3-1995', '1995-03-05'],
    ['1995-03-05', '1995-03-05'],
    ['29/02/2000', '2000-02-29'],
  ])('reads %s as %s', (typed, stored) => {
    expect(importDay(typed, msg)).toBe(stored);
  });

  it.each(['1995-02-30', '31/04/1995', '29/02/1999', '1995-13-01', '0/3/1995'])(
    'refuses the calendar day %s with the given sentence',
    (typed) => {
      expect(() => importDay(typed, msg)).toThrow(new CellError(msg));
    },
  );

  it('refuses text that matches neither shape with the sentence it was given', () => {
    expect(() => importDay('March 5 1995', 'Custom sentence.')).toThrow(
      new CellError('Custom sentence.'),
    );
  });

  it('refuses a date after today with the future sentence, and accepts a past day', () => {
    expect(() => importDay('2999-01-01', msg)).toThrow(
      'The date of birth cannot be in the future.',
    );
    expect(importDay('1900-01-01', msg)).toBe('1900-01-01');
  });
});

describe('importGender', () => {
  const msg = 'Gender must be male, female or other.';

  it.each([
    ['Female', 'FEMALE'],
    ['F', 'FEMALE'],
    ['MALE', 'MALE'],
    ['m', 'MALE'],
    ['O', 'OTHER'],
    ['Other', 'OTHER'],
  ])('reads %s as %s regardless of case', (typed, stored) => {
    expect(importGender(typed, msg)).toBe(stored);
  });

  it('returns undefined for an empty cell and refuses an unknown word', () => {
    expect(importGender('', msg)).toBeUndefined();
    expect(() => importGender('unknown', msg)).toThrow(new CellError(msg));
  });
});

describe('importSource', () => {
  it('reads the key form and the label form to the same source', () => {
    expect(importSource('WALK_IN', 'x')).toBe('WALK_IN');
    expect(importSource('Walk-in', 'x')).toBe('WALK_IN');
    expect(importSource('walk in', 'x')).toBe('WALK_IN');
    expect(importSource('PORTAL', 'x')).toBe('PORTAL');
    expect(importSource('Job portal', 'x')).toBe('PORTAL');
  });

  it('returns undefined for an empty cell and refuses an unknown source with its sentence', () => {
    expect(importSource('', 'x')).toBeUndefined();
    expect(() => importSource('Newspaper', 'Pick a source.')).toThrow(
      new CellError('Pick a source.'),
    );
  });
});

describe('wholeNumber', () => {
  it('reads empty as not given, 0 and nine digits as numbers', () => {
    expect(wholeNumber('', 'm')).toBeUndefined();
    expect(wholeNumber('0', 'm')).toBe(0);
    expect(wholeNumber('999999999', 'm')).toBe(999_999_999);
  });

  it.each(['-1', '1.5', 'abc', '1,000', '1234567890'])(
    'refuses %s with the given sentence',
    (typed) => {
      expect(() => wholeNumber(typed, 'Whole please.')).toThrow(
        new CellError('Whole please.'),
      );
    },
  );
});

describe('convertRow, more cell edges', () => {
  it('strips commas, spaces and the rupee sign from a CTC before reading it', async () => {
    const result = await convertRow(
      cells({ ...base, currentCtc: ' 4 50 000 ', expectedCtc: '₹4,50,000' }),
    );
    if ('reason' in result) throw new Error(result.reason);
    expect(result.dto.currentCtcPaise).toBe(45_000_000);
    expect(result.dto.expectedCtcPaise).toBe(45_000_000);
  });

  it('reads a zero CTC to zero paise, not to not-given', async () => {
    const result = await convertRow(cells({ ...base, currentCtc: '0' }));
    if ('reason' in result) throw new Error(result.reason);
    expect(result.dto.currentCtcPaise).toBe(0);
  });

  it('refuses a ten-digit CTC with the exact CTC sentence', async () => {
    expect(
      await convertRow(cells({ ...base, expectedCtc: '1234567890' })),
    ).toEqual({
      reason: 'Enter the expected CTC in rupees a year, for example 450000.',
      code: 'INVALID',
    });
  });

  it('refuses a nine-digit CTC that is over the paise bound with the DTO sentence', async () => {
    const result = await convertRow(
      cells({ ...base, currentCtc: '999999999' }),
    );
    expect(result).toEqual({
      reason: 'The current CTC is too large.',
      code: 'INVALID',
    });
  });

  it('leaves blank optional cells unset on the DTO so the defaults apply', async () => {
    const result = await convertRow(cells(base));
    if ('reason' in result) throw new Error(result.reason);
    for (const key of [
      'experienceMonths',
      'currentCtcPaise',
      'expectedCtcPaise',
      'noticePeriodDays',
      'ownsTwoWheeler',
      'dateOfBirth',
      'gender',
      'source',
    ]) {
      expect(Reflect.get(result.dto, key)).toBeUndefined();
    }
    expect(result.consent).toBe(false);
  });

  it('records consent only for a yes word, in any case', async () => {
    for (const word of ['YES', 'Y', 'yes']) {
      const result = await convertRow(cells({ ...base, consent: word }));
      expect(result).toMatchObject({ consent: true });
    }
  });
});

describe('convertCustomCells, more edges', () => {
  const defs: FieldDef[] = [
    { id: 'n', label: 'Shift hours', type: 'NUMBER', options: [] },
    { id: 'b', label: 'Night shift', type: 'BOOLEAN', options: [] },
    { id: 'm', label: 'Skills', type: 'MULTISELECT', options: ['A', 'B'] },
  ];

  it('answers a cell for a field that no longer exists with the field-gone sentence', () => {
    expect(convertCustomCells(defs, { gone: 'x' })).toEqual({
      reason: 'This field no longer exists.',
    });
  });

  it('passes number text the pattern rejects (1e5, 1.) to the form rules as text', () => {
    for (const typed of ['1e5', '1.', '.5', '1,5']) {
      expect(convertCustomCells(defs, { n: typed })).toEqual({
        reason: 'Enter a number for Shift hours.',
      });
    }
  });

  it('reads a negative and a zero number', () => {
    expect(convertCustomCells(defs, { n: '-3.5' })).toEqual({
      values: { n: -3.5 },
    });
    expect(convertCustomCells(defs, { n: '0' })).toEqual({ values: { n: 0 } });
  });

  it('reads yes and no words in any case to true and false and refuses other text', () => {
    expect(convertCustomCells(defs, { b: 'YES' })).toEqual({
      values: { b: true },
    });
    expect(convertCustomCells(defs, { b: 'NO' })).toEqual({
      values: { b: false },
    });
    expect(convertCustomCells(defs, { b: 'maybe' })).toEqual({
      reason: 'Night shift must be yes or no.',
    });
  });

  it('turns a multi-select cell of only semicolons into no value', () => {
    expect(convertCustomCells(defs, { m: ' ; ; ' })).toEqual({ values: {} });
  });

  it('returns no values for no cells', () => {
    expect(convertCustomCells(defs, {})).toEqual({ values: {} });
  });
});
