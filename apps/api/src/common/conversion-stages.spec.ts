import { STAGES } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import {
  PLACED_STAGE,
  reachedStage,
  SELECTED_STAGES,
  SHORTLISTED_STAGES,
} from './conversion-stages.js';

describe('conversion stages', () => {
  it('uses only real pipeline stages', () => {
    for (const s of [...SHORTLISTED_STAGES, ...SELECTED_STAGES, PLACED_STAGE]) {
      expect(STAGES).toContain(s);
    }
  });

  it('nests selected inside shortlisted and ends at placed', () => {
    for (const s of SELECTED_STAGES) expect(SHORTLISTED_STAGES).toContain(s);
    expect(SELECTED_STAGES).toContain(PLACED_STAGE);
    expect(PLACED_STAGE).toBe('JOINED');
  });
});

describe('reachedStage', () => {
  it('matches the current stage or a stage-log move to one of the stages', () => {
    expect(reachedStage(['SELECTED', 'JOINED'])).toEqual({
      OR: [
        { stage: { in: ['SELECTED', 'JOINED'] } },
        { stageChanges: { some: { toStage: { in: ['SELECTED', 'JOINED'] } } } },
      ],
    });
  });

  it('copies the list so a later change to the input cannot leak in', () => {
    const input: ('SELECTED' | 'JOINED')[] = ['SELECTED'];
    const where = reachedStage(input) as {
      OR: [{ stage: { in: unknown[] } }, unknown];
    };
    input.push('JOINED');
    expect(where.OR[0].stage.in).toEqual(['SELECTED']);
  });

  it('handles an empty list', () => {
    expect(reachedStage([])).toEqual({
      OR: [
        { stage: { in: [] } },
        { stageChanges: { some: { toStage: { in: [] } } } },
      ],
    });
  });
});
