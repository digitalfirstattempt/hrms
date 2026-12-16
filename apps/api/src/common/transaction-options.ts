import { Prisma } from '../generated/prisma/client.js';

/**
 * Options for a read-only `$transaction` that runs many queries against one snapshot (reports,
 * dashboard, leaderboards, vendor performance, the billable list). Prisma's default is a 5 s
 * timeout and a 2 s wait for a connection; a busy pool or a big scope passes that and the request
 * dies with P2028 / P2024. Give the transaction room (D-046).
 */
export const READ_TRANSACTION = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  timeout: 60_000,
  maxWait: 10_000,
} as const;

/**
 * Options for a write `$transaction` that loops over many rows (a payroll run of up to 2000
 * payslips). The default 5 s timeout ends it with P2028 (503) on a big run (D-046).
 */
export const BULK_WRITE_TRANSACTION = {
  timeout: 120_000,
  maxWait: 10_000,
} as const;
