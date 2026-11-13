import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

/**
 * AES-256-GCM for the employee identity columns (T-407, D-096). Only `EmployeeIdentityService`
 * imports this file (and its spec). A stored value is `keyId.iv.tag.ciphertext`, each part
 * base64, with a random 12-byte IV per write. The additional authenticated data (AAD) names the
 * row and column, so a ciphertext copied to another row or column fails to decrypt.
 *
 * Nothing here ever puts a plain value, a key or a ciphertext into an error message.
 */

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PLACEHOLDER_PREFIX = 'change-me';
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,16}$/;

/** Keys by id, and the id new values are written with. */
export type KeyRing = {
  readonly keys: ReadonlyMap<string, Buffer>;
  readonly writeKeyId: string;
};

/**
 * Builds the ring from `FIELD_ENCRYPTION_KEYS` (`id:base64,id:base64`, 32 bytes each) and
 * `FIELD_ENCRYPTION_KEY_ID` (the id used to write). Refuses anything else with one sentence that
 * says what is expected, like `jwtSecret`: the API must not start on a key it cannot use, and the
 * `.env.example` placeholder is public.
 */
export function parseKeyRing(keysText: string, writeKeyId: string): KeyRing {
  if (keysText.toLowerCase().includes(PLACEHOLDER_PREFIX)) {
    throw new Error(
      'FIELD_ENCRYPTION_KEYS is still the placeholder from .env.example. Generate a key with `openssl rand -base64 32` and set it as `1:<key>` in your .env.',
    );
  }
  const keys = new Map<string, Buffer>();
  for (const entry of keysText.split(',')) {
    const separator = entry.indexOf(':');
    const id = entry.slice(0, separator).trim();
    const encoded = entry.slice(separator + 1).trim();
    if (separator < 0 || !KEY_ID_PATTERN.test(id)) {
      throw new Error(
        'FIELD_ENCRYPTION_KEYS must be a comma-separated list of `id:base64key`, where the id is letters, digits, "-" or "_" (at most 16 characters).',
      );
    }
    const key = Buffer.from(encoded, 'base64');
    // The round trip refuses text Node would decode leniently (stray characters, missing padding).
    if (key.length !== KEY_BYTES || key.toString('base64') !== encoded) {
      throw new Error(
        `FIELD_ENCRYPTION_KEYS: key "${id}" must be the base64 of exactly ${KEY_BYTES} bytes. Generate one with \`openssl rand -base64 32\`.`,
      );
    }
    if (keys.has(id)) {
      throw new Error(`FIELD_ENCRYPTION_KEYS lists key id "${id}" twice.`);
    }
    keys.set(id, key);
  }
  if (!keys.has(writeKeyId)) {
    throw new Error(
      'FIELD_ENCRYPTION_KEY_ID must be one of the ids listed in FIELD_ENCRYPTION_KEYS.',
    );
  }
  return { keys, writeKeyId };
}

/** Encrypts `plain` for `aad` with the ring's writing key. */
export function encryptField(
  ring: KeyRing,
  plain: string,
  aad: string,
): string {
  const key = ring.keys.get(ring.writeKeyId);
  if (!key) throw new Error('The writing key is not in the key ring.');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [
    ring.writeKeyId,
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    body.toString('base64'),
  ].join('.');
}

/**
 * A keyed HMAC-SHA256 blind index of `plain` (T-846d, D-936): `keyId.hex`. The HMAC key is derived (HKDF) from the
 * ring's writing key, so a copy of the database cannot be searched by guessing PANs. `context` (the agency and kind)
 * is part of the input, so the same value never matches across agencies or kinds. Equality search only.
 */
export function blindIndex(
  ring: KeyRing,
  plain: string,
  context: string,
): string {
  return blindIndexWith(ring, ring.writeKeyId, plain, context);
}

/** The index of `plain` under every key of the ring: what to look for while rows are on older keys. */
export function blindIndexCandidates(
  ring: KeyRing,
  plain: string,
  context: string,
): string[] {
  return [...ring.keys.keys()].map((keyId) =>
    blindIndexWith(ring, keyId, plain, context),
  );
}

function blindIndexWith(
  ring: KeyRing,
  keyId: string,
  plain: string,
  context: string,
): string {
  const key = ring.keys.get(keyId);
  if (!key) throw new Error('The key is not in the key ring.');
  const subKey = Buffer.from(
    hkdfSync('sha256', key, '', 'fa-blind-index-v1', KEY_BYTES),
  );
  const hex = createHmac('sha256', subKey)
    .update(`${context}\u0000${plain}`, 'utf8')
    .digest('hex');
  return `${keyId}.${hex}`;
}

/** The key id a blind index was computed with (`keyId.hex`), or null when it is not in the format. */
export function blindIndexKeyIdOf(index: string): string | null {
  const parts = index.split('.');
  return parts.length === 2 && parts[0] ? parts[0] : null;
}

/** The key id a stored value was written with, or null when it is not in the format. */
export function keyIdOf(stored: string): string | null {
  const parts = stored.split('.');
  return parts.length === 4 && parts[0] ? parts[0] : null;
}

/**
 * Decrypts a stored value for `aad`. Throws one generic error for every failure (bad format,
 * unknown key id, wrong key, wrong AAD, tampered text): the cause says nothing about the value.
 */
export function decryptField(
  ring: KeyRing,
  stored: string,
  aad: string,
): string {
  const parts = stored.split('.');
  const key = parts.length === 4 ? ring.keys.get(parts[0] ?? '') : undefined;
  if (!key || parts.length !== 4) throw new IdentityDecryptError();
  try {
    const iv = Buffer.from(parts[1] ?? '', 'base64');
    const tag = Buffer.from(parts[2] ?? '', 'base64');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new IdentityDecryptError();
    }
    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(Buffer.from(parts[3] ?? '', 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new IdentityDecryptError();
  }
}

/** A stored value that could not be decrypted. Its message never holds any part of the value. */
export class IdentityDecryptError extends Error {
  constructor() {
    super('A stored identity value could not be decrypted.');
    this.name = 'IdentityDecryptError';
  }
}
