import { BILLING_DISPUTE_READ_ROLES } from '@fa/shared';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { InvoicesController } from '../invoices/invoices.controller.js';
import { InvoiceReconciliationController } from './invoice-reconciliation.controller.js';

const rolesOf = (target: object): string[] =>
  [...(Reflect.getMetadata(ROLES_KEY, target) as string[])].sort();

// D-590: the reconciliation is part of the invoice sheet, so it must have the invoice's own readers.
describe('InvoiceReconciliationController roles', () => {
  it('are the same as the invoice routes, and the dispute read roles', () => {
    expect(rolesOf(InvoiceReconciliationController)).toEqual(
      rolesOf(InvoicesController),
    );
    expect(rolesOf(InvoiceReconciliationController)).toEqual(
      [...BILLING_DISPUTE_READ_ROLES].sort(),
    );
  });
});
