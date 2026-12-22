import { STAGE_LABEL, type Stage } from '@fa/shared';
import { vi } from 'vitest';
import * as candidateRow from '../candidate-import/candidate-import-row.js';
import {
  MIGRATION_STAGE_JOINED,
  convertClientRow,
  convertRequirementRow,
  convertStage,
  migrationStageUnknown,
  type ClientCells,
  type RequirementCells,
} from './data-migration-rows.js';

const client = (over: Partial<ClientCells> = {}): ClientCells => ({
  externalId: 'C1',
  name: 'Deepa Textiles',
  status: '',
  industry: '',
  gstin: '',
  address: '',
  city: '',
  state: '',
  ...over,
});

const job = (over: Partial<RequirementCells> = {}): RequirementCells => ({
  externalId: 'J1',
  clientExternalId: 'C1',
  title: 'Support executive',
  openings: '',
  status: '',
  priority: '',
  location: '',
  description: '',
  ...over,
});

const CLIENT_ID = '3f2b8a52-6f5e-4c61-9d7a-0c1f6f0a1b2c';

describe('convertClientRow', () => {
  it('accepts a name alone', async () => {
    const out = await convertClientRow(client());
    expect(out).toMatchObject({ dto: { name: 'Deepa Textiles' } });
  });

  it('reads a status written as words', async () => {
    const out = await convertClientRow(client({ status: 'On hold' }));
    expect(out).toMatchObject({ dto: { status: 'ON_HOLD' } });
  });

  it('upper-cases a GSTIN and refuses a bad one with a sentence', async () => {
    expect(
      await convertClientRow(client({ gstin: '27aapfu0939f1zv' })),
    ).toMatchObject({ dto: { gstin: '27AAPFU0939F1ZV' } });
    expect(await convertClientRow(client({ gstin: '123' }))).toEqual({
      reason: 'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
    });
  });

  it('refuses an empty name and an unknown status', async () => {
    expect(await convertClientRow(client({ name: '' }))).toEqual({
      reason: 'Enter the client name.',
    });
    expect(await convertClientRow(client({ status: 'asleep' }))).toEqual({
      reason: 'Choose active, on hold or closed.',
    });
  });
});

describe('convertRequirementRow', () => {
  it('defaults the openings to 1 and carries the client id', async () => {
    const out = await convertRequirementRow(job(), CLIENT_ID);
    expect(out).toMatchObject({
      dto: { clientId: CLIENT_ID, title: 'Support executive', openings: 1 },
    });
  });

  it('reads openings, status and priority', async () => {
    const out = await convertRequirementRow(
      job({ openings: '4', status: 'on-hold', priority: 'high' }),
      CLIENT_ID,
    );
    expect(out).toMatchObject({
      dto: { openings: 4, status: 'ON_HOLD', priority: 'HIGH' },
    });
  });

  it('refuses words for openings, zero openings and an empty title', async () => {
    expect(
      await convertRequirementRow(job({ openings: 'many' }), CLIENT_ID),
    ).toEqual({ reason: 'Enter the openings as a whole number.' });
    expect(
      await convertRequirementRow(job({ openings: '0' }), CLIENT_ID),
    ).toEqual({ reason: 'Openings must be 1 or more.' });
    expect(await convertRequirementRow(job({ title: '' }), CLIENT_ID)).toEqual({
      reason: 'Enter the job title.',
    });
  });
});

const defaultName = (stage: Stage) => STAGE_LABEL[stage];

