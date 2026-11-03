import { type GateCandidate, gateProblem } from './submission-gates.js';

const complete: GateCandidate = {
  resumeKey: 'r.pdf',
  currentLocation: 'Pune',
  experienceMonths: 0,
  currentCtcPaise: 0,
  expectedCtcPaise: 0,
  noticePeriodDays: 0,
};

describe('gateProblem', () => {
  it('passes a complete candidate, and zero is a real value for experience, CTC and notice', () => {
    expect(gateProblem(complete)).toBeNull();
  });

  it('names every missing field and who can close the gap', () => {
    expect(
      gateProblem({
        resumeKey: null,
        currentLocation: '  ',
        experienceMonths: null,
        currentCtcPaise: null,
        expectedCtcPaise: null,
        noticePeriodDays: null,
      }),
    ).toBe(
      'This candidate is not ready to submit. Upload the resume. Ask First Attempt to complete: experience, current location, current CTC, expected CTC, notice period.',
    );
  });

  it('asks only for the resume when that is all that is missing', () => {
    expect(gateProblem({ ...complete, resumeKey: null })).toBe(
      'This candidate is not ready to submit. Upload the resume.',
    );
  });

  it('asks only First Attempt when the resume is there', () => {
    expect(gateProblem({ ...complete, noticePeriodDays: null })).toBe(
      'This candidate is not ready to submit. Ask First Attempt to complete: notice period.',
    );
  });
});
