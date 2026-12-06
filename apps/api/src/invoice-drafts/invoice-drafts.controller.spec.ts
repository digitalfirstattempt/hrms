import {
  INVOICE_DRAFT_DECIDE_ROLES,
  INVOICE_DRAFT_READ_ROLES,
  INVOICE_DRAFT_WRITE_ROLES,
  type Role,
} from '@fa/shared';
import { describe, expect, it } from 'vitest';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { InvoiceDraftsController } from './invoice-drafts.controller.js';

const proto = InvoiceDraftsController.prototype;

/** The roles a route is open to: its own list, else the controller's (the guard's rule). */
function rolesOf(method: keyof typeof proto): readonly Role[] | undefined {
  return (
    Reflect.getMetadata(ROLES_KEY, proto[method]) ??
    Reflect.getMetadata(ROLES_KEY, InvoiceDraftsController)
  );
}

describe('InvoiceDraftsController roles', () => {
  it.each(['list', 'findOne', 'changes'] as const)(
    '%s is open to the read roles only',
    (method) => {
      expect(rolesOf(method)).toEqual([...INVOICE_DRAFT_READ_ROLES]);
    },
  );

  it.each([
    'create',
    'createStaffing',
    'update',
    'submit',
    'cancel',
    'issue',
  ] as const)('%s is open to the write roles only', (method) => {
    expect(rolesOf(method)).toEqual([...INVOICE_DRAFT_WRITE_ROLES]);
  });

  it.each(['approve', 'reject'] as const)(
    '%s is open to the deciding roles only, never Accounts',
    (method) => {
      expect(rolesOf(method)).toEqual([...INVOICE_DRAFT_DECIDE_ROLES]);
      expect(rolesOf(method)).not.toContain('ACCOUNTS');
    },
  );

  it('no route is left without a role list', () => {
    const methods = Object.getOwnPropertyNames(proto).filter(
      (name) => name !== 'constructor',
    ) as (keyof typeof proto)[];
    expect(methods.length).toBeGreaterThan(0);
    for (const method of methods) expect(rolesOf(method)).toBeDefined();
  });
});
