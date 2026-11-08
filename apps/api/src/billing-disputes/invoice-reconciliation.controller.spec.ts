import { BILLING_DISPUTE_READ_ROLES, defaultPermissionRoles } from '@fa/shared';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import { InvoiceReconciliationController } from './invoice-reconciliation.controller.js';

// D-590: the reconciliation is part of the invoice sheet, so it follows the invoice's own permission (T-864b).
describe('InvoiceReconciliationController permission', () => {
  it('is invoices.view, whose default readers are the dispute read roles', () => {
    expect(
      Reflect.getMetadata(PERMISSION_KEY, InvoiceReconciliationController),
    ).toMatchObject({ module: 'invoices', action: 'view' });
    expect([...defaultPermissionRoles('invoices', 'view')].sort()).toEqual(
      [...BILLING_DISPUTE_READ_ROLES].sort(),
    );
  });
});
