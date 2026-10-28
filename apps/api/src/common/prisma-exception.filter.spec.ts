import { Logger, type ArgumentsHost } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { frames, PrismaExceptionFilter } from './prisma-exception.filter.js';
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

describe('PrismaExceptionFilter, retryable and engine errors', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const busy = 'The service is busy, try again shortly.';

  it.each([
    ['P2024', 'a pool timeout'],
    ['P2028', 'a transaction timeout'],
  ])('maps %s (%s) to 503 and logs the code, not the message', (code) => {
    const { status, json, logError } = run(known(code));
    expect(status).toHaveBeenCalledWith(503);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 503, message: busy }),
    );
    expect(logError).toHaveBeenCalledOnce();
    const [line, stack] = logError.mock.calls[0] as [string, string];
    expect(line).toContain(code);
    expect(`${line}${stack}`).not.toContain('secret');
  });

  it('maps an initialization error (database down) to 503 and logs only name and code', () => {
    const { status, json, logError } = run(
      new Prisma.PrismaClientInitializationError(
        "Can't reach database server at `db.internal:5432` password=secret",
        '7.10.0',
        'P1001',
      ),
    );
    expect(status).toHaveBeenCalledWith(503);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 503, message: busy }),
    );
    const [line, stack] = logError.mock.calls[0] as [string, string];
    expect(line).toContain('P1001');
    expect(line).toContain('PrismaClientInitializationError');
    expect(`${line}${stack}`).not.toContain('secret');
    expect(`${line}${stack}`).not.toContain('db.internal');
  });

  it('logs an initialization error with no code as initialization', () => {
    const { logError } = run(
      new Prisma.PrismaClientInitializationError('secret', '7.10.0'),
    );
    expect(logError.mock.calls[0]?.[0]).toContain('initialization');
  });

  it.each([
    [
      'an unknown request error',
      new Prisma.PrismaClientUnknownRequestError('secret query args', {
        clientVersion: '7.10.0',
      }),
    ],
    [
      'a rust panic',
      new Prisma.PrismaClientRustPanicError('secret panic', '7.10.0'),
    ],
  ])('maps %s to 500 and does not log the message', (_name, error) => {
    const { status, json, logError } = run(error);
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 500 }),
    );
    expect(logError).toHaveBeenCalledOnce();
    const [line, stack] = logError.mock.calls[0] as [string, string];
    expect(line).toContain(error.name);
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

describe('frames', () => {
  it('keeps the stack frames and drops the message lines, which can hold query arguments', () => {
    const out = frames(known('P2002')) ?? '';
    expect(out).toMatch(/^\s*at /);
    expect(out).not.toContain('secret');
    expect(out).not.toContain('invocation');
  });

  it('is undefined for an error without a stack', () => {
    const error = new Error('x');
    error.stack = undefined;
    expect(frames(error)).toBeUndefined();
  });
});
