import { ParseUUIDPipe, StreamableFile } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import {
  DISBURSEMENT_ROLES,
  PERMISSION_MODULES,
  ROLES,
  SETTLEMENT_ROLES,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import {
  PERMISSION_KEY,
  type RequiredPermission,
} from '../permissions/require-permission.decorator.js';
import { PayrollDisbursementsController } from './payroll-disbursements.controller.js';
import type { PayrollDisbursementsService } from './payroll-disbursements.service.js';
import { SettlementPaymentsController } from './settlement-payments.controller.js';
import type { SettlementPaymentsService } from './settlement-payments.service.js';

const USER = { id: 'u-1', role: 'ACCOUNTS' } as unknown as SessionUser;

/** The route handlers of a controller class, by name. */
function routes(controller: { prototype: object }): string[] {
  return Object.getOwnPropertyNames(controller.prototype).filter(
    (name) => name !== 'constructor',
  );
}
function permissionOf(
  controller: { prototype: object },
  name: string,
): RequiredPermission | undefined {
  const handler: unknown = Reflect.get(controller.prototype, name);
  return Reflect.getMetadata(PERMISSION_KEY, handler as object);
}

describe('PayrollDisbursementsController access (D-341)', () => {
  const expected: Record<string, string> = {
    reconciliation: 'view',
    reconciliationExport: 'export',
    list: 'view',
    bankFilePreview: 'view',
    bankFile: 'export',
    statementPreview: 'view',
    statementImport: 'create',
    approve: 'approve',
    revokeApproval: 'approve',
    record: 'create',
    batch: 'create',
    reverse: 'delete',
  };

  it('puts a payroll_disbursements permission on every route, the right action each', () => {
    expect(routes(PayrollDisbursementsController).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    for (const [name, action] of Object.entries(expected)) {
      expect(
        permissionOf(PayrollDisbursementsController, name),
        name,
      ).toMatchObject({ module: 'payroll_disbursements', action });
    }
  });

  it('has no class-level @Roles: the permission matrix is the only role gate, so it must be Owner and Accounts alone', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, PayrollDisbursementsController),
    ).toBeUndefined();
    const { defaults, grantable } = PERMISSION_MODULES.payroll_disbursements;
    const others = ROLES.filter(
      (role) => !(DISBURSEMENT_ROLES as readonly Role[]).includes(role),
    );
    expect(others).toEqual(
      expect.arrayContaining(['MANAGER', 'TL', 'RECRUITER']),
    );
    for (const action of new Set(Object.values(expected))) {
      const key = action as keyof typeof defaults;
      // Neither a default nor a grant can reach a Manager, a TL or a Recruiter.
      expect(defaults[key], action).toEqual([...DISBURSEMENT_ROLES]);
      expect(grantable[key], action).toEqual([...DISBURSEMENT_ROLES]);
      for (const role of others) {
        expect((defaults[key] as readonly Role[]).includes(role)).toBe(false);
      }
    }
  });
});

describe('SettlementPaymentsController access (T-1092)', () => {
  it('limits the whole controller to the settlement roles and every route to a permission', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, SettlementPaymentsController),
    ).toEqual([...SETTLEMENT_ROLES]);
    expect(SETTLEMENT_ROLES).not.toContain('MANAGER');
    expect(SETTLEMENT_ROLES).not.toContain('TL');
    expect(SETTLEMENT_ROLES).not.toContain('RECRUITER');
    expect(routes(SettlementPaymentsController).sort()).toEqual([
      'list',
      'pay',
      'reverse',
    ]);
    expect(permissionOf(SettlementPaymentsController, 'list')).toMatchObject({
      module: 'payroll_disbursements',
      action: 'view',
    });
    expect(permissionOf(SettlementPaymentsController, 'pay')).toMatchObject({
      module: 'payroll_disbursements',
      action: 'create',
    });
    expect(permissionOf(SettlementPaymentsController, 'reverse')).toMatchObject(
      {
        module: 'payroll_disbursements',
        action: 'delete',
      },
    );
  });

  it('hands the session user and the body to the service', async () => {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      pay: vi.fn().mockResolvedValue('paid'),
      reverse: vi.fn().mockResolvedValue('reversed'),
    };
    const controller = new SettlementPaymentsController(
      service as unknown as SettlementPaymentsService,
    );
    const query = { month: '2026-11', page: 1, pageSize: 20 };
    const body = { reason: 'x' };
    expect(await controller.list(USER, query)).toBe('page');
    expect(
      await controller.pay(
        USER,
        body as unknown as Parameters<typeof controller.pay>[1],
      ),
    ).toBe('paid');
    expect(await controller.reverse(USER, 'id-1', body)).toBe('reversed');
    expect(service.list).toHaveBeenCalledWith(USER, query);
    expect(service.reverse).toHaveBeenCalledWith(USER, 'id-1', body);
  });

  it('checks the payment id of a reversal as a UUID', () => {
    expectUuidPipe(SettlementPaymentsController, 'reverse');
  });
});

function expectUuidPipe(controller: object, name: string) {
  const args = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    controller,
    name,
  ) as Record<string, { data?: string; pipes: unknown[] }>;
  const idArg = Object.values(args).find((arg) => arg.data === 'id');
  expect(idArg?.pipes).toContain(ParseUUIDPipe);
}

