import { JOINED_JOINING, JOINED_SUBMISSION } from './joined-joining.js';
import { LIVE_SUBMISSION } from './live-submission.js';

describe('JOINED_SUBMISSION', () => {
  it('is a live submission at stage Joined', () => {
    expect(JOINED_SUBMISSION).toEqual({
      AND: [LIVE_SUBMISSION, { stage: 'JOINED' }],
    });
  });
});

describe('JOINED_JOINING', () => {
  it('is a joining whose submission is live and at Joined, with no date or stage-log term', () => {
    expect(JOINED_JOINING).toEqual({ submission: JOINED_SUBMISSION });
    expect(JSON.stringify(JOINED_JOINING)).not.toContain('stageChanges');
    expect(JSON.stringify(JOINED_JOINING)).not.toContain('joiningDate');
  });
});
