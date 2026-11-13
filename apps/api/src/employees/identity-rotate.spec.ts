import type { KeyRotationReport } from './employee-identity.service.js';
import {
  formatRotationReport,
  rotationComplete,
  mergeReports,
} from './identity-rotate.js';

const report = (over: Partial<KeyRotationReport> = {}): KeyRotationReport => ({
  writeKeyId: '2',
  rotated: 6,
  skipped: 0,
  failed: 0,
  rowsByKeyId: { '2': 3 },
  ...over,
});

describe('identity:rotate report', () => {
  it('is complete when every row is on the writing key', () => {
    expect(rotationComplete(report())).toBe(true);
    expect(rotationComplete(report({ rowsByKeyId: {} }))).toBe(true);
    expect(rotationComplete(report({ rowsByKeyId: { '1': 0, '2': 3 } }))).toBe(
      true,
    );
  });

  it('is not complete while a row is on an old key, was skipped or failed', () => {
    expect(rotationComplete(report({ rowsByKeyId: { '1': 1, '2': 2 } }))).toBe(
      false,
    );
    expect(rotationComplete(report({ skipped: 1 }))).toBe(false);
    expect(rotationComplete(report({ failed: 1 }))).toBe(false);
  });

  it('prints the counts and the rows left per key id, sorted, and says the old keys can go', () => {
    expect(
      formatRotationReport(report({ rowsByKeyId: { '2': 3, '1': 0 } })),
    ).toEqual([
      'Writing key: 2',
      'Re-encrypted 6 value(s); 0 row(s) changed during the run and were skipped; 0 value(s) could not be decrypted.',
      'Rows left per key id:',
      '  1: 0',
      '  2: 3 (writing key)',
      'Done: every value is on the writing key. Keys other than it can be removed from FIELD_ENCRYPTION_KEYS.',
    ]);
  });

  it('says to run again after a skip, and to keep the keys after a failure', () => {
    expect(
      formatRotationReport(report({ skipped: 1, rowsByKeyId: { '1': 1 } })).at(
        -1,
      ),
    ).toBe(
      'Not done: run the command again. Keep the old keys in FIELD_ENCRYPTION_KEYS until no row is left on them.',
    );
    expect(formatRotationReport(report({ failed: 1 })).at(-1)).toMatch(
      /^Not done: some values could not be decrypted/,
    );
  });

  it('says so when nothing is stored', () => {
    expect(formatRotationReport(report({ rowsByKeyId: {} }))).toContain(
      '  (no stored values)',
    );
  });
});

{
  describe('Employees: rotation reports', () => {
    it('merges and prints rotation reports, and says when the old keys can go', () => {
      const a = {
        writeKeyId: '2',
        rotated: 2,
        skipped: 0,
        failed: 0,
        rowsByKeyId: { '2': 3 },
      };
      const b = {
        writeKeyId: '2',
        rotated: 1,
        skipped: 0,
        failed: 0,
        rowsByKeyId: { '2': 1, '1': 0 },
      };
      const merged = mergeReports(a, b);
      expect(merged).toEqual({
        writeKeyId: '2',
        rotated: 3,
        skipped: 0,
        failed: 0,
        rowsByKeyId: { '2': 4, '1': 0 },
      });
      expect(rotationComplete(merged)).toBe(true);
      expect(formatRotationReport(merged)).toEqual([
        'Writing key: 2',
        'Re-encrypted 3 value(s); 0 row(s) changed during the run and were skipped; 0 value(s) could not be decrypted.',
        'Rows left per key id:',
        '  1: 0',
        '  2: 4 (writing key)',
        'Done: every value is on the writing key. Keys other than it can be removed from FIELD_ENCRYPTION_KEYS.',
      ]);
      const left = { ...merged, rowsByKeyId: { '1': 2, '2': 1 } };
      expect(rotationComplete(left)).toBe(false);
      expect(formatRotationReport(left).at(-1)).toContain(
        'run the command again',
      );
      const failed = { ...merged, failed: 1 };
      expect(rotationComplete(failed)).toBe(false);
      expect(formatRotationReport(failed).at(-1)).toContain(
        'could not be decrypted',
      );
      const skipped = { ...merged, skipped: 1 };
      expect(rotationComplete(skipped)).toBe(false);
      const empty = {
        writeKeyId: '1',
        rotated: 0,
        skipped: 0,
        failed: 0,
        rowsByKeyId: {},
      };
      expect(formatRotationReport(empty)).toContain('  (no stored values)');
    });
  });
}
