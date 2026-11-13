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

{
  const key = () => randomBytes(32).toString('base64');

  describe('Employees: key ring and crypto', () => {
    it('parses a key ring and refuses every bad shape with one sentence', () => {
      const ring = parseKeyRing(`1:${key()},old_2:${key()}`, 'old_2');
      expect(ring.writeKeyId).toBe('old_2');
      expect(ring.keys.size).toBe(2);
      expect(() => parseKeyRing(`change-me:${key()}`, 'change-me')).toThrow(
        /placeholder/,
      );
      expect(() => parseKeyRing('nokeyhere', '1')).toThrow(/comma-separated/);
      expect(() => parseKeyRing(`bad id:${key()}`, 'bad id')).toThrow(
        /comma-separated/,
      );
      expect(() => parseKeyRing('1:c2hvcnQ=', '1')).toThrow(/exactly 32 bytes/);
      const same = key();
      expect(() => parseKeyRing(`1:${same},1:${same}`, '1')).toThrow(/twice/);
      expect(() => parseKeyRing(`1:${key()}`, '2')).toThrow(
        /FIELD_ENCRYPTION_KEY_ID/,
      );
    });

    it('encrypts, decrypts and fails the same way for every bad value', () => {
      const ring = parseKeyRing(`1:${key()}`, '1');
      const stored = encryptField(ring, 'ABCDE1234F', 'aad');
      expect(keyIdOf(stored)).toBe('1');
      expect(keyIdOf('not.stored')).toBeNull();
      expect(keyIdOf('.a.b.c')).toBeNull();
      expect(decryptField(ring, stored, 'aad')).toBe('ABCDE1234F');
      const [id, iv, tag, body] = stored.split('.');
      for (const bad of [
        'nonsense',
        `other.${iv}.${tag}.${body}`,
        `${id}.${iv}.${tag}`,
        `${id}.AA.${tag}.${body}`,
        `${id}.${iv}.AA.${body}`,
        `${id}.${iv}.${tag}.${Buffer.from('tampered!').toString('base64')}`,
      ]) {
        expect(() => decryptField(ring, bad, 'aad')).toThrow(
          IdentityDecryptError,
        );
      }
      expect(() => decryptField(ring, stored, 'other aad')).toThrow(
        IdentityDecryptError,
      );
      const lost = { keys: new Map<string, Buffer>(), writeKeyId: '1' };
      expect(() => encryptField(lost, 'x', 'aad')).toThrow(/writing key/);
      expect(() => blindIndex(lost, 'x', 'ctx')).toThrow(/not in the key ring/);
    });

    it('blind indexes are keyed, contextual and listed under every key', () => {
      const ring = parseKeyRing(`1:${key()},2:${key()}`, '2');
      const a = blindIndex(ring, 'ABCDE1234F', 'agency:pan');
      expect(a).toMatch(/^2\.[0-9a-f]{64}$/);
      expect(blindIndex(ring, 'ABCDE1234F', 'other:pan')).not.toBe(a);
      expect(
        blindIndexCandidates(ring, 'ABCDE1234F', 'agency:pan'),
      ).toHaveLength(2);
      expect(blindIndexKeyIdOf(a)).toBe('2');
      expect(blindIndexKeyIdOf('x')).toBeNull();
      expect(blindIndexKeyIdOf('.abc')).toBeNull();
      expect(blindIndexKeyIdOf('a.b.c')).toBeNull();
    });
  });
}
