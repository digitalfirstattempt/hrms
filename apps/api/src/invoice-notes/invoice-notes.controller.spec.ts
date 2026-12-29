import {
  INVOICE_NOTE_READ_ROLES,
  INVOICE_NOTE_WRITE_ROLES,
  type Role,
} from '@fa/shared';
import { describe, expect, it } from 'vitest';
import { rolesWithNoOverride } from '../permissions/route-roles.helper-spec.js';
import { InvoiceNotesController } from './invoice-notes.controller.js';

const proto = InvoiceNotesController.prototype;

/** The roles a route is open to with no Owner override. */
function rolesOf(method: keyof typeof proto): readonly Role[] | undefined {
  return rolesWithNoOverride(InvoiceNotesController, proto[method]);
}

describe('InvoiceNotesController roles', () => {
  it('the list is open to the read roles only', () => {
    expect(rolesOf('list')).toEqual([...INVOICE_NOTE_READ_ROLES]);
  });

  it("the form's list of candidates needs the write roles (T-2524)", () => {
    expect(rolesOf('replacementLines')).toEqual([...INVOICE_NOTE_WRITE_ROLES]);
  });

  it('raising a note and marking a debit note paid or unpaid need the write roles', () => {
    const methods = Object.getOwnPropertyNames(proto).filter(
      (name) => name !== 'constructor' && name !== 'list',
    ) as (keyof typeof proto)[];
    expect(methods.length).toBeGreaterThanOrEqual(3);
    for (const method of methods) {
      expect(rolesOf(method)).toEqual([...INVOICE_NOTE_WRITE_ROLES]);
    }
  });

  it('a Manager reads notes but never writes them', () => {
    expect(INVOICE_NOTE_READ_ROLES).toContain('MANAGER');
    expect(INVOICE_NOTE_WRITE_ROLES).not.toContain('MANAGER');
  });
});
