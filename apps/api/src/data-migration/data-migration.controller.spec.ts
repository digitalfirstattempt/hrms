import { DATA_MIGRATION_ROLES, ROLES } from '@fa/shared';
import {
  ExecutionContext,
  ForbiddenException,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { DataMigrationController } from './data-migration.controller.js';
import type { DataMigrationService } from './data-migration.service.js';
import type { DataMigrationUndoService } from './data-migration-undo.service.js';

const user = { id: 'u1', agencyId: 'agency-1', role: 'BOSS' } as SessionUser;

function build() {
  const migration = {
    run: vi.fn(),
    report: vi.fn(),
    preview: vi.fn(),
    summary: vi.fn(),
    runs: vi.fn(),
  };
  const undo = { undo: vi.fn() };
  const webhooks = { emit: vi.fn().mockResolvedValue(undefined) };
  const controller = new DataMigrationController(
    migration as unknown as DataMigrationService,
    undo as unknown as DataMigrationUndoService,
    webhooks as unknown as WebhookDeliveryService,
  );
  return { controller, migration, undo, webhooks };
}

const result = (over: Record<string, unknown> = {}) => ({
  runId: 'run1',
  entity: 'CLIENT',
  created: 4,
  updated: 2,
  skipped: 1,
  failed: 0,
  validateOnly: false,
  rows: [],
  ...over,
});

describe('DataMigrationController roles', () => {
  const guard = new RolesGuard(new Reflector());
  const routes = [
    'preview',
    'run',
    'summary',
    'runs',
    'undo',
    'report',
  ] as const;
  const contextFor = (route: (typeof routes)[number], role: string) =>
    ({
      getHandler: () => DataMigrationController.prototype[route],
      getClass: () => DataMigrationController,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    }) as unknown as ExecutionContext;

  it('lets only the Owner in, on every route', () => {
    expect([...DATA_MIGRATION_ROLES]).toEqual(['BOSS']);
    for (const route of routes) {
      expect(guard.canActivate(contextFor(route, 'BOSS'))).toBe(true);
    }
  });

  it.each(ROLES.filter((role) => role !== 'BOSS'))(
    '%s gets 403 on every route',
    (role) => {
      for (const route of routes) {
        expect(() => guard.canActivate(contextFor(route, role))).toThrow(
          ForbiddenException,
        );
      }
    },
  );
});

describe('DataMigrationController.run', () => {
  it('emits one import.completed webhook for the caller agency when rows were created', async () => {
    const h = build();
    h.migration.run.mockResolvedValue(result());
    const out = await h.controller.run(user, undefined, {
      entity: 'CLIENT',
      mapping: '{}',
    });
    expect(out).toEqual(result());
    expect(h.webhooks.emit).toHaveBeenCalledTimes(1);
    expect(h.webhooks.emit).toHaveBeenCalledWith(
      'import.completed',
      {
        runId: 'run1',
        source: 'data_migration',
        entity: 'CLIENT',
        created: 4,
        skipped: 1,
        failed: 0,
      },
      'agency-1',
    );
  });

  it.each([
    ['a dry run', { runId: null }],
    ['a run that created nothing', { created: 0, updated: 3 }],
  ])('announces nothing for %s', async (_n, over) => {
    const h = build();
    h.migration.run.mockResolvedValue(result(over));
    const out = await h.controller.run(user, undefined, {
      entity: 'CLIENT',
      mapping: '{}',
    });
    expect(h.webhooks.emit).not.toHaveBeenCalled();
    expect(out).toEqual(result(over));
  });

  it('passes the caller, the file and the body to the service', async () => {
    const h = build();
    h.migration.run.mockResolvedValue(result({ runId: null }));
    const file = { originalname: 'x.csv', size: 1, buffer: Buffer.from('a') };
    const body = { entity: 'CLIENT' as const, mapping: '{}' };
    await h.controller.run(user, file, body);
    expect(h.migration.run).toHaveBeenCalledWith(user, file, body);
  });

  it('a service failure is not swallowed and announces nothing', async () => {
    const h = build();
    h.migration.run.mockRejectedValue(new Error('bad'));
    await expect(
      h.controller.run(user, undefined, { entity: 'CLIENT', mapping: '{}' }),
    ).rejects.toThrow('bad');
    expect(h.webhooks.emit).not.toHaveBeenCalled();
  });
});

describe('DataMigrationController.report', () => {
  it('streams the CSV as a UTF-8 attachment with its exact byte length', async () => {
    const h = build();
    const csv = '﻿Row,Name\r\n2,Zoë\r\n';
    h.migration.report.mockResolvedValue({
      fileName: 'migration-clients-2026-12-01.csv',
      csv,
    });
    const out = await h.controller.report(user, 'id1');
    expect(out).toBeInstanceOf(StreamableFile);
    expect(out.getHeaders()).toEqual({
      type: 'text/csv; charset=utf-8',
      length: Buffer.byteLength(csv, 'utf8'),
      disposition: attachmentDisposition('migration-clients-2026-12-01.csv'),
    });
    expect(h.migration.report).toHaveBeenCalledWith(user, 'id1');
  });
});

describe('DataMigrationController pass-through routes', () => {
  it('hands preview, summary, runs and undo to the services with the caller', async () => {
    const h = build();
    h.controller.preview(undefined, { entity: 'CLIENT' });
    expect(h.migration.preview).toHaveBeenCalledWith('CLIENT', undefined);
    h.controller.summary(user);
    expect(h.migration.summary).toHaveBeenCalledWith(user);
    const query = { page: 1, pageSize: 20 };
    h.controller.runs(user, query);
    expect(h.migration.runs).toHaveBeenCalledWith(user, query);
    h.controller.undo(user, 'id1', { reason: 'Wrong file' });
    expect(h.undo.undo).toHaveBeenCalledWith(user, 'id1', {
      reason: 'Wrong file',
    });
  });
});
