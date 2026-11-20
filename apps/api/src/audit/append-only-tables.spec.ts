import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APPEND_ONLY_TABLES,
  MUTABLE_AUDIT_SOURCES,
} from './append-only-tables.js';
import { AUDIT_SOURCES } from './audit.sources.js';

// T-2154, D-22154: every audit table is append-only in the database, or named with the reason it is not.
describe('append-only audit tables', () => {
  const dir = join(process.cwd(), 'prisma/migrations');
  const sql = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => readFileSync(join(dir, d.name, 'migration.sql'), 'utf8'))
    .join('\n');
  const triggered = new Set(
    [
      ...sql.matchAll(
        /BEFORE UPDATE OR DELETE ON "([a-z_]+)"\s+FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"\(\)/g,
      ),
    ].map((m) => m[1]),
  );

  it('has a trigger for every listed table and lists every triggered table', () => {
    expect([...triggered].sort()).toEqual([...APPEND_ONLY_TABLES].sort());
  });

  it('covers every Audit Center source table, and keeps the two lists apart', () => {
    const listed = new Set<string>(APPEND_ONLY_TABLES);
    const mutable = Object.keys(MUTABLE_AUDIT_SOURCES);
    expect(mutable.filter((t) => listed.has(t))).toEqual([]);
    const missing = [...new Set(AUDIT_SOURCES.map((s) => s.table))].filter(
      (t) => !listed.has(t) && !(t in MUTABLE_AUDIT_SOURCES),
    );
    expect(missing).toEqual([]);
  });

  it('refuses both writes unless the bypass setting is given', () => {
    const fn = sql.slice(
      sql.indexOf('CREATE FUNCTION "audit_log_append_only"'),
    );
    expect(fn).toContain("current_setting('fa.audit_log_bypass', true)");
    expect(fn).toContain(
      "bypass = 'delete' AND (TG_OP = 'DELETE' OR pg_trigger_depth() > 1)",
    );
    expect(fn).toContain("RAISE EXCEPTION '% is append-only', TG_TABLE_NAME");
  });
});
