export const meta = {
  name: 'hrms-wave3',
  description: 'HRMS wave (fast): Plan, Build in a worktree with targeted checks, Review+Repair only for high risk. Parent merges and runs verify once.',
  whenToUse: 'args: { tasks: [{ id, slug, risk: "high"|"low", gaps: [..], spec: "Excel clause text" }], templateDb, laneOffset? }',
  phases: [
    { title: 'Plan', detail: 'high risk only, read-only: exact files, tests, spec clauses to satisfy' },
    { title: 'Build', detail: 'worktree lane, targeted typecheck/lint/specs, self-review (no verify)' },
    { title: 'Review', detail: 'read-only: every Excel clause met or not, plus correctness' },
    { title: 'Repair', detail: 'only for unmet clauses or high/medium findings' },
  ],
}

// Usage: Workflow({ name: 'hrms-wave3', args: { templateDb: 'hrms_tpl_w6', migBase: '20261222', tasks: [
//   { id: 'T-2250', slug: 'audit-export', risk: 'high', gaps: ['...'] }, ... ] } })
// Keep tasks small (one concern, under about 20 files). Split anything bigger before you run.
// Before a wave: make the template with the current main migrations and the seed (see the memory guide).

const REPO = '/Users/kamal.swami/Documents/Projects/hrms'
const PG = 'postgresql://hrms:hrms@localhost:5433'
const TASKS = (args && args.tasks) || []
const TEMPLATE_DB = (args && args.templateDb) || 'hrms_tpl'
const MIG_BASE = (args && args.migBase) || '20261222'
const OFFSET = (args && args.laneOffset) || 0
if (!TASKS.length) throw new Error('Pass args.tasks: [{ id, slug, risk, gaps }]')

const CHECKS = `Check rules (they override any "run the full suite" wording elsewhere; the parent runs the full verify once on the merged tree):
- No e2e: do not run or add API e2e specs or Playwright specs (D-22353); the user asks for e2e separately. Unit tests are the gate: write them per the root CLAUDE.md Definition of done (every branch, edge case, thrown error, role and scope case; a failing test first for a bug fix).
- One unit spec: \`pnpm --filter <pkg> exec vitest run --maxWorkers=3 <path>\`. Typecheck or lint one package: \`pnpm --filter <pkg> typecheck\` / \`lint\`.
- Export \`TURBO_CACHE_DIR=${REPO}/.turbo/cache\` (shared cache across worktrees); turbo commands take \`--concurrency=2\`.
- Do NOT run \`pnpm verify\`, the full API unit suite, any e2e or the browser suite: the parent runs verify once on the merged tree. Your gate is: \`pnpm --filter <each changed package> typecheck\` and \`lint\`, the unit specs next to changed files, your e2e specs, and \`pnpm --filter @fa/api exec vitest run src/common/tenant-audit.spec.ts src/openapi.spec.ts src/prisma/enums.spec.ts\` when you touched API services, DTOs or enums.
- Tenant audit ratchet: a new raw \`prisma.user/.client/.vendor/.candidate\` read in a file changes its count in \`src/common/tenant-audit.spec.ts\` and needs a row in \`docs/tenant-audit.md\`; update both in the same change.
- Package rules are short now: read \`<pkg>/CLAUDE.md\` plus only the \`docs/guides/<pkg>/<area>.md\` files for the areas you touch (the planner names them). Do not read whole guides folders.
- Lane setup is ONE command (env, DB from template, deps cloned from main, prisma generate, shared build, migrate deploy): see step 2. Never run \`pnpm install\` yourself unless the setup script says the lockfile differs. After you change packages/shared, run \`pnpm --filter @fa/shared build\` again.
- The worktree guard refuses compound commands (\`cd x && git ...\`, heredocs, paths with \`(app)\` in a chain, xargs). Use plain single commands; for a script, Write it to /tmp and run it. Use \`git -C <path>\` instead of \`cd\`.
- Format only the files you changed (\`pnpm --filter <pkg> exec prettier --write <files>\`). Never \`pnpm --filter <pkg> format\`: it rewrites dozens of unrelated files.
- A hand-written or edited migration: run \`pnpm --filter @fa/api exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script\` against your lane DB at the end; it must print an empty migration. Match onDelete, indexes and constraints in schema.prisma.
- A spec that triggers a runner (a scheduled job that works every due row in the DB) goes in SERIAL_SPECS in vitest.config.e2e.ts.
- Do NOT check the UI in a browser and do not update docs/HRMS_Dev_Tracker.xlsx: the parent does both once after the merge. Set uiTouched=true and list the routes to check in summary.
- Do not start a second copy of a command still running; run long commands in the foreground with a 600000 ms timeout.`

