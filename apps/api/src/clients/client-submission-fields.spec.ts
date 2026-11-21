import { describe, expect, it } from 'vitest';
import {
  normalizeSubmissionFields,
  submissionFieldEditOf,
} from './client-submission-fields.js';

describe('submissionFieldEditOf', () => {
  it('is null when the set did not change, whatever the order', () => {
    expect(submissionFieldEditOf([], [])).toBeNull();
    expect(
      submissionFieldEditOf(['resume', 'skills'], ['skills', 'resume']),
    ).toBeNull();
  });

  it('keeps before and after in allow-list order when it changes', () => {
    expect(submissionFieldEditOf(['skills'], ['resume', 'currentCtc'])).toEqual(
      { fromFields: ['skills'], toFields: ['currentCtc', 'resume'] },
    );
  });

  it('records clearing the list', () => {
    expect(submissionFieldEditOf(['resume'], [])).toEqual({
      fromFields: ['resume'],
      toFields: [],
    });
  });
});

describe('normalizeSubmissionFields', () => {
  it('drops repeats and unknown values and sorts by the allow-list', () => {
    expect(normalizeSubmissionFields(['resume', 'x', 'resume', 'skills'])).toEqual(
      ['skills', 'resume'],
    );
  });
});
