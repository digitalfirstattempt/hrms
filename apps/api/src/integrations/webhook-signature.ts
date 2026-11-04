import { createHmac } from 'node:crypto';

/**
 * The `X-FA-Signature` header of a webhook (T-872, D-305): `v1=` and the hex HMAC-SHA256, keyed by the integration's
 * signing secret, of `<X-FA-Timestamp>.<raw body>`. The timestamp is in the signed text so a receiver can refuse an old copy.
 */
export function signWebhook(
  secret: string,
  timestamp: string,
  body: string,
): string {
  return `v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}
