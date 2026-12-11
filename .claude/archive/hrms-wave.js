export const meta = {
  name: 'hrms-wave',
  description: 'One HRMS wave: build each task in its own worktree with fast checks, review only high-risk diffs, repair serious findings',
  whenToUse: 'Run a batch of independent HRMS tasks in parallel lanes. args: { tasks: [{ id, slug, risk: "high"|"low", gaps: [..] }], templateDb, laneOffset? }',
  phases: [
    { title: 'Build', detail: 'one worktree lane per task, targeted checks, self-review, one pnpm verify' },
    { title: 'Review', detail: 'read-only review, high-risk tasks only' },
    { title: 'Repair', detail: 'only when the review found high or medium problems' },
  ],
}

// Usage: Workflow({ name: 'hrms-wave', args: { templateDb: 'hrms_tpl_b3', tasks: [
//   { id: 'T-2250', slug: 'audit-export', risk: 'high', gaps: ['...'] }, ... ] } })
// Keep tasks small (one concern, under about 20 files). Split anything bigger before you run.
// Before a wave: make the template with the current main migrations and the seed (see the memory guide).

const REPO = '/Users/kamal.swami/Documents/Projects/hrms'
const PG = 'postgresql://hrms:hrms@localhost:5433'
const TASKS = (args && args.tasks) || []
const TEMPLATE_DB = (args && args.templateDb) || 'hrms_tpl'
const OFFSET = (args && args.laneOffset) || 0
if (!TASKS.length) throw new Error('Pass args.tasks: [{ id, slug, risk, gaps }]')

const CHECKS = `Check rules (they override any "run the full suite" wording elsewhere; the parent runs the full verify and the full e2e once on the merged tree):
- One e2e spec: \`pnpm --filter @fa/api exec vitest run --config ./vitest.config.e2e.ts --maxWorkers=3 test/<file>.e2e-spec.ts [more files]\`. NEVER \`pnpm ... test:e2e -- <file>\`: pnpm passes the \`--\` through and vitest then runs all the e2e files (10+ minutes).
- One unit spec: \`pnpm --filter <pkg> exec vitest run --maxWorkers=3 <path>\`. Typecheck or lint one package: \`pnpm --filter <pkg> typecheck\` / \`lint\`.
- Export \`TURBO_CACHE_DIR=${REPO}/.turbo/cache\` (shared cache across worktrees); turbo commands take \`--concurrency=2\`.
- Run \`pnpm verify\` exactly once, at the end. Never the full API e2e, never the browser suite.
- Do not start a second copy of a command still running; run long commands in the foreground with a 600000 ms timeout.`

const SELF_REVIEW = `Before you commit, read your own diff (git diff main...HEAD) once against this list and fix what you find: data scope and role checks in the API (404 outside scope, 403 wrong role), agencyId on every new table or lookup, paginated lists (no unbounded findMany), DTO validation on every body and query, money in paise, a log row for every business state change, migration safe for existing rows, a test for each new rule, every gap above really closed or listed in leftOpen.`

const RESULT = {
  type: 'object',
  properties: {
    id: { type: 'string' }, status: { type: 'string', enum: ['done', 'blocked', 'partial'] },
    branch: { type: 'string' }, worktreePath: { type: 'string' }, summary: { type: 'string' },
    closedGaps: { type: 'array', items: { type: 'string' } }, leftOpen: { type: 'array', items: { type: 'string' } },
    verify: { type: 'string' }, touchedSpecs: { type: 'array', items: { type: 'string' } },
    migration: { type: 'string' }, uiTouched: { type: 'boolean' },
  },
  required: ['id', 'status', 'branch', 'worktreePath', 'summary', 'leftOpen', 'verify', 'uiTouched'],
}
const REVIEW = {
  type: 'object',
  properties: { findings: { type: 'array', items: { type: 'object', properties: {
    severity: { type: 'string', enum: ['high', 'medium', 'low'] }, file: { type: 'string' }, line: { type: 'number' },
    problem: { type: 'string' }, fix: { type: 'string' } }, required: ['severity', 'file', 'problem', 'fix'] } } },
  required: ['findings'],
}

