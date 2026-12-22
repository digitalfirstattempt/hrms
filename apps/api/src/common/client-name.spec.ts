import { describe, expect, it } from 'vitest';
import { clientNameOf, maskClientName } from './client-name.js';

describe('clientNameOf', () => {
  it('gives the name only when the requirement shows it', () => {
    const client = { name: 'Acme' };
    expect(clientNameOf({ showClientName: true, client })).toBe('Acme');
    expect(clientNameOf({ showClientName: false, client })).toBeNull();
  });
});

describe('maskClientName', () => {
  it('masks whole words in any case, with or without the legal ending', () => {
    expect(maskClientName('ACME pvt. ltd. and Acme', 'Acme Pvt Ltd')).toBe(
      'Confidential Client. and Confidential Client',
    );
  });

  it('leaves other words and a name with no letter or digit alone', () => {
    expect(maskClientName('Start date', 'Star')).toBe('Start date');
    expect(maskClientName('a - b', '-')).toBe('a - b');
    expect(maskClientName('', 'Acme')).toBe('');
  });
});
