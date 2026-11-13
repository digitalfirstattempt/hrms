import { joiningConfirmationMail } from './joining-confirmation-mail.js';

const BASE = {
  candidate: 'Deepa',
  client: 'Deepa Textiles',
  position: 'Sales Executive',
  joiningDate: '2026-11-20',
  recruiterEmail: 'recruiter@example.test',
  vendorEmail: 'vendor@example.test',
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

  it('keeps a name on one line in the subject', () => {
    const mail = joiningConfirmationMail({
      ...BASE,
      candidate: 'Deepa\nBcc: x@example.test',
    });
    expect(mail.subject).not.toContain('\n');
  });
});
