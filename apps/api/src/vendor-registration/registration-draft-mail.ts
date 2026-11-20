import { VENDOR_PUBLIC_REGISTRATION_PATH } from '@fa/shared';
import { indiaDay, sentenceDay } from '../common/date-only.js';
import type { MailMessage } from '../mail/mail.service.js';

/** The page a vendor comes back to: the agency's public page with the resume token in the fragment (never sent to a server). */
export function publicPageResumeLink(
  webOrigin: string,
  pageToken: string,
  resumeToken: string,
): string {
  return `${webOrigin.replace(/\/$/, '')}${VENDOR_PUBLIC_REGISTRATION_PATH}/${pageToken}#resume=${resumeToken}`;
}

/**
 * The mail with the link to finish a registration saved on the agency's public page (T-2150a, D-22150a). Plain text, to
 * the address typed on the form. It names only the agency and the link: nothing typed on the form is repeated, so the
 * form cannot be used to send a stranger words of someone else's choosing. The link holds a secret; nothing logs it.
 */
export function resumeLinkMail(
  to: string,
  agencyName: string,
  link: string,
  expiresAt: Date,
): MailMessage {
  return {
    to,
    subject: `Finish your vendor registration with ${agencyName}`,
    text: [
      'Hello,',
      '',
      `You saved a vendor registration form for ${agencyName} to finish later. Open this link to carry on where you stopped:`,
      link,
      '',
      `The link works until ${sentenceDay(indiaDay(expiresAt))}; saving the form again extends it. Keep it private: anyone who has it can see what you typed.`,
      '',
      'If you did not start this, ignore this email. Nothing is registered until the form is sent.',
    ].join('\n'),
  };
}
