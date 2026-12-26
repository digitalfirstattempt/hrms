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
  /^\/partner-candidates\/\{id\}\/call-status$/,
  /^\/job-applications\/\{id\}\/(call-status|convert|convert-and-submit)$/,
  /^\/leads\/\{id\}\/(assign|convert)$/,
  /^\/requirements$/,
  /^\/requirements\/\{id\}(\/archive|\/approve|\/reject|\/status-requests\/\{requestId\}\/approve)?$/,
  /^\/requirements\/\{id\}\/commercial\//,
  /^\/requirements\/\{id\}\/replacement-days-requests\/\{requestId\}\//,
  /^\/requirements\/\{id\}\/.*payout-terms?(\/same)?$/,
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
        block,
        refreshes: /invalidateStageDependents\(queryClient\)/.test(block),
      }))
      .filter((hook) => hook.paths.length > 0),
  );
}

/** Scanned once: reading the whole source tree again in every case timed out on a busy machine. */
const HOOKS = writeHooks();

/** The other writes that change a page of another module, and the helper each must call (T-2508). */
const OTHER_WRITES: [helper: string, rule: RegExp][] = [
  ["invalidateEarnings", /^\/vendor-payouts\/.*/],
  ["invalidateEarnings", /^\/(incentives|incentive-rules)(\/|$)/],
  ["invalidateEarnings", /^\/vendors\/\{id\}\/agreements(\/\{agreementId\}\/void)?$/],
  ["invalidateFinance", /^\/(payments|receipts|write-offs|invoice-notes|billing-disputes|client-deposits)(\/|$)/],
  ["invalidateClients", /^\/clients\/\{clientId\}\/(commercial-terms|site-billing|billing-minimum|staffing-extra-defaults)/],
  ["invalidateClients", /^\/onboarding-owner$/],
  ["invalidateAttendance", /^\/(leave-policy|shifts|attendance-rules)(\/|$)/],
];

describe("writes that change another module's page (T-2508)", () => {
  // A hook calls the helper itself or through a small function of its own file (`useRefreshPayouts`).
  const calls = (hook: { hook: string; block: string }, helper: string) => {
    if (hook.block.includes(`${helper}(`)) return true;
    const source = readFileSync(join(ROOT, hook.hook.split(": ")[0] ?? ""), "utf8");
    const local = [...source.matchAll(/^(?:const|function) (use\w+|refresh\w+)\b[\s\S]*?(?=^(?:export|const|function|type|\/\*\*)|(?![\s\S]))/gm)];
    return local.some(([text, name]) => text.includes(`${helper}(`) && new RegExp(`\\b${name}\\(`).test(hook.block));
  };

  it.each(OTHER_WRITES)("%s is called by every hook that writes %s", (helper, rule) => {
    const hooks = HOOKS.filter((hook) => hook.paths.some((path) => rule.test(path)));
    expect(hooks.length).toBeGreaterThan(0);
    expect(hooks.filter((hook) => !calls(hook, helper)).map((hook) => hook.hook)).toEqual([]);
  });
});

describe("submission writes", () => {
  const writes = HOOKS.filter((hook) => hook.paths.some(isSubmissionWrite));

  it("finds the hooks that write a submission", () => {
    const names = writes.map((hook) => hook.hook.split(": ")[1]);
    expect(names).toEqual(expect.arrayContaining(["useMoveSubmission", "useMoveJoiningStage", "useScheduleInterview", "useSetPostInterviewStatus", "useChangeStageRequest", "useCreateSubmission"]));
    expect(SUBMISSION_WRITES.filter((rule) => !writes.some((hook) => hook.paths.some((path) => rule.test(path))))).toEqual([]);
  });

  it("refreshes every page that shows a submission from each of them", () => {
    expect(writes.filter((hook) => !hook.refreshes).map((hook) => hook.hook)).toEqual([]);
  });
});
