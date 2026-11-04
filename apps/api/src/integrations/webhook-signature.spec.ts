import { createHmac } from 'node:crypto';
import { signWebhook } from './webhook-signature.js';

describe('signWebhook', () => {
  it('is v1= and the hex HMAC-SHA256 of timestamp.body', () => {
    const expected = createHmac('sha256', 'secret')
      .update('1700000000.{"a":1}')
      .digest('hex');
    expect(signWebhook('secret', '1700000000', '{"a":1}')).toBe(
      `v1=${expected}`,
    );
  });

  it('changes with the secret, the timestamp and the body', () => {
    const base = signWebhook('s', '1', 'b');
    expect(signWebhook('t', '1', 'b')).not.toBe(base);
    expect(signWebhook('s', '2', 'b')).not.toBe(base);
    expect(signWebhook('s', '1', 'c')).not.toBe(base);
  });
});
