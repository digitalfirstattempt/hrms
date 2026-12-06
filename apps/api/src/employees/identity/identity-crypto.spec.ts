import { randomBytes } from 'node:crypto';
import {
  decryptField,
  encryptField,
  IdentityDecryptError,
  blindIndex,
  blindIndexCandidates,
  blindIndexKeyIdOf,
  keyIdOf,
  parseKeyRing,
} from './identity-crypto.js';

const key = () => randomBytes(32).toString('base64');
const AAD = 'employee_identities.aadhaarCipher.user-1';
const PLAIN = '234567890123';

describe('parseKeyRing', () => {
  it('reads one key and uses it for writing', () => {
    const k = key();
    const ring = parseKeyRing(`1:${k}`, '1');
    expect(ring.writeKeyId).toBe('1');
    expect(ring.keys.get('1')?.toString('base64')).toBe(k);
  });

  it('reads a ring of several keys, with spaces around the entries', () => {
    const ring = parseKeyRing(`1:${key()}, 2:${key()}`, '2');
    expect([...ring.keys.keys()]).toEqual(['1', '2']);
    expect(ring.writeKeyId).toBe('2');
  });

  it.each([16, 24, 31, 33, 64])('refuses a key of %i bytes', (bytes) => {
    const short = randomBytes(bytes).toString('base64');
    expect(() => parseKeyRing(`1:${short}`, '1')).toThrow('exactly 32 bytes');
  });

  it('refuses text that is not canonical base64 of 32 bytes', () => {
    const k = key();
    expect(() => parseKeyRing(`1:${k.slice(0, -1)}`, '1')).toThrow(
      'exactly 32 bytes',
    );
    expect(() => parseKeyRing(`1:${k}!!`, '1')).toThrow('exactly 32 bytes');
    expect(() => parseKeyRing('1:', '1')).toThrow('exactly 32 bytes');
  });

  it('refuses the .env.example placeholder', () => {
    expect(() =>
      parseKeyRing('1:change-me-with-openssl-rand-base64-32', '1'),
    ).toThrow('placeholder');
  });

  it('refuses an entry with no id, a bad id, or a repeated id', () => {
    expect(() => parseKeyRing(key(), '1')).toThrow('id:base64key');
    expect(() => parseKeyRing(`a.b:${key()}`, '1')).toThrow('id:base64key');
    expect(() => parseKeyRing(`:${key()}`, '1')).toThrow('id:base64key');
    expect(() => parseKeyRing(`1:${key()},1:${key()}`, '1')).toThrow('twice');
  });

  it('refuses a writing key id that is not in the ring', () => {
    expect(() => parseKeyRing(`1:${key()}`, '2')).toThrow(
      'FIELD_ENCRYPTION_KEY_ID',
    );
  });

  it('never puts the key in an error message', () => {
    const k = randomBytes(16).toString('base64');
    try {
      parseKeyRing(`1:${k}`, '1');
    } catch (error) {
      expect(String(error)).not.toContain(k);
    }
  });
});

