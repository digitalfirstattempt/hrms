import Anthropic from '@anthropic-ai/sdk';
import {
  BadGatewayException,
  GatewayTimeoutException,
  type Logger,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { callModel, PROVIDER_FAILED } from './model-call.js';

const SLOW = 'Too slow.';
const setup = () => ({
  logger: { error: vi.fn() } as unknown as Logger & { error: ReturnType<typeof vi.fn> },
  signal: new AbortController(),
});

describe('callModel', () => {
  it('returns what the call returns', async () => {
    const { logger, signal } = setup();
    await expect(
      callModel(() => Promise.resolve('ok'), signal.signal, logger, SLOW),
    ).resolves.toBe('ok');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('is a 504 without calling when the signal is already aborted', async () => {
    const { logger, signal } = setup();
    signal.abort();
    const call = vi.fn();
    await expect(
      callModel(call, signal.signal, logger, SLOW),
    ).rejects.toThrow(new GatewayTimeoutException(SLOW));
    expect(call).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('is a 504 and logs nothing when the call fails after the abort', async () => {
    const { logger, signal } = setup();
    const call = () => {
      signal.abort();
      return Promise.reject(new Error('aborted'));
    };
    await expect(
      callModel(call, signal.signal, logger, SLOW),
    ).rejects.toThrow(new GatewayTimeoutException(SLOW));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('is a 502 and logs only the status for a provider error', async () => {
    const { logger, signal } = setup();
    const error = new Anthropic.APIError(
      529,
      { message: 'secret prompt echo' },
      'secret prompt echo',
      new Headers(),
    );
    await expect(
      callModel(() => Promise.reject(error), signal.signal, logger, SLOW),
    ).rejects.toThrow(new BadGatewayException(PROVIDER_FAILED));
    expect(logger.error).toHaveBeenCalledWith(
      'The model request failed (529).',
    );
  });

  it('logs "no status" for an API error without one', async () => {
    const { logger, signal } = setup();
    const error = new Anthropic.APIError(
      undefined,
      undefined,
      'x',
      new Headers(),
    );
    await expect(
      callModel(() => Promise.reject(error), signal.signal, logger, SLOW),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(logger.error).toHaveBeenCalledWith(
      'The model request failed (no status).',
    );
  });

  it('logs "not an API error" for any other failure', async () => {
    const { logger, signal } = setup();
    await expect(
      callModel(() => Promise.reject(new Error('boom')), signal.signal, logger, SLOW),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(logger.error).toHaveBeenCalledWith(
      'The model request failed (not an API error).',
    );
  });
});