const SELF_REVIEW = `Before you commit, read your own diff (git diff main...HEAD) once against this list and fix what you find: data scope and role checks in the API (404 outside scope, 403 wrong role), agencyId on every new table or lookup, paginated lists (no unbounded findMany), DTO validation on every body and query, money in paise, a log row for every business state change, migration safe for existing rows, a test for each new rule, every gap above really closed or listed in leftOpen.`

const RESULT = {
  type: 'object',
  properties: {
    slowSteps: { type: 'array', items: { type: 'string' } },
    id: { type: 'string' }, status: { type: 'string', enum: ['done', 'blocked', 'partial'] },
    branch: { type: 'string' }, worktreePath: { type: 'string' }, summary: { type: 'string' },
    closedGaps: { type: 'array', items: { type: 'string' } }, leftOpen: { type: 'array', items: { type: 'string' } },
    verify: { type: 'string' }, touchedSpecs: { type: 'array', items: { type: 'string' } },
    migration: { type: 'string' }, uiTouched: { type: 'boolean' },
  },
  required: ['id', 'status', 'branch', 'worktreePath', 'summary', 'leftOpen', 'verify', 'uiTouched'],
}
const PLAN = {
  type: 'object',
  properties: { guides: { type: 'array', items: { type: 'string' } }, files: { type: 'array', items: { type: 'string' } }, tests: { type: 'array', items: { type: 'string' } },
    steps: { type: 'array', items: { type: 'string' } }, clauses: { type: 'array', items: { type: 'string' } },
    ownerDecision: { type: 'string' } },
  required: ['files', 'tests', 'steps', 'clauses'],
}
const REVIEW = {
  type: 'object',
  properties: { clauses: { type: 'array', items: { type: 'object', properties: { clause: { type: 'string' },
    met: { type: 'boolean' }, evidence: { type: 'string' } }, required: ['clause', 'met', 'evidence'] } },
    findings: { type: 'array', items: { type: 'object', properties: {
    severity: { type: 'string', enum: ['high', 'medium', 'low'] }, file: { type: 'string' }, line: { type: 'number' },
    problem: { type: 'string' }, fix: { type: 'string' } }, required: ['severity', 'file', 'problem', 'fix'] } } },
  required: ['clauses', 'findings'],
}


function plan(t) {
  return `Read-only planning for task ${t.id} in ${REPO} (main checkout, do not edit). Spec from the Excel workbook:
${t.spec}
Gaps to close:
${t.gaps.map(g => '- ' + g).join('\n')}
Find the nearest existing example of each thing to build (module, page, DTO, test) and the exact files to touch. Read only the package CLAUDE.md files and the docs/guides/<pkg>/<area>.md files that cover this task (index at the end of each CLAUDE.md). Return: guides (the guide files the builder must read), files (path plus what changes), tests (spec files to add or change), steps (ordered, short), clauses (each testable sentence of the Excel spec this task must satisfy, one per item), ownerDecision (empty, or the one business choice you had to assume and the default you recommend). Keep it under 25 files; if it needs more, say so in steps. Be brief; no code.`
}

function build(t, i, p) {
  const lane = OFFSET + i
  const db = 'hrms_' + t.id.toLowerCase().replace('-', '')
  const num = t.id.slice(2)
  const MIG_TS = `${MIG_BASE}${String(lane).padStart(2, '0')}0000`
  return `You implement one task in the First Attempt HRMS repo, in your own fresh git worktree (your cwd). Never edit ${REPO} itself, never touch main, never push, never merge.

Task ${t.id}:
${t.gaps.map(g => '- ' + g).join('\n')}
Excel spec: ${t.spec}
${p && !p.noPlan ? 'Plan (from a read-only planner; trust it, do not re-explore the codebase beyond these files unless the code contradicts it):\n' + 'Guides to read first: ' + (p.guides || []).join('; ') + '\nFiles: ' + p.files.join('; ') + '\nTests: ' + p.tests.join('; ') + '\nSteps: ' + p.steps.join(' | ') + (p.ownerDecision ? '\nAssumed Owner choice (build this default, log it as a decision "Owner may revise"): ' + p.ownerDecision : '') : 'No planner ran (low-risk task). Find the nearest existing example yourself with grep (rg -l), read only the guides for the area (ls docs/guides/<pkg>), keep exploration short.'}

1. Branch t-${num}-${t.slug} from HEAD. Add the ${t.id} row to TODO.md (doing, Owner workflow-${t.id}) with an acceptance check. Follow-up rows: IDs T-${num}a, T-${num}b, ... Decisions: D-2${num}, D-2${num}a, ... (each a new file docs/decisions/D-2${num}.md plus one index line at the end of docs/decisions.md; check ls docs/decisions/D-2${num}* finds nothing first; never read docs/decisions.md whole, grep it).
2. Lane setup, one command from the worktree root: bash ${REPO}/.claude/workflows/lane-setup.sh ${db} ${TEMPLATE_DB} ${lane} (about 1 minute). Never connect to the template, never drop, reset or db push. New migration: pnpm db:migrate --name <change>, then rename its folder to the timestamp ${MIG_TS}_<change> (this lane's own unique timestamp, later than every folder already in apps/api/prisma/migrations; check with ls | tail -3) before you apply it anywhere else.
3. Copy the nearest existing example of each thing you build. All CLAUDE.md rules apply. DTO or response change: pnpm api:generate. Update decisions/architecture/CLAUDE.md docs when the rules say so. Add thorough unit tests next to every changed file (this is the Test step: run only your specs).
4. ${CHECKS}
5. ${SELF_REVIEW}
6. Set the TODO row done with a Log line, then move the row to docs/history/todo-done.md (append under the matching section) (or blocked with why). Update the linked rows in docs/HRMS_Dev_Tracker.xlsx only if cheap; otherwise list them in the summary and skip. Format only files you changed. Commit with conventional commits and ${t.id}, ending with: Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
7. A gap that needs a business decision beyond the assumed default: leave it out, add a todo row, list it in leftOpen. UI changed: uiTouched=true.
8. slowSteps: list anything that cost you more than ~2 minutes for avoidable reasons (a command, a retry, a wait, a missing tool, a wrong brief). Empty if none.
Return worktreePath (absolute) and touchedSpecs.`
}