describe('convertStage (T-1030, D-962)', () => {
  it("reads the agency's own stage names before the defaults, and lists them in the refusal (T-2508)", () => {
    // Screening renamed to "CV submitted": the agency's name wins over the other stage's default one.
    const nameOf = (stage: Stage) =>
      stage === 'SELECTED'
        ? 'Offer stage'
        : stage === 'SCREENING'
          ? 'CV submitted'
          : stage === 'CV_SUBMITTED'
            ? 'Profile sent'
            : STAGE_LABEL[stage];
    expect(convertStage('offer STAGE', nameOf)).toBe('SELECTED');
    expect(convertStage('Selected', nameOf)).toBe('SELECTED');
    expect(convertStage('CV submitted', nameOf)).toBe('SCREENING');
    const refused = convertStage('flying', nameOf);
    expect(refused).toEqual({ reason: migrationStageUnknown(nameOf) });
    expect(migrationStageUnknown(nameOf)).toContain('Offer stage');
    expect(migrationStageUnknown(defaultName)).toBe(
      'This stage is not one of Interested, CV submitted, Screening, Interview scheduled, Interview completed, Selected or Dropped.',
    );
  });
  it('reads labels and enum spellings, and empty as Interested', () => {
    expect(convertStage('', defaultName)).toBe('INTERESTED');
    expect(convertStage('CV submitted', defaultName)).toBe('CV_SUBMITTED');
    expect(convertStage('interview-scheduled', defaultName)).toBe(
      'INTERVIEW_SCHEDULED',
    );
    expect(convertStage('DROPPED', defaultName)).toBe('DROPPED');
  });
  it('refuses an unknown stage and Joined', () => {
    expect(convertStage('flying', defaultName)).toEqual({
      reason: migrationStageUnknown(defaultName),
    });
    expect(convertStage('Joined', defaultName)).toEqual({
      reason: MIGRATION_STAGE_JOINED,
    });
  });
});

describe('convertRequirementRow: unexpected errors', () => {
  it('rethrows an error that is not a cell error', async () => {
    const spy = vi.spyOn(candidateRow, 'wholeNumber').mockImplementation(() => {
      throw new Error('x');
    });
    try {
      await expect(
        convertRequirementRow(job({ openings: '2' }), CLIENT_ID),
      ).rejects.toThrow('x');
    } finally {
      spy.mockRestore();
    }
  });

  it.each(['1', '99'])('accepts %s openings', async (openings) => {
    expect(
      await convertRequirementRow(job({ openings }), CLIENT_ID),
    ).toMatchObject({ dto: { openings: Number(openings) } });
  });

  it('refuses a negative or decimal openings cell with a sentence', async () => {
    for (const openings of ['-1', '1.5']) {
      const out = await convertRequirementRow(job({ openings }), CLIENT_ID);
      expect(out).toHaveProperty('reason');
    }
  });

  it('refuses an unknown status and priority with a sentence', async () => {
    expect(
      await convertRequirementRow(job({ status: 'asleep' }), CLIENT_ID),
    ).toHaveProperty('reason');
    expect(
      await convertRequirementRow(job({ priority: 'urgent!' }), CLIENT_ID),
    ).toHaveProperty('reason');
  });
});

describe('convertClientRow: edges', () => {
  it('leaves status out when the cell is empty so the DTO default applies', async () => {
    const out = await convertClientRow(client({ status: '' }));
    expect(out).toHaveProperty('dto');
    if ('dto' in out) expect(out.dto.status).toBeUndefined();
  });

  it('reads on-hold and ON HOLD as ON_HOLD', async () => {
    for (const status of ['on-hold', 'ON HOLD', 'On  Hold']) {
      expect(await convertClientRow(client({ status }))).toMatchObject({
        dto: { status: 'ON_HOLD' },
      });
    }
  });
});

describe('convertStage: edges', () => {
  it('reads any case and mixed spellings', () => {
    expect(convertStage('cv SUBMITTED', defaultName)).toBe('CV_SUBMITTED');
    expect(convertStage('Interview completed', defaultName)).toBe(
      'INTERVIEW_COMPLETED',
    );
    expect(convertStage('interview_scheduled', defaultName)).toBe(
      'INTERVIEW_SCHEDULED',
    );
    expect(convertStage('selected', defaultName)).toBe('SELECTED');
  });

  it('refuses a stage that only looks like one', () => {
    expect(convertStage('cvsubmitted', defaultName)).toEqual({
      reason: migrationStageUnknown(defaultName),
    });
  });
});
