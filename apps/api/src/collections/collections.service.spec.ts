import { indiaDay } from '../common/date-only.js';
import { focusWhere } from './collections.service.js';

// T-861 (D-177, D-179): the focus filters meet on the promised day, which counts as not yet missed.
describe('focusWhere', () => {
  const today = indiaDay(new Date());
  const day = new Date(`${today}T00:00:00.000Z`);

  it('treats a promise for today as committed and one before today as missed', () => {
    expect(focusWhere('COMMITTED', today)).toEqual({
      commitments: { some: { status: 'OPEN', promisedOn: { gte: day } } },
    });
    expect(focusWhere('MISSED', today)).toEqual({
      commitments: { some: { status: 'OPEN', promisedOn: { lt: day } } },
    });
  });

  it('counts only open commitments and escalations', () => {
    expect(focusWhere('NO_COMMITMENT', today)).toEqual({
      commitments: { none: { status: 'OPEN' } },
    });
    expect(focusWhere('ESCALATED', today)).toEqual({
      collectionEscalations: { some: { status: 'OPEN' } },
    });
  });
});