function review(t, r, p) {
  return `Read-only review of ${r.branch} in ${r.worktreePath}: git -C ${r.worktreePath} diff main...${r.branch}.
Step 1, compare to the Excel spec: for each clause below say met true/false with file:line evidence (code in the diff or already on main). Do not mark met from the summary; open the code.
Spec: ${t.spec}
Clauses: ${(p && p.clauses ? p.clauses : t.gaps).map(c => '- ' + c).join('\n')}
Step 2, correctness: ${t.risk === 'high' ? 'API data scope and roles, tenant isolation (agencyId), unbounded queries, missing validation, money not in paise, migration safety, missing tests.' : 'obvious bugs and missing tests only.'}
No tests, no builds, no edits. Real problems only.`
}

function repair(t, r, findings, unmet) {
  return `Work only in ${r.worktreePath} on ${r.branch} (cd there; never edit ${REPO}, never push or merge). Fix at the root cause:
${unmet.map(c => `- [spec not met] ${c.clause}: ${c.evidence}`).join('\n')}
${findings.map(f => `- [${f.severity}] ${f.file}${f.line ? ':' + f.line : ''}: ${f.problem} Fix: ${f.fix}`).join('\n')}
Skip a wrong finding and say why. Run only typecheck/lint of changed packages and the specs covering the change (task specs: ${(r.touchedSpecs || []).join(', ') || 'see the diff'}). No pnpm verify, no full e2e.
${CHECKS.split('\n').slice(1, 4).join('\n')}
Format only changed files, commit with ${t.id} (end: Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>). Return the same result shape.`
}

const results = await pipeline(TASKS,
  // Low-risk tasks skip the planner: the builder would re-read the same files anyway.
  (t) => t.risk === 'high' ? agent(plan(t), { label: `plan:${t.id}`, phase: 'Plan', agentType: 'Explore', schema: PLAN }) : { noPlan: true },
  (p, t, i) => agent(build(t, i, p), { label: `build:${t.id}`, phase: 'Build', isolation: 'worktree', agentType: 'general-purpose', schema: RESULT })
    .then(r => ({ p, r })),
  async (x, t) => {
    const { p, r } = x || {}
    if (!r || !r.branch) return { impl: r || null, review: null, repair: null }
    if (t.risk !== 'high') return { impl: r, review: null, repair: null }
    const rev = await agent(review(t, r, p), { label: `review:${t.id}`, phase: 'Review', schema: REVIEW })
    const unmet = rev ? rev.clauses.filter(c => !c.met) : []
    const serious = rev ? rev.findings.filter(f => f.severity !== 'low') : []
    if (!unmet.length && !serious.length) return { impl: r, review: rev, repair: null }
    const fixed = await agent(repair(t, r, serious, unmet), { label: `repair:${t.id}`, phase: 'Repair', agentType: 'general-purpose', schema: RESULT })
    return { impl: r, review: rev, repair: fixed }
  })
log('Wave done: ' + results.map(x => x && x.impl ? `${x.impl.id}=${(x.repair || x.impl).status}` : 'failed').join(', '))
const slow = results.filter(Boolean).flatMap(x => (x.impl && x.impl.slowSteps) || [])
if (slow.length) log('Slow steps to fix before next wave: ' + slow.join(' || '))
return results
