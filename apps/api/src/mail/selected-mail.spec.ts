import { describe, expect, it } from 'vitest';
import { selectedMail } from './selected-mail.js';

const BASE = {
  candidate: 'Deepa',
  client: 'Deepa Textiles',
  position: 'Sales Executive',
  recruiterEmail: 'recruiter@example.test',
  vendorEmail: null,
  mappedRecruiterEmail: null,
  managerEmail: 'manager@example.test',
};

describe('selectedMail (T-2364)', () => {
  it('writes to the recruiter with the manager in CC', () => {
    const mail = selectedMail(BASE);
    expect(mail.to).toBe('recruiter@example.test');
    expect(mail.cc).toEqual(['manager@example.test']);
    expect(mail.subject).toBe('Selected: Deepa at Deepa Textiles');
    expect(mail.text).toContain(
      'Deepa has been selected by Deepa Textiles for Sales Executive.',
    );
  });

  it("writes to the recruiter, the vendor's mapped recruiter and the vendor, in that order", () => {
    const mail = selectedMail({
      ...BASE,
      vendorEmail: 'vendor@example.test',
      mappedRecruiterEmail: 'mapped@example.test',
    });
    expect(mail.to).toBe(
      'recruiter@example.test, mapped@example.test, vendor@example.test',
    );
    expect(mail.cc).toEqual(['manager@example.test']);
  });

  it('lists an address once, whatever its case, and keeps a To address out of CC', () => {
    const mail = selectedMail({
      ...BASE,
      mappedRecruiterEmail: 'RECRUITER@example.test',
      vendorEmail: 'vendor@example.test',
      managerEmail: 'Vendor@Example.test',
    });
    expect(mail.to).toBe('recruiter@example.test, vendor@example.test');
    expect(mail.cc).toEqual([]);
  });

  it('has no CC without a manager', () => {
    expect(selectedMail({ ...BASE, managerEmail: null }).cc).toEqual([]);
  });

  it('keeps names on one line, so a name cannot add a header', () => {
    const mail = selectedMail({
      ...BASE,
      candidate: 'Deepa\r\nBcc: x@example.test',
      client: '  Deepa\n Textiles ',
      position: 'Sales\nExecutive',
    });
    expect(mail.subject).toBe(
      'Selected: Deepa Bcc: x@example.test at Deepa Textiles',
    );
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.text).toContain('for Sales Executive.');
  });
});
