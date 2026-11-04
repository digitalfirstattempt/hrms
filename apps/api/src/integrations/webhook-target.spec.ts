import { isBlockedAddress, parseTargetUrl } from './webhook-target.js';

describe('isBlockedAddress', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    'not an address',
  ])('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.32.0.1',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
  ])('allows %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe('parseTargetUrl', () => {
  it.each([
    'https://example.com/hooks',
    'https://hooks.example.co.in:8443/a?b=c',
    'https://8.8.8.8/x',
    'https://[2606:4700:4700::1111]/x',
  ])('accepts %s', (text) => {
    expect(parseTargetUrl(text).ok).toBe(true);
  });

  it.each([
    'http://example.com/hooks',
    'ftp://example.com',
    'https://localhost/x',
    'https://app.localhost/x',
    'https://db/x',
    'https://metadata.internal/x',
    'https://printer.local/x',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'https://[::ffff:127.0.0.1]/x',
    'https://169.254.169.254/latest/meta-data',
    'https://0x7f000001/x',
    'https://2130706433/x',
    'https://user:pass@example.com/x',
    'example.com/x',
    '',
    `https://example.com/${'a'.repeat(2100)}`,
  ])('refuses %s', (text) => {
    expect(parseTargetUrl(text).ok).toBe(false);
  });
});
