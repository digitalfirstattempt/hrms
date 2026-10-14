import { STAGES } from '@fa/shared';
import {
  averageDays,
  PLACED_STAGE,
  SHORTLISTED_STAGES,
  successPercent,
} from './vendor-performance.service.js';

describe('successPercent', () => {
  it('is placed over supplied with one decimal, and null when nothing was supplied', () => {
    expect(successPercent(1, 7)).toBe(14.3);
    expect(successPercent(3, 3)).toBe(100);
    expect(successPercent(0, 5)).toBe(0);
    expect(successPercent(0, 0)).toBeNull();
  });
});

describe('averageDays', () => {
  it('turns seconds into days with one decimal and keeps null', () => {
    expect(averageDays(3.5 * 86_400)).toBe(3.5);
    expect(averageDays(0)).toBe(0);
    expect(averageDays(null)).toBeNull();
  });
});

describe('stage definitions', () => {
  it('shortlisted is Interview scheduled and later, placed is Joined, both in the pipeline', () => {
    expect(SHORTLISTED_STAGES).toEqual([
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_COMPLETED',
      'SELECTED',
      'JOINED',
    ]);
    expect(SHORTLISTED_STAGES).toContain(PLACED_STAGE);
    for (const stage of SHORTLISTED_STAGES) expect(STAGES).toContain(stage);
  });
});
