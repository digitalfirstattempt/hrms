import { vendorReplacementMessage } from '../notifications/replacement-notices.service.js';
import {
  staffReviewMessage,
  vendorReviewMessage,
} from './vendor-onboarding-notices.js';

describe('vendor review notices (T-2153, D-22153)', () => {
  it('words each step for the vendor, closing the staff text with a full stop', () => {
    expect(
      vendorReviewMessage({
        step: 'CORRECTION',
        key: 'r:1',
        label: 'PAN card',
        comment: ' The PAN is blurred ',
      }),
    ).toBe(
      'A correction was asked on PAN card: The PAN is blurred. Upload a corrected file under Document requests.',
    );
    expect(vendorReviewMessage({ step: 'APPROVED', key: 'e' })).toBe(
      'Your registration was approved. You can now see the jobs shared with you and put candidates forward.',
    );
    expect(
      vendorReviewMessage({ step: 'REJECTED', key: 'e', reason: 'No GST.' }),
    ).toBe('Your registration was rejected: No GST.');
  });

  it('names the vendor for staff', () => {
    const who = 'Deepa Agency (VEN-0007)';
    expect(staffReviewMessage(who, { step: 'APPROVED', key: 'e' })).toBe(
      'Deepa Agency (VEN-0007) was approved.',
    );
    expect(
      staffReviewMessage(who, {
        step: 'CORRECTION',
        key: 'r',
        label: 'Bank proof',
        comment: 'x',
      }),
    ).toBe('A correction was asked of Deepa Agency (VEN-0007) on Bank proof.');
  });

  it('a vendor replacement reminder of a job not shared with it names only its candidate', () => {
    expect(vendorReplacementMessage('Deepa', null, 3)).toBe(
      'A replacement for Deepa, who left a placement, is due in 3 days or less.',
    );
    expect(vendorReplacementMessage('Deepa', null, 0)).toBe(
      'A replacement for Deepa, who left a placement, is due today or overdue.',
    );
  });
});
