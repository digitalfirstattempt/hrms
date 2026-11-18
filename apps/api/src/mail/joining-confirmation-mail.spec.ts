import { joiningConfirmationMail } from './joining-confirmation-mail.js';

const BASE = {
  candidate: 'Deepa',
  client: 'Deepa Textiles',
  position: 'Sales Executive',
  joiningDate: '2026-11-20',
  recruiterEmail: 'recruiter@example.test',
  vendorEmail: 'vendor@example.test',
  mappedRecruiterEmail: null,
  managerEmail: 'manager@example.test',
};

describe('joiningConfirmationMail', () => {
  it('writes to the recruiter and vendor with the Manager in CC', () => {
    const mail = joiningConfirmationMail(BASE);
    expect(mail.to).toBe('recruiter@example.test, vendor@example.test');
    expect(mail.cc).toEqual(['manager@example.test']);
    expect(mail.subject).toBe('Joining confirmed: Deepa at Deepa Textiles');
    expect(mail.text).toContain('20 Nov 2026');
  });

  it('writes to the recruiter alone when there is no vendor, and drops a repeated address from CC', () => {
    const mail = joiningConfirmationMail({
      ...BASE,
      vendorEmail: null,
      managerEmail: 'recruiter@example.test',
    });
    expect(mail.to).toBe('recruiter@example.test');
    expect(mail.cc).toEqual([]);
  });

  it("also writes to the vendor's mapped recruiter, once, after the owner (T-2045)", () => {
    const mail = joiningConfirmationMail({
      ...BASE,
      mappedRecruiterEmail: 'mapped@example.test',
    });
    expect(mail.to).toBe(
      'recruiter@example.test, mapped@example.test, vendor@example.test',
    );
    // The owner is the mapped recruiter (any case): one copy.
    const same = joiningConfirmationMail({
      ...BASE,
      mappedRecruiterEmail: 'Recruiter@Example.test',
    });
    expect(same.to).toBe('recruiter@example.test, vendor@example.test');
    // The reporting manager is the mapped recruiter: in To, not also in CC.
    const manager = joiningConfirmationMail({
      ...BASE,
      mappedRecruiterEmail: 'manager@example.test',
    });
    expect(manager.to).toContain('manager@example.test');
    expect(manager.cc).toEqual([]);
  });

  it('keeps a name on one line in the subject', () => {
    const mail = joiningConfirmationMail({
      ...BASE,
      candidate: 'Deepa\nBcc: x@example.test',
    });
    expect(mail.subject).not.toContain('\n');
  });
});
