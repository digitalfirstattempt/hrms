import Anthropic from '@anthropic-ai/sdk';
import {
  BadGatewayException,
  GatewayTimeoutException,
  type Logger,
} from '@nestjs/common';

export const PROVIDER_FAILED =
  'The AI service did not answer. Try again in a moment.';

/**
 * Runs one model call and maps its failure: the deadline or the browser going away is a 504
 * with `tookTooLong` (nothing logged, not the provider's fault); anything else is a 502 and
 * only the status is logged, as the provider's message can echo the request.
 */
export async function callModel<T>(
  call: () => Promise<T>,
  signal: AbortSignal,
  logger: Logger,
  tookTooLong: string,
): Promise<T> {
  try {
    signal.throwIfAborted();
    return await call();
  } catch (error) {
    if (signal.aborted) throw new GatewayTimeoutException(tookTooLong);
    logger.error(
      `The model request failed (${error instanceof Anthropic.APIError ? (error.status ?? 'no status') : 'not an API error'}).`,
    );
    throw new BadGatewayException(PROVIDER_FAILED);
  }
}
