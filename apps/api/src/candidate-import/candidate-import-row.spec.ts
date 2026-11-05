import { CANDIDATE_IMPORT_FIELD_KEYS } from '@fa/shared';
import { convertRow, type ImportCells } from './candidate-import-row.js';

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
        ownsTwoWheeler: 'Yes',
        notes: 'Good',
        consent: 'y',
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
      ownsTwoWheeler: true,
      notes: 'Good',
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
  ] as const)('refuses %j with one sentence', async (given, code, reason) => {
    const result = await convertRow(cells(given));
    expect(result).toMatchObject({ code });
    expect('reason' in result && result.reason).toMatch(reason);
  });
});
