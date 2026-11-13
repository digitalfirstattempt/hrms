import { reconciliationCsv, purgedReconciliationCsv } from './data-migration-report.js';
import {
  convertClientRow,
  convertRequirementRow,
  convertStage,
  MIGRATION_STAGE_JOINED,
  MIGRATION_STAGE_UNKNOWN,
  type RequirementCells,
} from './data-migration-rows.js';

const BOM = '﻿';
const outcome = (over: Record<string, unknown> = {}) => ({
  row: 2,
  externalId: 'C1',
  outcome: 'CREATED' as const,
  reason: 'Added.',
  cells: ['C1', 'Deepa Traders'],
  ...over,
});

describe('reconciliationCsv', () => {
  it('writes a header, a line per row with the result in words, and no person column when nobody was named', () => {
    const csv = reconciliationCsv(['Id', 'Name'], [outcome(), outcome({ row: 3, externalId: 'C2', outcome: 'FAILED', reason: 'Bad, name' })]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(`${BOM}Row,Id in the old system,Result,Why,Id,Name`);
    expect(lines[1]).toBe('2,C1,Created,Added.,C1,Deepa Traders');
    expect(lines[2]).toContain('"Bad, name"');
    expect(lines.at(-1)).toBe('');
  });

  it('adds the person column, named by the entity, as soon as one row names someone', () => {
    const csv = reconciliationCsv(['Id'], [outcome({ person: 'Asha' }), outcome({ row: 3 })], 2, 'Manager');
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(`${BOM}Row,Id in the old system,Result,Why,Manager,Id`);
    expect(lines[1]).toBe('2,C1,Created,Added.,Asha,C1,Deepa Traders');
    expect(lines[2]).toBe('3,C1,Created,Added.,,C1,Deepa Traders');
  });

  it('adds a closing line when fewer rows were recorded than the file held', () => {
    const csv = reconciliationCsv(['Id'], [outcome()], 5);
    expect(csv).toContain('Incomplete: only 1 of 5 source rows were recorded.');
    expect(reconciliationCsv(['Id'], [outcome()], 1)).not.toContain('Incomplete');
  });
});

describe('purgedReconciliationCsv', () => {
  it('says details were purged, on the UTC day, with the counts that were kept', () => {
    const csv = purgedReconciliationCsv(['Id', 'Name'], new Date('2026-11-05T10:00:00Z'), {
      created: 10,
      updated: 2,
      skipped: 3,
      failed: 1,
      sourceRows: 16,
    });
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(`${BOM}Id,Name`);
    expect(lines[1]).toContain('cleared on 2026-11-05');
    expect(lines[1]).toContain('16 source rows, 10 created, 2 updated, 3 skipped, 1 failed.');
  });

  it('leaves the updated count out when there were none or it is not tracked', () => {
    const csv = purgedReconciliationCsv(['Id'], new Date('2026-11-05T10:00:00Z'), {
      created: 1,
      skipped: 0,
      failed: 0,
      sourceRows: 1,
    });
    expect(csv).not.toContain('updated');
  });
});

describe('row conversion edges', () => {
  const job: RequirementCells = {
    externalId: 'J1',
    clientExternalId: 'C1',
    title: 'Support executive',
    openings: '',
    status: '',
    priority: '',
    location: '',
    description: '',
  };

  it('refuses openings that are not a whole number with its own sentence', async () => {
    await expect(convertRequirementRow({ ...job, openings: 'two' }, 'client1')).resolves.toEqual({
      reason: 'Enter the openings as a whole number.',
    });
  });

  it('reads enum cells written with spaces or dashes and defaults openings to 1', async () => {
    const out = await convertRequirementRow({ ...job, status: 'on-hold', priority: 'high' }, '11111111-1111-4111-8111-111111111111');
    expect(out).toMatchObject({ dto: { openings: 1, status: 'ON_HOLD', priority: 'HIGH', clientId: '11111111-1111-4111-8111-111111111111' } });
  });

  it('gives the first validation sentence for a bad client row', async () => {
    const out = await convertClientRow({
      externalId: 'C1',
      name: '',
      status: '',
      industry: '',
      gstin: '',
      address: '',
      city: '',
      state: '',
    });
    expect(out).toHaveProperty('reason');
    expect((out as { reason: string }).reason.length).toBeGreaterThan(0);
  });

  it('reads a stage by label, enum, dashes or case, and refuses Joined and unknown stages', () => {
    expect(convertStage('')).toBe('INTERESTED');
    expect(convertStage('CV submitted')).toBe('CV_SUBMITTED');
    expect(convertStage('cv-submitted')).toBe('CV_SUBMITTED');
    expect(convertStage('INTERVIEW_COMPLETED')).toBe('INTERVIEW_COMPLETED');
    expect(convertStage('selected')).toBe('SELECTED');
    expect(convertStage('Joined')).toEqual({ reason: MIGRATION_STAGE_JOINED });
    expect(convertStage('Hired')).toEqual({ reason: MIGRATION_STAGE_UNKNOWN });
  });
});
