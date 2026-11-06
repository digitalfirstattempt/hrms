import { describe, expect, it } from 'vitest';
import {
  firstUndoConflict,
  type UndoLink,
  type UndoRecord,
} from './data-migration-undo.js';

const at = (ms: number) => new Date(1_700_000_000_000 + ms);
const links: UndoLink[] = [
  { externalId: 'C-1', recordId: 'a', settledAt: at(100) },
  { externalId: 'C-2', recordId: 'b', settledAt: at(200) },
];
const rec = (id: string, over: Partial<UndoRecord> = {}): UndoRecord => ({
  id,
  label: `"Deepa ${id}"`,
  archivedAt: null,
  updatedAt: at(50),
  inUse: null,
  ...over,
});
const map = (...records: UndoRecord[]) =>
  new Map(records.map((r) => [r.id, r]));

describe('firstUndoConflict', () => {
  it('is null when every record is untouched since the import', () => {
    expect(
      firstUndoConflict('CLIENT', links, map(rec('a'), rec('b'))),
    ).toBeNull();
  });

  it('allows a write at the very moment of the stamp', () => {
    expect(
      firstUndoConflict(
        'CLIENT',
        links,
        map(rec('a', { updatedAt: at(100) }), rec('b')),
      ),
    ).toBeNull();
  });

  it('names the first changed record in import order', () => {
    expect(
      firstUndoConflict(
        'CLIENT',
        links,
        map(rec('a', { updatedAt: at(101) }), rec('b', { updatedAt: at(500) })),
      ),
    ).toBe(
      'The client "Deepa a" (old id C-1) was changed after the import, so it cannot be undone.',
    );
  });

  it('names an archived, a missing and an in-use record', () => {
    expect(
      firstUndoConflict(
        'REQUIREMENT',
        links,
        map(rec('a', { archivedAt: at(300) }), rec('b')),
      ),
    ).toContain('was archived after the import');
    expect(firstUndoConflict('CANDIDATE', links, map(rec('a')))).toBe(
      'The candidate with old id C-2 no longer exists, so this import cannot be undone.',
    );
    expect(
      firstUndoConflict(
        'CLIENT',
        links,
        map(
          rec('a'),
          rec('b', { inUse: 'has the job "Cook", which is not archived' }),
        ),
      ),
    ).toBe(
      'The client "Deepa b" (old id C-2) has the job "Cook", which is not archived, so it cannot be undone.',
    );
  });
});
