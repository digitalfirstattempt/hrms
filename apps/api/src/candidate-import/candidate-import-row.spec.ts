import { CANDIDATE_IMPORT_FIELD_KEYS } from '@fa/shared';
import {
  convertCustomCells,
  convertRow,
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
