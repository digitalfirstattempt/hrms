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

  it('names every missing field in a fixed order', () => {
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
      'This candidate is not ready to submit. Add: resume, experience, current location, current CTC, expected CTC, notice period.',
    );
  });
});
