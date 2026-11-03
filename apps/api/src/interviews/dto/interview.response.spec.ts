import 'reflect-metadata';
import {
  InterviewChangePage,
  InterviewChangeResponse,
  InterviewPage,
  InterviewResponse,
  InterviewSubmissionSummary,
} from './interview.response.js';

/** The property names Swagger documents for a response class (`@ApiProperty` on each field). */
function documented(target: object): string[] {
  const keys: string[] =
    Reflect.getMetadata('swagger/apiModelPropertiesArray', target) ?? [];
  return keys.map((key) => key.replace(/^:/, '')).sort();
}

describe('interview response classes', () => {
  it('documents every field of an interview round', () => {
    expect(documented(InterviewResponse.prototype)).toEqual(
      [
        'id',
        'round',
        'scheduledAt',
        'status',
        'location',
        'interviewerName',
        'notes',
        'submission',
        'createdBy',
        'createdAt',
      ].sort(),
    );
  });

  it('documents the submission summary and the change row', () => {
    expect(documented(InterviewSubmissionSummary.prototype)).toEqual(
      ['candidate', 'id', 'requirement', 'stage'].sort(),
    );
    expect(documented(InterviewChangeResponse.prototype)).toEqual(
      [
        'changedBy',
        'createdAt',
        'fromScheduledAt',
        'fromStatus',
        'id',
        'note',
        'toScheduledAt',
        'toStatus',
      ].sort(),
    );
  });

  it('documents the paging envelope of both lists', () => {
    for (const page of [InterviewPage, InterviewChangePage]) {
      expect(documented(page.prototype)).toEqual(
        ['items', 'page', 'pageSize', 'total'].sort(),
      );
    }
  });

  it('holds a round with nullable fields left empty', () => {
    const round: InterviewResponse = Object.assign(new InterviewResponse(), {
      id: '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e',
      round: 2,
      scheduledAt: '2026-11-03T10:00:00.000Z',
      status: 'SCHEDULED',
      location: null,
      interviewerName: null,
      notes: null,
    });
    expect(round.location).toBeNull();
    expect(round.interviewerName).toBeNull();
    expect(round.notes).toBeNull();
  });

  it('holds the first change row, which has no previous time or status', () => {
    const first: InterviewChangeResponse = Object.assign(
      new InterviewChangeResponse(),
      {
        id: '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d',
        fromScheduledAt: null,
        toScheduledAt: '2026-11-03T10:00:00.000Z',
        fromStatus: null,
        toStatus: 'SCHEDULED',
        note: null,
      },
    );
    expect(first.fromScheduledAt).toBeNull();
    expect(first.fromStatus).toBeNull();
  });
});