describe('encryptField / decryptField', () => {
  const ring = parseKeyRing(`1:${key()}`, '1');

  it('round-trips', () => {
    expect(decryptField(ring, encryptField(ring, PLAIN, AAD), AAD)).toBe(PLAIN);
    expect(decryptField(ring, encryptField(ring, 'ÀB 1', AAD), AAD)).toBe(
      'ÀB 1',
    );
  });

  it('writes keyId.iv.tag.ciphertext, base64, and never the plain text', () => {
    const stored = encryptField(ring, PLAIN, AAD);
    const parts = stored.split('.');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe('1');
    expect(Buffer.from(parts[1] ?? '', 'base64')).toHaveLength(12);
    expect(Buffer.from(parts[2] ?? '', 'base64')).toHaveLength(16);
    expect(stored).not.toContain(PLAIN);
    expect(keyIdOf(stored)).toBe('1');
  });

  it('uses a fresh IV, so the same value never encrypts the same way twice', () => {
    expect(encryptField(ring, PLAIN, AAD)).not.toBe(
      encryptField(ring, PLAIN, AAD),
    );
  });

  it('refuses a ciphertext moved to another row or column (wrong AAD)', () => {
    const stored = encryptField(ring, PLAIN, AAD);
    expect(() =>
      decryptField(ring, stored, 'employee_identities.aadhaarCipher.user-2'),
    ).toThrow(IdentityDecryptError);
    expect(() =>
      decryptField(ring, stored, 'employee_identities.panCipher.user-1'),
    ).toThrow(IdentityDecryptError);
  });

  it('refuses a tampered ciphertext, tag, IV or key id', () => {
    const [id, iv, tag, body] = encryptField(ring, PLAIN, AAD).split('.');
    const flip = (part: string | undefined) => {
      const bytes = Buffer.from(part ?? '', 'base64');
      bytes[0] = (bytes[0] ?? 0) ^ 1;
      return bytes.toString('base64');
    };
    for (const stored of [
      [id, iv, tag, flip(body)],
      [id, iv, flip(tag), body],
      [id, flip(iv), tag, body],
      ['9', iv, tag, body],
    ]) {
      expect(() => decryptField(ring, stored.join('.'), AAD)).toThrow(
        IdentityDecryptError,
      );
    }
  });

  it.each(['', 'a.b.c', 'a.b.c.d.e', 'not a cipher'])(
    'refuses %j as a stored value',
    (stored) => {
      expect(() => decryptField(ring, stored, AAD)).toThrow(
        IdentityDecryptError,
      );
    },
  );

  it('refuses a value written under a different key', () => {
    const other = parseKeyRing(`1:${key()}`, '1');
    expect(() =>
      decryptField(other, encryptField(ring, PLAIN, AAD), AAD),
    ).toThrow(IdentityDecryptError);
  });

  it('reads old values after the writing key moved on (key ring)', () => {
    const k1 = key();
    const k2 = key();
    const old = encryptField(parseKeyRing(`1:${k1}`, '1'), PLAIN, AAD);
    const rotated = parseKeyRing(`1:${k1},2:${k2}`, '2');
    expect(decryptField(rotated, old, AAD)).toBe(PLAIN);
    const fresh = encryptField(rotated, PLAIN, AAD);
    expect(keyIdOf(fresh)).toBe('2');
    expect(decryptField(rotated, fresh, AAD)).toBe(PLAIN);
    // Once the old key leaves the ring, the old value is unreadable.
    const dropped = parseKeyRing(`2:${k2}`, '2');
    expect(() => decryptField(dropped, old, AAD)).toThrow(IdentityDecryptError);
  });

  it('never puts the value, the AAD or the stored text in the error', () => {
    const stored = encryptField(ring, PLAIN, AAD);
    try {
      decryptField(ring, stored, 'employee_identities.panCipher.user-9');
      expect.unreachable();
    } catch (error) {
      const text = String((error as Error).message);
      expect(text).not.toContain(PLAIN);
      expect(text).not.toContain('user-9');
      expect(text).not.toContain(stored);
    }
  });

  it('keyIdOf returns null for text that is not in the format', () => {
    expect(keyIdOf('nope')).toBeNull();
    expect(keyIdOf('.a.b.c')).toBeNull();
  });
});

describe('blindIndex', () => {
  it('blindIndexKeyIdOf reads the key id of an index, which keyIdOf does not', () => {
    const ring = parseKeyRing(`1:${key()},2:${key()}`, '2');
    const index = blindIndex(ring, 'ABCDE1234F', 'ctx');
    expect(blindIndexKeyIdOf(index)).toBe('2');
    expect(keyIdOf(index)).toBeNull();
    expect(blindIndexKeyIdOf(encryptField(ring, PLAIN, AAD))).toBeNull();
    expect(blindIndexKeyIdOf('.abc')).toBeNull();
  });

  const ring = parseKeyRing(`1:${key()},2:${key()}`, '2');

  it('is the same for the same value and context, and carries the key id', () => {
    const a = blindIndex(ring, 'ABCDE1234F', 'agency-1.PAN');
    expect(a).toBe(blindIndex(ring, 'ABCDE1234F', 'agency-1.PAN'));
    expect(a).toMatch(/^2\.[0-9a-f]{64}$/);
  });

  it('differs by value, by context and by key', () => {
    const a = blindIndex(ring, 'ABCDE1234F', 'agency-1.PAN');
    expect(a).not.toBe(blindIndex(ring, 'ABCDE1234G', 'agency-1.PAN'));
    expect(a).not.toBe(blindIndex(ring, 'ABCDE1234F', 'agency-2.PAN'));
    const other = parseKeyRing(`2:${key()}`, '2');
    expect(a).not.toBe(blindIndex(other, 'ABCDE1234F', 'agency-1.PAN'));
  });

  it('candidates cover every key of the ring, including the writing one', () => {
    const candidates = blindIndexCandidates(ring, 'x', 'c');
    expect(candidates).toHaveLength(2);
    expect(candidates).toContain(blindIndex(ring, 'x', 'c'));
  });
});

