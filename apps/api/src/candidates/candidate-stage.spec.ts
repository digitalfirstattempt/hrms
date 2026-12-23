import {
  submissionScope,
  submissionTotalsScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { hasSubmissionWhere } from './candidate-stage.js';

const agencyId = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

describe('hasSubmissionWhere', () => {
  const caller = { agencyId, id: ME, role: 'TL' as const, reportsToId: null };

  it.each([
    ['submissionScope', submissionScope(caller)],
    ['submissionTotalsScope', submissionTotalsScope(caller)],
  ])(
    'asks for one live submission in the given scope (%s) that matches every filter',
    (_name, scope) => {
      expect(
        hasSubmissionWhere(scope, [
          { stage: 'DROPPED' },
          { requirementId: 'r1' },
        ]),
      ).toEqual({
        submissions: {
          some: {
            AND: [
              scope,
              LIVE_SUBMISSION,
              { stage: 'DROPPED' },
              { requirementId: 'r1' },
            ],
          },
        },
      });
    },
  );
});
