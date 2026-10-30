import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Transporter } from 'nodemailer';
import {
  MAIL_NOT_SET_UP,
  MAIL_TIMEOUT_MS,
  MailSendError,
  MailService,
  type MailTransportFactory,
} from './mail.service.js';

const FULL: Record<string, string> = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'hunter2-secret',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
  MAIL_REPLY_TO: 'help@example.test',
};

/** A ConfigService over a plain object: `getOrThrow` throws for a key that is not there, like the real one. */
function config(values: Record<string, string>): ConfigService {
  return {
    getOrThrow: (key: string) => {
      const value = values[key];
      if (value === undefined) {
        throw new TypeError(`Configuration key "${key}" does not exist`);
      }
      return value;
    },
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

function setup(
  values: Record<string, string>,
  sendMail: (...args: unknown[]) => Promise<unknown> = () =>
    Promise.resolve({ messageId: '<abc@example.test>' }),
) {
  const transport = { sendMail: vi.fn(sendMail), close: vi.fn() };
  const factory = vi.fn(() => transport as unknown as Transporter);
  const service = new MailService(
    config(values),
    factory as unknown as MailTransportFactory,
  );
  return { service, transport, factory };
}

const MESSAGE = {
  to: 'deepa@example.test',
  subject: 'Invoice INV-0001 from First Attempt',
  text: 'Hello Deepa',
  attachments: [
    {
      filename: 'invoice-INV-0001.pdf',
      content: Buffer.from('%PDF-1.4'),
      contentType: 'application/pdf',
    },
  ],
};

describe('MailService settings', () => {
  it.each([
    ['a blank value', { ...FULL, SMTP_HOST: '  ' }],
    ['a missing value', { ...FULL, SMTP_PASSWORD: undefined as never }],
    ['a port that is not a number', { ...FULL, SMTP_PORT: 'smtp' }],
    ['a port out of range', { ...FULL, SMTP_PORT: '70000' }],
  ])('is not set up with %s: 409 and nothing is sent', async (_, values) => {
    const { service, factory } = setup(values);
    await expect(service.send(MESSAGE)).rejects.toThrow(
      new ConflictException(MAIL_NOT_SET_UP),
    );
    expect(factory).not.toHaveBeenCalled();
  });

  it('is not set up with no settings at all, and set up without MAIL_REPLY_TO', async () => {
    await expect(setup({}).service.send(MESSAGE)).rejects.toThrow(
      MAIL_NOT_SET_UP,
    );
    const { MAIL_REPLY_TO: _unused, ...rest } = FULL;
    await expect(setup(rest).service.send(MESSAGE)).resolves.toEqual({
      messageId: '<abc@example.test>',
    });
  });
});

describe('MailService.send', () => {
  it('sends over STARTTLS on 587 with the sender, reply-to and attachment, and returns the message id', async () => {
    const { service, transport, factory } = setup(FULL);
    await expect(service.send(MESSAGE)).resolves.toEqual({
      messageId: '<abc@example.test>',
    });
    expect(factory).toHaveBeenCalledWith({
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      auth: { user: 'accounts@example.test', pass: 'hunter2-secret' },
      connectionTimeout: MAIL_TIMEOUT_MS,
      greetingTimeout: MAIL_TIMEOUT_MS,
      socketTimeout: MAIL_TIMEOUT_MS,
    });
    expect(transport.sendMail).toHaveBeenCalledWith({
      from: 'First Attempt <accounts@example.test>',
      to: 'deepa@example.test',
      subject: 'Invoice INV-0001 from First Attempt',
      text: 'Hello Deepa',
      replyTo: 'help@example.test',
      attachments: MESSAGE.attachments,
    });
    expect(transport.close).toHaveBeenCalled();
  });

  it('uses TLS from the first byte on 465 and leaves out a blank reply-to', async () => {
    const { service, transport, factory } = setup({
      ...FULL,
      SMTP_PORT: '465',
      MAIL_REPLY_TO: '',
    });
    await service.send(MESSAGE);
    expect(factory).toHaveBeenCalledWith(
      expect.objectContaining({ port: 465, secure: true }),
    );
    expect(transport.sendMail).toHaveBeenCalledWith(
      expect.not.objectContaining({ replyTo: expect.anything() }),
    );
  });

  it('returns a null id when the relay gives none', async () => {
    const { service } = setup(FULL, () => Promise.resolve({}));
    await expect(service.send(MESSAGE)).resolves.toEqual({ messageId: null });
  });

  it('turns a relay failure into a MailSendError without the password, cut short, and still closes', async () => {
    const long = `Invalid login hunter2-secret ${'x'.repeat(500)}\nline two`;
    const { service, transport } = setup(FULL, () =>
      Promise.reject(new Error(long)),
    );
    const error: unknown = await service.send(MESSAGE).catch((e) => e);
    expect(error).toBeInstanceOf(MailSendError);
    const message = (error as MailSendError).message;
    expect(message).not.toContain('hunter2-secret');
    expect(message).toContain('Invalid login ***');
    expect(message).not.toContain('\n');
    expect(message.length).toBeLessThanOrEqual(300);
    expect(transport.close).toHaveBeenCalled();
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    try {
      const { service, transport } = setup(FULL, () => new Promise(() => {}));
      const result = service.send(MESSAGE).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(MAIL_TIMEOUT_MS);
      const error = await result;
      expect(error).toBeInstanceOf(MailSendError);
      expect((error as MailSendError).message).toBe(
        'The mail server did not answer within 10 seconds.',
      );
      expect(transport.close).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
