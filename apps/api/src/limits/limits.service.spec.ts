import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LimitsService } from './limits.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';

/** A database whose raw reads answer by query: the storage sum (`logoSize` is only in it) or the branch count. */
function dbWith(storageBytes: bigint) {
  const sql: string[] = [];
  const db = {
    user: { count: vi.fn().mockResolvedValue(0) },
    agencyUsage: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      sql.push(text);
      expect(values.every((v) => v === AGENCY)).toBe(true);
      return Promise.resolve(
        text.includes('logoSize') ? [{ n: storageBytes }] : [{ n: 0n }],
      );
    }),
  };
  return { db: db as unknown as PrismaService, sql };
}

describe('LimitsService storage', () => {
  it('counts client GST certificate files with the agency files (T-2151c)', async () => {
    const { db, sql } = dbWith(1234n);
    const usage = await new LimitsService(db).usageOf(AGENCY, new Date(), db);
    expect(usage.STORAGE_BYTES).toBe(1234);
    const storage = sql.find((s) => s.includes('logoSize')) ?? '';
    expect(storage).toMatch(
      /sum\(g\."sizeBytes"\) FROM "client_gst_certificates" g\s+JOIN "clients" c ON c\."id" = g\."clientId" WHERE c\."agencyId" = \?/,
    );
  });

  it('counts client document files with the agency files (T-2346)', async () => {
    const { db, sql } = dbWith(1234n);
    await new LimitsService(db).usageOf(AGENCY, new Date(), db);
    const storage = sql.find((s) => s.includes('logoSize')) ?? '';
    expect(storage).toMatch(
      /sum\(d\."sizeBytes"\) FROM "client_documents" d\s+JOIN "clients" c ON c\."id" = d\."clientId" WHERE c\."agencyId" = \?/,
    );
  });

  it('reads no stored files as zero bytes', async () => {
    const { db } = dbWith(0n);
    const usage = await new LimitsService(db).usageOf(AGENCY, new Date(), db);
    expect(usage.STORAGE_BYTES).toBe(0);
  });
});
