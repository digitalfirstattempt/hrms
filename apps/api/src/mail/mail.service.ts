import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';

/** Provider token for the function that makes a transport; the e2e specs swap in a fake one. */
export const MAIL_TRANSPORT_FACTORY = 'MAIL_TRANSPORT_FACTORY';

export type MailTransportFactory = (
  options: SMTPTransport.Options,
) => Transporter;

/** A real SMTP connection. */
export const smtpTransportFactory: MailTransportFactory = (options) =>
  createTransport(options);

/** The whole send, connecting included, stops after this (D-099). */
export const MAIL_TIMEOUT_MS = 10_000;

/** The sentence a send answers 409 with while mail is not set up. */
export const MAIL_NOT_SET_UP = 'Email is not set up.';

/**
 * The only failure text a staff-facing response or attempt row carries (T-2414). The relay's own reason (host, port,
 * driver text) goes to the server log only (`reasonOf`), never to a response.
 */
export const MAIL_SEND_FAILED = 'The email could not be sent.';

/** An attempt row's stored error as staff see it: rows saved before T-2414 may still hold the relay's raw reason. */
export function staffMailError(error: string | null): string | null {
  return error === null ? null : MAIL_SEND_FAILED;
}

const MAX_ERROR_LENGTH = 300;

export type MailAttachment = {
  filename: string;
  content: Buffer;
  contentType: string;
};

export type MailMessage = {
  to: string;
  /** Addresses copied on the mail (T-1639); left out of the send when empty. */
  cc?: string[];
  subject: string;
  text: string;
  attachments?: MailAttachment[];
};

export type MailReceipt = {
  /** The `Message-ID` the relay accepted the mail under; null when the relay gave none. */
  messageId: string | null;
};

/**
 * The relay did not accept the mail (cannot connect, login refused, no answer in time, a rejected
 * address). `message` is a short reason that is safe to store and show: it never holds the SMTP
 * password. Callers log it and answer 502 (D-099).
 */
export class MailSendError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'MailSendError';
  }
}

type MailSettings = {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  replyTo: string | undefined;
};

/**
 * The one place the API sends email (T-511, D-099): SMTP through `nodemailer`. The settings are
 * read with `getOrThrow` when a mail is sent, not at start, so the API runs without them; a blank
 * or missing value means "not set up" and the send is a 409 before anything leaves the server.
 * `MAIL_REPLY_TO` is the only optional one. Synchronous: it resolves when the relay has accepted
 * the mail or failed, within `MAIL_TIMEOUT_MS`. No queue and no retry.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private readonly config: ConfigService,
    @Inject(MAIL_TRANSPORT_FACTORY)
    private readonly transportFactory: MailTransportFactory,
  ) {}

  /** Whether every required setting is present, so a caller can refuse before it changes anything. */
  isSetUp(): boolean {
    return this.settings() !== null;
  }

  async send(message: MailMessage): Promise<MailReceipt> {
    const settings = this.settings();
    if (!settings) throw new ConflictException(MAIL_NOT_SET_UP);
    const transport = this.transportFactory({
      host: settings.host,
      port: settings.port,
      // 465 is TLS from the first byte; the usual 587 starts plain and upgrades (STARTTLS).
      secure: settings.port === 465,
      auth: { user: settings.user, pass: settings.password },
      connectionTimeout: MAIL_TIMEOUT_MS,
      greetingTimeout: MAIL_TIMEOUT_MS,
      socketTimeout: MAIL_TIMEOUT_MS,
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new MailSendError(
                `The mail server did not answer within ${MAIL_TIMEOUT_MS / 1000} seconds.`,
              ),
            ),
          MAIL_TIMEOUT_MS,
        );
      });
      const sent = transport.sendMail({
        from: settings.from,
        to: message.to,
        ...(message.cc && message.cc.length > 0 && { cc: message.cc }),
        subject: message.subject,
        text: message.text,
        ...(settings.replyTo && { replyTo: settings.replyTo }),
        attachments: message.attachments,
      });
      // A late failure of the send that lost the race must not become an unhandled rejection.
      sent.catch(() => undefined);
      const info = await Promise.race([sent, deadline]);
      const messageId: unknown = info.messageId;
      return {
        messageId:
          typeof messageId === 'string' && messageId !== '' ? messageId : null,
      };
    } catch (err) {
      if (err instanceof MailSendError) throw err;
      throw new MailSendError(this.reasonOf(err, settings.password));
    } finally {
      clearTimeout(timer);
      transport.close();
    }
  }

  /** The settings, or null while any required one is missing or blank. */
  private settings(): MailSettings | null {
    const read = (key: string): string | null => {
      try {
        const value = this.config.getOrThrow<unknown>(key);
        return typeof value === 'string' && value.trim() !== ''
          ? value.trim()
          : null;
      } catch {
        return null;
      }
    };
    const host = read('SMTP_HOST');
    const portText = read('SMTP_PORT');
    const user = read('SMTP_USER');
    const password = read('SMTP_PASSWORD');
    const from = read('MAIL_FROM');
    if (!host || !portText || !user || !password || !from) return null;
    const port = Number(portText);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      this.logger.warn('SMTP_PORT is not a port number, so email is off.');
      return null;
    }
    const replyTo = this.config.get<string>('MAIL_REPLY_TO')?.trim();
    return {
      host,
      port,
      user,
      password,
      from,
      replyTo: replyTo === '' ? undefined : replyTo,
    };
  }

  /** A short, single-line reason with the password scrubbed out. */
  private reasonOf(err: unknown, password: string): string {
    const raw = err instanceof Error ? err.message : String(err);
    const clean = raw.split(password).join('***').replace(/\s+/g, ' ').trim();
    const text = clean === '' ? 'The mail server refused the message.' : clean;
    this.logger.warn(`Sending mail failed: ${text.slice(0, MAX_ERROR_LENGTH)}`);
    return text.slice(0, MAX_ERROR_LENGTH);
  }
}
