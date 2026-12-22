import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

/** The staff API writes that change a submission, or the candidate, job, interview, joining, offer, replacement or bill it is shown with (T-2507). */
const SUBMISSION_WRITES = [
  /^\/submissions(\/|$)/,
  /^\/stage-change-requests(\/|$)/,
  /^\/interviews(\/|$)/,
  /^\/joinings(\/\{id\})?($|\/documents|\/billing-days)/,
  /^\/replacement-cases(\/|$)/,
  /^\/offer-letters(\/|$)/,
  /^\/candidates(\/\{id\}(\/archive)?)?$/,
  /^\/candidates\/import$/,
  /^\/candidates\/\{candidateId\}\/(contacts|merge|merges|reassign)(\/|$)/,
  /^\/candidate-contacts\/bulk$/,
  /^\/job-applications\/\{id\}\/(call-status|convert|convert-and-submit)$/,
  /^\/leads\/\{id\}\/(assign|convert)$/,
  /^\/requirements\/\{id\}(\/archive|\/status-requests\/\{requestId\}\/approve)?$/,
  /^\/invoices(\/\{id\}\/void)?$/,
];

const isSubmissionWrite = (path: string) => SUBMISSION_WRITES.some((rule) => rule.test(path));

/** Each hook of the staff app that sends a write: its name, the write paths in it and whether it calls the shared refresh. The vendor portal is another person's session. */
function writeHooks() {
  const files = globSync(["app/(app)/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}"], { cwd: ROOT }).filter((file) => !file.includes(".spec."));
  return files.flatMap((file) =>
    readFileSync(join(ROOT, file), "utf8")
      .split(/^(?=(?:export )?(?:async )?function )/m)
      .map((block) => ({
        hook: `${file}: ${/^(?:export )?(?:async )?function (\w+)/.exec(block)?.[1] ?? "module"}`,
        paths: [...block.matchAll(/api\.(?:POST|PUT|PATCH|DELETE)\(\s*"([^"]+)"/g)].map((match) => match[1] ?? ""),
        refreshes: /invalidateStageDependents\(queryClient\)/.test(block),
      }))
      .filter((hook) => hook.paths.length > 0),
  );
}

describe("submission writes", () => {
  const writes = writeHooks().filter((hook) => hook.paths.some(isSubmissionWrite));

  it("finds the hooks that write a submission", () => {
    const names = writes.map((hook) => hook.hook.split(": ")[1]);
    expect(names).toEqual(expect.arrayContaining(["useMoveSubmission", "useMoveJoiningStage", "useScheduleInterview", "useSetPostInterviewStatus", "useChangeStageRequest", "useCreateSubmission"]));
    expect(SUBMISSION_WRITES.filter((rule) => !writes.some((hook) => hook.paths.some((path) => rule.test(path))))).toEqual([]);
  });

  it("refreshes every page that shows a submission from each of them", () => {
    expect(writes.filter((hook) => !hook.refreshes).map((hook) => hook.hook)).toEqual([]);
  });
});