describe('PayrollDisbursementsController handlers', () => {
  function build() {
    const service = {
      reconciliation: vi.fn().mockResolvedValue('recon'),
      reconciliationExport: vi.fn(),
      list: vi.fn().mockResolvedValue('list'),
      bankFilePreview: vi.fn().mockResolvedValue('preview'),
      bankFile: vi.fn(),
      statementPreview: vi.fn().mockResolvedValue('dry'),
      statementImport: vi.fn().mockResolvedValue('real'),
      approve: vi.fn().mockResolvedValue('approved'),
      revoke: vi.fn().mockResolvedValue('revoked'),
      record: vi.fn().mockResolvedValue('recorded'),
      batch: vi.fn().mockResolvedValue('batched'),
      reverse: vi.fn().mockResolvedValue('reversed'),
    };
    const controller = new PayrollDisbursementsController(
      service as unknown as PayrollDisbursementsService,
    );
    return { service, controller };
  }

  it('answers a CSV file as an attachment whose length is its UTF-8 bytes, not its characters', async () => {
    const { service, controller } = build();
    const csv = '﻿Month,Name\r\n2026-10,Dépa ₹\r\n';
    service.reconciliationExport.mockResolvedValue({
      fileName: 'disbursement-reconciliation-2026-10.csv',
      csv,
    });
    const file = await controller.reconciliationExport(USER, {
      month: '2026-10',
    });
    expect(file).toBeInstanceOf(StreamableFile);
    expect(file.getHeaders()).toEqual({
      type: 'text/csv; charset=utf-8',
      length: Buffer.byteLength(csv, 'utf8'),
      disposition: attachmentDisposition(
        'disbursement-reconciliation-2026-10.csv',
      ),
    });
    expect(Buffer.byteLength(csv, 'utf8')).toBeGreaterThan(csv.length);
    expect(service.reconciliationExport).toHaveBeenCalledWith(USER, {
      month: '2026-10',
    });
  });

  it('answers the bank file the same way and passes the layout through, leaving the default to the service', async () => {
    const { service, controller } = build();
    service.bankFile.mockResolvedValue({
      fileName: 'bank-file-sbi-2026-10.csv',
      csv: 'Sr No\r\n',
    });
    const file = await controller.bankFile(USER, {
      month: '2026-10',
      layout: 'SBI',
    });
    expect(file.getHeaders()).toMatchObject({
      type: 'text/csv; charset=utf-8',
      length: 7,
      disposition: attachmentDisposition('bank-file-sbi-2026-10.csv'),
    });
    expect(service.bankFile).toHaveBeenLastCalledWith(USER, '2026-10', 'SBI');
    await controller.bankFile(USER, { month: '2026-10' });
    expect(service.bankFile).toHaveBeenLastCalledWith(
      USER,
      '2026-10',
      undefined,
    );
  });

  it('reads the preview month from the cost report query', async () => {
    const { service, controller } = build();
    expect(await controller.bankFilePreview(USER, { month: '2026-10' })).toBe(
      'preview',
    );
    expect(service.bankFilePreview).toHaveBeenCalledWith(USER, '2026-10');
  });

  it('passes the upload through unchanged, a missing one too, for both statement routes', async () => {
    const { service, controller } = build();
    const upload = { originalname: 'a.csv', size: 1, buffer: Buffer.from('x') };
    expect(await controller.statementPreview(USER, upload)).toBe('dry');
    expect(await controller.statementImport(USER, upload)).toBe('real');
    expect(service.statementPreview).toHaveBeenCalledWith(USER, upload);
    expect(service.statementImport).toHaveBeenCalledWith(USER, upload);
    await controller.statementPreview(USER, undefined);
    await controller.statementImport(USER, undefined);
    expect(service.statementPreview).toHaveBeenLastCalledWith(USER, undefined);
    expect(service.statementImport).toHaveBeenLastCalledWith(USER, undefined);
  });

  it('hands every other route the session user and the validated body or query', async () => {
    const { service, controller } = build();
    const query = { month: '2026-10', page: 1, pageSize: 20 };
    expect(await controller.reconciliation(USER, query)).toBe('recon');
    expect(
      await controller.list(USER, { payslipId: 'p', page: 1, pageSize: 20 }),
    ).toBe('list');
    expect(await controller.approve(USER, { month: '2026-10' })).toBe(
      'approved',
    );
    expect(
      await controller.revokeApproval(USER, { payslipIds: ['p'], reason: 'x' }),
    ).toBe('revoked');
    const record = { payslipId: 'p' } as Parameters<
      typeof controller.record
    >[1];
    expect(await controller.record(USER, record)).toBe('recorded');
    const batch = { payslipIds: ['p'] } as Parameters<
      typeof controller.batch
    >[1];
    expect(await controller.batch(USER, batch)).toBe('batched');
    expect(await controller.reverse(USER, 'id-1', { reason: 'x' })).toBe(
      'reversed',
    );
    expect(service.reconciliation).toHaveBeenCalledWith(USER, query);
    expect(service.record).toHaveBeenCalledWith(USER, record);
    expect(service.batch).toHaveBeenCalledWith(USER, batch);
    expect(service.revoke).toHaveBeenCalledWith(USER, {
      payslipIds: ['p'],
      reason: 'x',
    });
    expect(service.reverse).toHaveBeenCalledWith(USER, 'id-1', { reason: 'x' });
  });

  it('checks the payment id of a reversal as a UUID, so a bad id never reaches the service', () => {
    expectUuidPipe(PayrollDisbursementsController, 'reverse');
  });
});
