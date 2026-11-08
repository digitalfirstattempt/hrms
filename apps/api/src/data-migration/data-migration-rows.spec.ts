import {
  MIGRATION_STAGE_JOINED,
  MIGRATION_STAGE_UNKNOWN,
  convertClientRow,
  convertRequirementRow,
  convertStage,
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

describe('convertStage (T-1030, D-962)', () => {
  it('reads labels and enum spellings, and empty as Interested', () => {
    expect(convertStage('')).toBe('INTERESTED');
    expect(convertStage('CV submitted')).toBe('CV_SUBMITTED');
    expect(convertStage('interview-scheduled')).toBe('INTERVIEW_SCHEDULED');
    expect(convertStage('DROPPED')).toBe('DROPPED');
  });
  it('refuses an unknown stage and Joined', () => {
    expect(convertStage('flying')).toEqual({ reason: MIGRATION_STAGE_UNKNOWN });
    expect(convertStage('Joined')).toEqual({ reason: MIGRATION_STAGE_JOINED });
  });
});
