import type { RunnerTask, RunnerTestSuite } from 'vitest';
import { retireFileUsers } from './helpers.js';

/**
 * Setup file (T-2363b): after a spec file's last test, and before any of its `afterAll` cleanup, takes the file's
 * people out of every notice audience (`retireFileUsers`), so another file writing an agency-wide notice never picks a
 * person this file is about to delete. A file-level `afterEach` is the one hook that runs before a `describe`'s
 * `afterAll`. Files with no `createDeepa` people are untouched.
 */
function runnableTests(suite: RunnerTestSuite): RunnerTask[] {
  return suite.tasks.flatMap((t) =>
    t.type === 'suite' ? runnableTests(t) : t.mode === 'run' ? [t] : [],
  );
}

afterEach(async ({ task }) => {
  const last = runnableTests(task.file).at(-1);
  if (last?.id === task.id) await retireFileUsers();
});
