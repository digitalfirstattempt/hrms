import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Injectable } from '@nestjs/common';
import {
  decryptField,
  encryptField,
  type KeyRing,
} from '../employees/identity/identity-crypto.js';
import { fieldKeyRing } from '../employees/identity/identity-keys.js';

/**
 * Makes and reads integration signing secrets (T-872, D-303). A secret is `whsec_` and 32 random bytes; HMAC needs the
 * plain value on every send, so it is stored as AES-GCM under the field key ring (the identity ring, D-096) with the
 * integration's id in the additional authenticated data, and shown to the Owner once. Never logged, never in an error.
 */
@Injectable()
export class IntegrationSecret {
  private readonly ring: KeyRing;

  constructor(config: ConfigService) {
    this.ring = fieldKeyRing(config);
  }

  generate(): string {
    return `whsec_${randomBytes(32).toString('base64url')}`;
  }

  seal(
    integrationId: string,
    secret: string,
  ): { cipher: string; hint: string } {
    return {
      cipher: encryptField(this.ring, secret, aad(integrationId)),
      hint: secret.slice(-4),
    };
  }

  /** Throws when the stored value cannot be read (wrong key, tampered row). */
  open(integrationId: string, cipher: string): string {
    return decryptField(this.ring, cipher, aad(integrationId));
  }
}

const aad = (integrationId: string) => `integrations.secret.${integrationId}`;
