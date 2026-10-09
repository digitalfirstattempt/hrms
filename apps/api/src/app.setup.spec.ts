import type { ConfigService } from '@nestjs/config';
import { trustProxyHops } from './app.setup.js';

function configWith(values: Record<string, string>): ConfigService {
  return {
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`Missing ${key}`);
      return values[key];
    },
  } as unknown as ConfigService;
}

describe('trustProxyHops', () => {
  it.each([
    ['0', 0],
    ['1', 1],
    ['2', 2],
  ])('reads TRUST_PROXY_HOPS=%j as the number %d', (value, hops) => {
    expect(trustProxyHops(configWith({ TRUST_PROXY_HOPS: value }))).toBe(hops);
  });

  it.each(['', ' ', '-1', '1.5', 'true', 'loopback', '10.0.0.1'])(
    'refuses TRUST_PROXY_HOPS=%j',
    (value) => {
      expect(() =>
        trustProxyHops(configWith({ TRUST_PROXY_HOPS: value })),
      ).toThrow(
        'TRUST_PROXY_HOPS must be a whole number of proxies, 0 or more, for example 0.',
      );
    },
  );

  it('fails when TRUST_PROXY_HOPS is not set', () => {
    expect(() => trustProxyHops(configWith({}))).toThrow(
      'Missing TRUST_PROXY_HOPS',
    );
  });
});