function build(t, i) {
  const lane = OFFSET + i
  const db = 'hrms_' + t.id.toLowerCase().replace('-', '')
  const num = t.id.slice(2)
  return `You implement one task in the First Attempt HRMS repo, in your own fresh git worktree (your cwd). Never edit ${REPO} itself, never touch main, never push, never merge.

Task ${t.id}:
${t.gaps.map(g => '- ' + g).join('\n')}

1. Branch t-${num}-${t.slug} from HEAD. Add the ${t.id} row to TODO.md (doing, Owner workflow-${t.id}) with an acceptance check. Follow-up rows: IDs T-${num}a, T-${num}b, ... Decisions: D-2${num}, D-2${num}a, ... (the extra leading 2 keeps lane decisions clear of older D-<n> numbers; check that grep "^## D-2${num}" docs/decisions.md finds nothing first).
2. Lane: cp ${REPO}/.env .env; set DATABASE_URL=${PG}/${db}, API_PORT=${4120 + lane}, WEB_ORIGIN=http://localhost:${3120 + lane}, NEXT_PUBLIC_API_URL=http://localhost:${4120 + lane}/api/v1. Copy the template: psql "${PG}/postgres" -c 'CREATE DATABASE ${db} TEMPLATE ${TEMPLATE_DB}' (on "being accessed by other users" wait 5 s and retry; never connect to the template, never drop, reset or db push). pnpm install --offline --frozen-lockfile, pnpm db:generate, then pnpm --filter @fa/api exec prisma migrate deploy (applies anything newer than the template). New migration: pnpm db:migrate --name <change>, then ls apps/api/prisma/migrations | tail -3: if yours is not last, rename its folder to one step after the last timestamp before you apply it anywhere else (the folders are dated ahead of the calendar and migrate dev uses today's date; an early folder breaks every fresh database, T-2241a).
3. Copy the nearest existing example of each thing you build. All CLAUDE.md rules apply. DTO or response change: pnpm api:generate. Update decisions/architecture/CLAUDE.md docs when the rules say so. Add unit and e2e tests.
4. ${CHECKS}
5. ${SELF_REVIEW}
6. Set the TODO row done with a Log line (or blocked with why). Format only files you changed (pnpm --filter <pkg> exec prettier --write <files>). Commit with conventional commits and ${t.id}, ending with: Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
7. A gap that needs a business decision: leave it out, add a todo row, list it in leftOpen. UI changed: uiTouched=true (the parent checks the browser).
Return worktreePath (absolute) and touchedSpecs.`
}

function review(t, r) {
  return `Read-only review of ${r.branch} in ${r.worktreePath}: git -C ${r.worktreePath} diff main...${r.branch}. Goal:
${t.gaps.map(g => '- ' + g).join('\n')}
Look for: correctness bugs, API data scope and roles, tenant isolation, unbounded queries, missing validation, money not in paise, migration safety, missing tests, claimed gaps not closed. No tests, no builds, no edits. Real problems only, with file and line.`
}

function repair(t, r, findings) {
  return `Work only in ${r.worktreePath} on ${r.branch} (cd there; never edit ${REPO}, never push or merge). Fix at the root cause:
${findings.map(f => `- [${f.severity}] ${f.file}${f.line ? ':' + f.line : ''}: ${f.problem} Fix: ${f.fix}`).join('\n')}
Skip a wrong finding and say why. Checks: typecheck and lint only the packages you changed, and run only the specs covering the change (task specs: ${(r.touchedSpecs || []).join(', ') || 'see the diff'}). No pnpm verify, no full e2e.
${CHECKS.split('\n').slice(1, 4).join('\n')}
Format only changed files, commit with ${t.id} (end: Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>). Return the same result shape.`
}

const skipped = TASKS.filter(t => t.risk !== 'high').map(t => t.id)
if (skipped.length) log(`No separate review (low risk, self-review only): ${skipped.join(', ')}`)

const results = await pipeline(TASKS,
  (t, _o, i) => agent(build(t, i), { label: `build:${t.id}`, phase: 'Build', isolation: 'worktree', agentType: 'general-purpose', schema: RESULT }),
  async (r, t) => {
    if (!r || !r.branch || t.risk !== 'high') return { impl: r, review: null, repair: null }
    const rev = await agent(review(t, r), { label: `review:${t.id}`, phase: 'Review', schema: REVIEW })
    const serious = rev ? rev.findings.filter(f => f.severity !== 'low') : []
    if (!serious.length) return { impl: r, review: rev, repair: null }
    const fixed = await agent(repair(t, r, serious), { label: `repair:${t.id}`, phase: 'Repair', agentType: 'general-purpose', schema: RESULT })
    return { impl: r, review: rev, repair: fixed }
  })
log('Wave done: ' + results.map(x => x && x.impl ? `${x.impl.id}=${(x.repair || x.impl).status}` : 'failed').join(', '))
return results
