import { BILLING_DISPUTE_READ_ROLES, defaultPermissionRoles } from '@fa/shared';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { InvoiceReconciliationController } from './invoice-reconciliation.controller.js';

const rolesOf = (target: object): string[] =>
  [...(Reflect.getMetadata(ROLES_KEY, target) as string[])].sort();

// D-590: the reconciliation is part of the invoice sheet, so it must have the invoice's own readers.
describe('InvoiceReconciliationController roles', () => {
  it('are the same as the invoice routes, and the dispute read roles', () => {
    // The invoice routes are under the permission builder (T-864b): their roles are the module's defaults.
    expect(rolesOf(InvoiceReconciliationController)).toEqual(
      [...defaultPermissionRoles('invoices', 'view')].sort(),
    );
    expect(rolesOf(InvoiceReconciliationController)).toEqual(
      [...BILLING_DISPUTE_READ_ROLES].sort(),
    );
  });
});
