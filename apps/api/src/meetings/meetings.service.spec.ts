import { BadRequestException } from '@nestjs/common';
import { invitedMessage, otherAttendees } from './meetings.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const A = '0b2e5f1a-3c4d-4e6f-8a9b-1c2d3e4f5a6b';
const B = '1c3f6a2b-4d5e-4f70-9bac-2d3e4f5a6b7c';

describe('otherAttendees', () => {
  it('drops the organiser and duplicates', () => {
    expect(otherAttendees([A, ME, B, A], ME)).toEqual([A, B]);
  });

  it('needs someone other than the organiser', () => {
    expect(() => otherAttendees([ME], ME)).toThrow(
      new BadRequestException(
        'Invite at least one person other than yourself.',
      ),
    );
  });
});

describe('invitedMessage', () => {
  it('shows the start in Asia/Kolkata time', () => {
    // 04:30 UTC is 10:00 in India.
    expect(
      invitedMessage(
        'Deepa',
        'Weekly review',
        new Date('2026-10-09T04:30:00Z'),
      ),
    ).toBe('Deepa invited you to Weekly review on 9 Oct, 10:00 am');
  });
});
