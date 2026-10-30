import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { fieldKeyRing } from './identity-keys.js';

function configWith(values: Record<string, string>): ConfigService {
  return {
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`Missing ${key}`);
      return values[key];
    },
  } as unknown as ConfigService;
}

describe('fieldKeyRing', () => {
  const key = randomBytes(32).toString('base64');

  it('builds the ring from FIELD_ENCRYPTION_KEYS and FIELD_ENCRYPTION_KEY_ID', () => {
    const ring = fieldKeyRing(
      configWith({
        FIELD_ENCRYPTION_KEYS: `7:${key}`,
        FIELD_ENCRYPTION_KEY_ID: '7',
      }),
    );
    expect(ring.writeKeyId).toBe('7');
    expect(ring.keys.has('7')).toBe(true);
  });

  it('throws, so the API will not start, when either variable is missing', () => {
    expect(() =>
      fieldKeyRing(configWith({ FIELD_ENCRYPTION_KEY_ID: '1' })),
    ).toThrow('FIELD_ENCRYPTION_KEYS');
    expect(() =>
      fieldKeyRing(configWith({ FIELD_ENCRYPTION_KEYS: `1:${key}` })),
    ).toThrow('FIELD_ENCRYPTION_KEY_ID');
  });

  it('throws on a key that is not 32 bytes', () => {
    expect(() =>
      fieldKeyRing(
        configWith({
          FIELD_ENCRYPTION_KEYS: `1:${randomBytes(16).toString('base64')}`,
          FIELD_ENCRYPTION_KEY_ID: '1',
        }),
      ),
    ).toThrow('32 bytes');
  });
});
