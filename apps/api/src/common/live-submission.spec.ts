import {
  LIVE_SUBMISSION,
  SUBMISSION_BRIEF_SELECT,
  submissionSearch,
} from './live-submission.js';

describe('LIVE_SUBMISSION', () => {
  it('needs the submission, its candidate and its requirement all unarchived', () => {
    expect(LIVE_SUBMISSION).toEqual({
      archivedAt: null,
      candidate: { archivedAt: null },
      requirement: { archivedAt: null },
    });
  });
});

describe('SUBMISSION_BRIEF_SELECT', () => {
  it('names the submission, the candidate and the requirement with its client', () => {
    expect(Object.keys(SUBMISSION_BRIEF_SELECT).sort()).toEqual([
      'candidate',
      'id',
      'requirement',
      'stage',
    ]);
    expect(SUBMISSION_BRIEF_SELECT.requirement.select.client).toEqual({
      select: { id: true, name: true },
    });
  });
});

describe('submissionSearch', () => {
  it('matches the candidate name, requirement title or client name, any case', () => {
    const contains = { contains: 'deepa', mode: 'insensitive' };
    expect(submissionSearch('deepa')).toEqual({
      OR: [
        { candidate: { name: contains } },
        { requirement: { title: contains } },
        { requirement: { client: { name: contains } } },
      ],
    });
  });
});
