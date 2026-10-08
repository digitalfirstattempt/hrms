import { normalizeEmail } from './email.js';

describe('normalizeEmail', () => {
  it('lower-cases and trims an email', () => {
    expect(normalizeEmail('  Deepa@Example.COM ')).toBe('deepa@example.com');
  });

  it('leaves a normalised email unchanged', () => {
    expect(normalizeEmail('deepa@example.com')).toBe('deepa@example.com');
  });
});
