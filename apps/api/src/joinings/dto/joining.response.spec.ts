import 'reflect-metadata';
import {
  JoiningChangePage,
  JoiningChangeResponse,
  JoiningPage,
  JoiningResponse,
  JoiningSubmissionSummary,
} from './joining.response.js';

/** The property names Swagger documents for a response class (`@ApiProperty` on each field). */
function documented(target: object): string[] {
  const keys: string[] =
    Reflect.getMetadata('swagger/apiModelPropertiesArray', target) ?? [];
  return keys.map((key) => key.replace(/^:/, '')).sort();
}

describe('joining response classes', () => {
  it('documents every field of a joining', () => {
    expect(documented(JoiningResponse.prototype)).toEqual(
      ['id', 'joiningDate', 'submission', 'createdBy', 'createdAt'].sort(),
    );
  });

  it('documents the submission summary and the change row', () => {
    expect(documented(JoiningSubmissionSummary.prototype)).toEqual(
      ['candidate', 'id', 'requirement', 'stage'].sort(),
    );
    expect(documented(JoiningChangeResponse.prototype)).toEqual(
      ['changedBy', 'createdAt', 'fromDate', 'id', 'note', 'toDate'].sort(),
    );
  });

  it('documents the paging envelope of both lists', () => {
    for (const page of [JoiningPage, JoiningChangePage]) {
      expect(documented(page.prototype)).toEqual(
        ['items', 'page', 'pageSize', 'total'].sort(),
      );
    }
  });

  it('holds a joining whose date is set, and a change row with no earlier date', () => {
    const joining: JoiningResponse = Object.assign(new JoiningResponse(), {
      id: '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e',
      joiningDate: '2026-11-03',
    });
    expect(joining.joiningDate).toBe('2026-11-03');

    const first: JoiningChangeResponse = Object.assign(
      new JoiningChangeResponse(),
      { fromDate: null, toDate: '2026-11-03', note: null },
    );
    expect(first.fromDate).toBeNull();
    expect(first.note).toBeNull();
  });
});
