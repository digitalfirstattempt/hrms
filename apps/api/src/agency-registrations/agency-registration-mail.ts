import { AGENCY_VERIFICATION_HOURS } from '@fa/shared';
import type { MailMessage } from '../mail/mail.service.js';

/**
 * The mails of agency registration (T-821, D-670). Plain text, to the address the applicant
 * typed, naming only what they typed. The verification link holds a secret; nothing logs it.
 */
export function verificationMail(
  to: string,
  ownerName: string,
  link: string,
): MailMessage {
  return {
    to,
    subject: 'Confirm your email to finish registering your agency',
    text: [
      `Hello ${ownerName},`,
      '',
      'Thank you for registering your agency. Open this link to confirm your email address:',
      link,
      '',
      `The link works for ${AGENCY_VERIFICATION_HOURS} hours. After you confirm, we review your request and email you the decision.`,
      '',
      'If you did not register, ignore this email.',
    ].join('\n'),
  };
}

export function approvedMail(
  to: string,
  ownerName: string,
  agencyName: string,
  signInLink: string,
): MailMessage {
  return {
    to,
    subject: `${agencyName} is approved`,
    text: [
      `Hello ${ownerName},`,
      '',
      `Your agency ${agencyName} is approved and its workspace is ready.`,
      `Sign in with this email address and the password you chose: ${signInLink}`,
    ].join('\n'),
  };
}

export function rejectedMail(
  to: string,
  ownerName: string,
  agencyName: string,
  reason: string,
): MailMessage {
  return {
    to,
    subject: `Your registration for ${agencyName}`,
    text: [
      `Hello ${ownerName},`,
      '',
      `We could not approve the registration of ${agencyName}.`,
      `Reason: ${reason}`,
    ].join('\n'),
  };
}
