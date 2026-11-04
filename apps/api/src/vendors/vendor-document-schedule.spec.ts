import { describe, expect, it } from 'vitest';
import { documentNoticeKey, reviewDay } from './vendor-document-schedule.js';

const clock = {
  startedOn: '2026-01-10',
  reviewIntervalDays: 30,
  expiresOn: null,
  changeReportedOn: null,
};

describe('reviewDay (D-249)', () => {
  it('is the interval after the clock started', () => {
    expect(reviewDay(clock)).toBe('2026-02-09');
  });

  it('is the expiry day when that is sooner', () => {
    expect(reviewDay({ ...clock, expiresOn: '2026-01-20' })).toBe('2026-01-20');
    expect(reviewDay({ ...clock, expiresOn: '2026-06-01' })).toBe('2026-02-09');
  });

  it('is the day a change was reported, ahead of the interval', () => {
    expect(reviewDay({ ...clock, changeReportedOn: '2026-01-15' })).toBe(
      '2026-01-15',
    );
  });

  it('still stops at an expiry earlier than a reported change', () => {
    expect(
      reviewDay({
        ...clock,
        changeReportedOn: '2026-01-15',
        expiresOn: '2026-01-12',
      }),
    ).toBe('2026-01-12');
  });
});

describe('documentNoticeKey (D-251)', () => {
  it('differs per due period of the same document', () => {
    expect(documentNoticeKey('d1', '2026-02-09')).not.toBe(
      documentNoticeKey('d1', '2026-03-01'),
    );
  });
});