describe('identity-crypto gaps', () => {
  const k = key();
  const ring = parseKeyRing(`1:${k}`, '1');
  // A ring built by hand, which `parseKeyRing` would never return: the writing key is missing.
  const broken = {
    keys: new Map([['1', Buffer.from(k, 'base64')]]),
    writeKeyId: '2',
  };

  it('refuses to encrypt or index with a writing key that is not in the ring, saying nothing about the value', () => {
    expect(() => encryptField(broken, PLAIN, AAD)).toThrow(
      'The writing key is not in the key ring.',
    );
    expect(() => blindIndex(broken, PLAIN, 'ctx')).toThrow(
      'The key is not in the key ring.',
    );
    for (const run of [
      () => encryptField(broken, PLAIN, AAD),
      () => blindIndex(broken, PLAIN, 'ctx'),
    ]) {
      try {
        run();
        expect.unreachable();
      } catch (error) {
        expect((error as Error).message).not.toContain(PLAIN);
      }
    }
  });

  it('refuses a stored value with three or five parts, with the generic message', () => {
    for (const stored of ['1.a.b', '1.a.b.c.d']) {
      try {
        decryptField(ring, stored, AAD);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(IdentityDecryptError);
        expect((error as Error).message).toBe(
          'A stored identity value could not be decrypted.',
        );
      }
    }
  });

  it('refuses an IV of 11 bytes and a tag of 15 or 17 bytes, and takes the exact 12 and 16', () => {
    const [id, iv, tag, body] = encryptField(ring, PLAIN, AAD).split('.') as [
      string,
      string,
      string,
      string,
    ];
    const bytes = (value: string) => Buffer.from(value, 'base64');
    const b64 = (value: Buffer) => value.toString('base64');
    expect(bytes(iv)).toHaveLength(12);
    expect(bytes(tag)).toHaveLength(16);
    const cases = [
      [id, b64(bytes(iv).subarray(0, 11)), tag, body],
      [id, b64(Buffer.concat([bytes(iv), Buffer.from([0])])), tag, body],
      [id, iv, b64(bytes(tag).subarray(0, 15)), body],
      [id, iv, b64(Buffer.concat([bytes(tag), Buffer.from([0])])), body],
    ];
    for (const parts of cases) {
      expect(() => decryptField(ring, parts.join('.'), AAD)).toThrow(
        IdentityDecryptError,
      );
    }
    expect(decryptField(ring, [id, iv, tag, body].join('.'), AAD)).toBe(PLAIN);
  });

  it('refuses a key id that is not in the ring before any crypto work', () => {
    const stored = encryptField(ring, PLAIN, AAD).split('.');
    stored[0] = 'zz';
    expect(() => decryptField(ring, stored.join('.'), AAD)).toThrow(
      IdentityDecryptError,
    );
  });

  it('keyIdOf and blindIndexKeyIdOf at the boundaries', () => {
    expect(keyIdOf('1.a.b')).toBeNull();
    expect(keyIdOf('.a.b.c')).toBeNull();
    expect(keyIdOf('1.a.b.c')).toBe('1');
    expect(keyIdOf('1.a.b.c.d')).toBeNull();
    expect(blindIndexKeyIdOf('1.abcdef')).toBe('1');
    expect(blindIndexKeyIdOf('a.b.c')).toBeNull();
    expect(blindIndexKeyIdOf('.abc')).toBeNull();
    expect(blindIndexKeyIdOf('abc')).toBeNull();
  });

  it('refuses a trailing comma and a key one byte short', () => {
    expect(() => parseKeyRing(`1:${k},`, '1')).toThrow(
      'FIELD_ENCRYPTION_KEYS must be a comma-separated list',
    );
    const short = randomBytes(31).toString('base64');
    expect(() => parseKeyRing(`1:${short}`, '1')).toThrow(
      'must be the base64 of exactly 32 bytes',
    );
    expect(() => parseKeyRing(`1:${short}`, '1')).not.toThrow(short);
  });
});
