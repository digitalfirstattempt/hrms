import type { KeyRotationReport } from './employee-identity.service.js';
import {
  formatRotationReport,
  mergeReports,
  rotationComplete,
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

describe('mergeReports', () => {
  it('adds the counts and the rows per key id, and keeps the first writing key', () => {
    const a = report({
      rotated: 3,
      skipped: 1,
      failed: 0,
      rowsByKeyId: { '1': 2, '2': 5 },
    });
    const b = report({
      writeKeyId: '9',
      rotated: 4,
      skipped: 0,
      failed: 1,
      rowsByKeyId: { '1': 1, '3': 2 },
    });
    expect(mergeReports(a, b)).toEqual({
      writeKeyId: '2',
      rotated: 7,
      skipped: 1,
      failed: 1,
      rowsByKeyId: { '1': 3, '2': 5, '3': 2 },
    });
  });

  it('does not change its inputs', () => {
    const a = report({ rowsByKeyId: { '1': 2 } });
    const b = report({ rowsByKeyId: { '1': 1, '4': 1 } });
    mergeReports(a, b);
    expect(a.rowsByKeyId).toEqual({ '1': 2 });
    expect(b.rowsByKeyId).toEqual({ '1': 1, '4': 1 });
  });

  it('takes a key id only the second report has as its own count, never NaN', () => {
    const merged = mergeReports(
      report({ rowsByKeyId: {} }),
      report({ rowsByKeyId: { '9': 4 } }),
    );
    expect(merged.rowsByKeyId).toEqual({ '9': 4 });
  });

  it('merges two empty reports into an empty one', () => {
    expect(
      mergeReports(
        report({ rotated: 0, rowsByKeyId: {} }),
        report({ rotated: 0, rowsByKeyId: {} }),
      ).rowsByKeyId,
    ).toEqual({});
  });

  it('a failure in either half keeps the merged report incomplete', () => {
    const merged = mergeReports(report(), report({ failed: 2 }));
    expect(rotationComplete(merged)).toBe(false);
  });
});

describe('formatRotationReport next step', () => {
  it('a failure wins over a skip when both happened', () => {
    expect(
      formatRotationReport(report({ failed: 2, skipped: 1 })).at(-1),
    ).toMatch(/^Not done: some values could not be decrypted/);
  });

  it('marks only the writing key row', () => {
    const lines = formatRotationReport(
      report({ rowsByKeyId: { '1': 1, '2': 3 } }),
    );
    expect(lines).toContain('  1: 1');
    expect(lines).toContain('  2: 3 (writing key)');
  });

  it('importing the module runs nothing (no Nest context is started)', async () => {
    const exit = process.exitCode;
    await import('./identity-rotate.js');
    expect(process.exitCode).toBe(exit);
  });
});
