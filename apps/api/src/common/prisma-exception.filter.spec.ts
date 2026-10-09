import { Logger, type ArgumentsHost } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaExceptionFilter } from './prisma-exception.filter.js';
import { isUniqueViolation } from './prisma-errors.js';

const known = (code: string) =>
  new Prisma.PrismaClientKnownRequestError(
    'Invalid `prisma.user.create()` invocation: { password: "secret" }',
    { code, clientVersion: '7.10.0' },
  );

function run(error: Error) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status }) }),
  } as unknown as ArgumentsHost;
  const logError = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);
  new PrismaExceptionFilter().catch(
    error as Prisma.PrismaClientKnownRequestError,
    host,
  );
  return { status, json, logError };
}

describe('PrismaExceptionFilter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['P2002', 409, 'This already exists. Use a different value.'],
    [
      'P2003',
      409,
      "This is linked to a record that doesn't exist or is still in use.",
    ],
    ['P2025', 404, 'This record was not found.'],
    [
      'P2034',
      409,
      'Someone else changed this at the same time. Please try again.',
    ],
  ])(
    'maps %s to %i with a plain sentence, without logging',
    (code, http, message) => {
      const { status, json, logError } = run(known(code));
      expect(status).toHaveBeenCalledWith(http);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ message }));
      expect(logError).not.toHaveBeenCalled();
    },
  );

  it('maps an unknown code to 500 and logs the code and stack, not the message', () => {
    const { status, json, logError } = run(known('P2010'));
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 500 }),
    );
    expect(logError).toHaveBeenCalledOnce();
    const [line, stack] = logError.mock.calls[0] as [string, string];
    expect(line).toContain('P2010');
    expect(stack).toMatch(/^\s*at /);
    expect(`${line}${stack}`).not.toContain('secret');
  });

  it('maps a validation error (a server bug) to 500 and logs it', () => {
    const { status, logError } = run(
      new Prisma.PrismaClientValidationError(
        'Unknown argument `pasword`: "secret"',
        { clientVersion: '7.10.0' },
      ),
    );
    expect(status).toHaveBeenCalledWith(500);
    expect(logError).toHaveBeenCalledOnce();
    const [line, stack] = logError.mock.calls[0] as [string, string];
    expect(line).toContain('validation');
    expect(`${line}${stack}`).not.toContain('secret');
  });
});

describe('isUniqueViolation', () => {
  it('is true only for P2002', () => {
    expect(isUniqueViolation(known('P2002'))).toBe(true);
    expect(isUniqueViolation(known('P2025'))).toBe(false);
    expect(isUniqueViolation(new Error('P2002'))).toBe(false);
  });
});
