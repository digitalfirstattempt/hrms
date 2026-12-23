import { changedFieldIds, definitionSnapshot } from './custom-field-trail.js';

const ROW = {
  label: 'Languages',
  type: 'SELECT',
  options: ['Hindi', 'Tamil'],
  hint: null,
  sortOrder: 2,
  required: true,
  hiddenFromRoles: ['RECRUITER'],
  requiredAtSubmission: false,
  askOnApplicationForms: false,
};

describe('definitionSnapshot', () => {
  it('keeps the definition and nothing else', () => {
    expect(
      definitionSnapshot({ ...ROW, id: 'f1', agencyId: 'a' } as never),
    ).toEqual({
      ...ROW,
      archivedAt: null,
    });
  });

  it('writes the archive time as ISO text and a missing hint as null', () => {
    const snap = definitionSnapshot({
      ...ROW,
      hint: undefined as never,
      archivedAt: new Date('2026-11-01T10:00:00.000Z'),
    });
    expect(snap).toMatchObject({
      hint: null,
      archivedAt: '2026-11-01T10:00:00.000Z',
    });
  });

  it('copies the lists, so a later edit of the row cannot change the snapshot', () => {
    const options = ['A'];
    const snap = definitionSnapshot({ ...ROW, options });
    options.push('B');
    expect(snap.options).toEqual(['A']);
  });
});

describe('changedFieldIds', () => {
  it('returns ids only, sorted, for added, changed and removed values', () => {
    const ids = changedFieldIds(
      { b: 'old', c: 'same', d: ['x'] },
      { a: 'new', b: 'new', c: 'same' },
    );
    expect(ids).toEqual(['a', 'b', 'd']);
    expect(JSON.stringify(ids)).not.toMatch(/old|new|same/);
  });

  it('is empty when nothing changed, and for empty or malformed stored values', () => {
    expect(changedFieldIds({ a: 1 }, { a: 1 })).toEqual([]);
    expect(changedFieldIds({}, {})).toEqual([]);
    expect(changedFieldIds(null, {})).toEqual([]);
    expect(changedFieldIds({ a: ['x', 'y'] }, { a: ['x', 'y'] })).toEqual([]);
  });

  it('sees a list that differs and a value that changes type', () => {
    expect(changedFieldIds({ a: ['x'], b: 1 }, { a: ['y'], b: '1' })).toEqual([
      'a',
      'b',
    ]);
  });
});
