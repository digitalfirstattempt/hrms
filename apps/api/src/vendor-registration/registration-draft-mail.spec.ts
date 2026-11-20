import {
  publicPageResumeLink,
  resumeLinkMail,
} from './registration-draft-mail.js';

// T-2150a (D-22150a): the mail with the link to finish a form saved on the agency's public page.
describe('resumeLinkMail', () => {
  const link = publicPageResumeLink(
    'http://localhost:3000/',
    'page-token',
    'resume-token',
  );

  it('opens the public page with the resume token in the fragment', () => {
    expect(link).toBe(
      'http://localhost:3000/vendor-join/page-token#resume=resume-token',
    );
  });

  it('names the agency, the link and the India day it stops, nothing typed on the form', () => {
    const mail = resumeLinkMail(
      'deepa@example.test',
      'Deepa Staffing',
      link,
      new Date('2026-11-27T20:00:00Z'),
    );
    expect(mail.to).toBe('deepa@example.test');
    expect(mail.subject).toBe(
      'Finish your vendor registration with Deepa Staffing',
    );
    expect(mail.text).toContain(link);
    // 20:00 UTC is already the next day in India.
    expect(mail.text).toContain('28 Nov 2026');
    expect(mail.cc).toBeUndefined();
  });
});
