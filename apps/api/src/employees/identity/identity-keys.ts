import type { ConfigService } from '@nestjs/config';
import { parseKeyRing, type KeyRing } from './identity-crypto.js';

/**
 * The key ring from `FIELD_ENCRYPTION_KEYS` and `FIELD_ENCRYPTION_KEY_ID` (D-096), read with
 * `getOrThrow`. Throws, so the API refuses to start, when a key is not 32 bytes or still the
 * `.env.example` placeholder (the way `jwtSecret` does).
 */
export function fieldKeyRing(config: ConfigService): KeyRing {
  return parseKeyRing(
    config.getOrThrow<string>('FIELD_ENCRYPTION_KEYS'),
    config.getOrThrow<string>('FIELD_ENCRYPTION_KEY_ID'),
  );
}
