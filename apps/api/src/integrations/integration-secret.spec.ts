import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { IntegrationSecret } from './integration-secret.js';

function secrets() {
  const key = randomBytes(32).toString('base64');
  const config = {
    getOrThrow: (name: string) =>
      name === 'FIELD_ENCRYPTION_KEYS' ? `1:${key}` : '1',
  } as unknown as ConfigService;
  return new IntegrationSecret(config);
}

describe('IntegrationSecret', () => {
  it('makes a whsec_ secret that differs every time', () => {
    const s = secrets();
    const a = s.generate();
    expect(a.startsWith('whsec_')).toBe(true);
    expect(a.length).toBeGreaterThan(40);
    expect(s.generate()).not.toBe(a);
  });

  it('seals a secret with only its last four characters as the hint, and opens it again', () => {
    const s = secrets();
    const secret = s.generate();
    const sealed = s.seal('i1', secret);
    expect(sealed.hint).toBe(secret.slice(-4));
    expect(sealed.cipher).not.toContain(secret);
    expect(s.open('i1', sealed.cipher)).toBe(secret);
  });

  it('refuses to open a secret under another integration id (the id is authenticated)', () => {
    const s = secrets();
    const sealed = s.seal('i1', s.generate());
    expect(() => s.open('i2', sealed.cipher)).toThrow();
  });
});
