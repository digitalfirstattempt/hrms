import { configDefaults, defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

// Specs whose requests or jobs notify people outside their own agency (T-1932, D-2032): every platform admin (support
// requests, agency registrations) or the Owners of every agency (the rate escalation and agreement renewal sweeps).
// Other files create such people and delete them in their `afterAll`, so a notice insert could hit a person deleted
// mid-request (a foreign-key 409), and a private agency cannot help. Also the specs that start a platform backup
// (data recovery, plan limits): only one runs at a time, so two files at once got "A backup is already running".
// These files run after the rest, one at a time.
const SERIAL_SPECS = [
  'test/support-requests.e2e-spec.ts',
  'test/agency-registration.e2e-spec.ts',
  'test/rate-escalation-notices.e2e-spec.ts',
  'test/data-recovery.e2e-spec.ts',
  'test/plan-limits.e2e-spec.ts',
  // These publish vendor agreement versions, which every agency's vendors read as the version in force (T-2066): a
  // file running beside them saw its accepted version 1 go stale (409) mid-test.
  'test/vendor-agreement-gate.e2e-spec.ts',
  'test/vendor-agreement-pdf.e2e-spec.ts',
  // Publishing also tells every active vendor in the database (T-2201).
  'test/vendor-agreement-notices.e2e-spec.ts',
  // `ScheduledReportRunner.runDue` runs every due schedule in the database, so two files that drive it would send and
  // fail each other's schedules (T-2300).
  'test/scheduled-reports.e2e-spec.ts',
  'test/saved-builder-reports.e2e-spec.ts',
  // `ReplacementNoticeRunner.tick` sweeps every agency's due payouts and tells their vendors and staff (T-2342).
  'test/vendor-payout-notices-vendor.e2e-spec.ts',
  // Races three writers on one claw-back row lock and expects exactly one 200 and two 409s (T-2349). In the parallel
  // run one writer now and then answered neither (most likely a waiter passing Prisma's 5 s transaction limit on a
  // loaded machine, a 503 by design); it passes every time alone. About 9 s.
  'test/vendor-clawback-netting.e2e-spec.ts',
];

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    // Refuses a non-loopback DATABASE_URL or production before any test touches the database.
    globalSetup: ['./test/global-setup.ts'],
    // Opt-in `E2E_NOW` clock for date-dependent runs (T-799); does nothing when unset.
    // `retire-file-users.ts` archives a file's people after its last test, before its cleanup deletes them (T-2363b).
    setupFiles: ['./test/fake-now.ts', './test/retire-file-users.ts'],
    // The 39 files run in parallel on one database, and every sign-in is an argon2id check, so a
    // test's first request can take several seconds while the other files are still starting
    // (T-031). The 5 s default failed 1 full run in about 10 with a timeout in some file's first
    // test, never an assertion. A hung test still fails, 60 s later. A `beforeAll` builds an agency, six
    // people (six argon2id hashes) and their sessions, and failed at 30 s in ten files when other lanes
    // loaded the machine (T-968, D-991), so hooks get 120 s.
    testTimeout: 60_000,
    // Each file boots the whole Nest app, so the default (one worker per core but one) took every core
    // and loaded the one Postgres (T-2350, D-22350). Half the cores by default; `E2E_MAX_WORKERS` overrides.
    maxWorkers: process.env.E2E_MAX_WORKERS ?? '50%',
    hookTimeout: 120_000,
    // A portless web origin, as in production, so the session cookies keep their production names
    // (`fa_session`, `fa_vendor_session`) whatever port the lane's `.env` gives the web app (D-065).
    // The suite talks to the API with supertest, never a browser, so it shares no cookie jar.
    // The audit tables refuse UPDATE and DELETE (T-2154, D-22154). Only the spec's own client (`bootApp`'s `prisma`,
    // `test/helpers.ts`) lets its cleanup DELETEs past; the app's connections carry no bypass, as in production.
    env: {
      WEB_ORIGIN: 'http://localhost',
    },
    // Opt-in (T-024): only active with `--coverage` (`pnpm test:e2e:cov`), so a plain run is unchanged.
    coverage: {
      provider: 'v8',
      include: ['src/common/data-scope.ts'],
      reporter: ['text'],
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['**/*.e2e-spec.ts'],
          exclude: [...configDefaults.exclude, ...SERIAL_SPECS],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: 'serial',
          include: SERIAL_SPECS,
          sequence: { groupOrder: 1 },
          fileParallelism: false,
        },
      },
    ],
  },
});
