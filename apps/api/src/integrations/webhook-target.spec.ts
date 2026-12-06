import { INTEGRATION_URL_MAX } from '@fa/shared';
import {
  isBlockedAddress,
  parseTargetUrl,
  publicLookup,
} from './webhook-target.js';

const dns = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock('node:dns', () => ({ lookup: dns.lookup }));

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

describe('isBlockedAddress boundaries', () => {
  it.each([
    '10.255.255.255',
    '224.0.0.0',
    '240.0.0.0',
    '198.18.0.0',
    '198.19.255.255',
    '100.127.255.255',
    '192.0.2.1',
    '198.51.100.7',
    '203.0.113.9',
    '64:ff9b::1',
    '100::1',
  ])('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    '223.255.255.255',
    '198.20.0.0',
    '198.17.255.255',
    '100.128.0.1',
    '100.63.255.255',
    '172.15.255.255',
    '11.0.0.1',
  ])('allows %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe('parseTargetUrl details', () => {
  it('keeps the address as typed in the parsed url', () => {
    const text = 'https://hooks.example.co.in:8443/a?b=c';
    const parsed = parseTargetUrl(text);
    expect(parsed.ok && parsed.url.href).toBe(text);
  });

  it('accepts text of exactly the maximum length and refuses one character more', () => {
    const base = 'https://example.com/';
    const atMax = base + 'a'.repeat(INTEGRATION_URL_MAX - base.length);
    expect(atMax).toHaveLength(INTEGRATION_URL_MAX);
    expect(parseTargetUrl(atMax).ok).toBe(true);
    expect(parseTargetUrl(`${atMax}a`)).toEqual({
      ok: false,
      message: 'That address is too long.',
    });
  });

  it.each(['not a url', 'example.com/x', ''])(
    'asks for a full address for %j',
    (text) => {
      expect(parseTargetUrl(text)).toEqual({
        ok: false,
        message: 'Enter a full address such as https://example.com/hooks.',
      });
    },
  );

  it.each(['http://example.com/x', 'ftp://example.com/x'])(
    'refuses the scheme of %s with the not-allowed sentence',
    (text) => {
      const parsed = parseTargetUrl(text);
      expect(parsed.ok).toBe(false);
      expect(!parsed.ok && parsed.message).toMatch(/^Use an https address/);
    },
  );

  it.each([
    'https://user@example.com/x',
    'https://:pass@example.com/x',
    'https://user:pass@example.com/x',
  ])('refuses credentials in %s', (text) => {
    expect(parseTargetUrl(text)).toEqual({
      ok: false,
      message: 'Leave the user name and password out of the address.',
    });
  });

  it.each([
    'https://printer.home/x',
    'https://router.lan/x',
    'https://box.localdomain/x',
    'https://svc.internal/x',
    'https://localhost./x',
    'https://printer.local./x',
    'https://db/x',
  ])('refuses the internal name in %s', (text) => {
    const parsed = parseTargetUrl(text);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.message).toMatch(/^Use an https address/);
  });

  it.each([
    'https://notlocal.example.com/x',
    'https://internal.example.com/x',
    'https://mylocal.com/x',
    'https://localhost.example.com/x',
  ])('allows a name that only contains an internal word: %s', (text) => {
    expect(parseTargetUrl(text).ok).toBe(true);
  });

  it.each([
    'https://[fd12:3456::1]/x',
    'https://[fe80::1]/x',
    'https://10.255.255.255/x',
    'https://[::ffff:10.0.0.1]/x',
  ])('refuses the private literal %s', (text) => {
    expect(parseTargetUrl(text).ok).toBe(false);
  });

  it('accepts a public IPv4 literal just outside the carrier-grade range', () => {
    expect(parseTargetUrl('https://100.128.0.1/x').ok).toBe(true);
  });
});

describe('publicLookup', () => {
  type Reply = (
    error: NodeJS.ErrnoException | null,
    addresses: { address: string; family: number }[],
  ) => void;
  const answer = (
    error: NodeJS.ErrnoException | null,
    list: { address: string; family: number }[],
  ) => {
    dns.lookup.mockImplementation(
      (_host: string, _options: unknown, cb: Reply) => cb(error, list),
    );
  };
  const call = (options: { all?: boolean } | number | undefined) =>
    new Promise<{
      error: NodeJS.ErrnoException | null;
      address: unknown;
      family: number | undefined;
    }>((resolve) => {
      publicLookup('hooks.example.com', options, (error, address, family) =>
        resolve({ error, address, family }),
      );
    });

  beforeEach(() => {
    dns.lookup.mockReset();
  });

  it('asks the resolver for every address of the name', async () => {
    answer(null, [{ address: '8.8.8.8', family: 4 }]);
    await call(undefined);
    expect(dns.lookup).toHaveBeenCalledWith(
      'hooks.example.com',
      { all: true },
      expect.any(Function),
    );
  });

  it('returns the first address and its family by default', async () => {
    answer(null, [
      { address: '8.8.8.8', family: 4 },
      { address: '1.1.1.1', family: 4 },
    ]);
    expect(await call(undefined)).toEqual({
      error: null,
      address: '8.8.8.8',
      family: 4,
    });
    expect(await call(4)).toEqual({
      error: null,
      address: '8.8.8.8',
      family: 4,
    });
    expect(await call({ all: false })).toEqual({
      error: null,
      address: '8.8.8.8',
      family: 4,
    });
  });

  it('returns the whole list, unchanged, when all is true', async () => {
    const list = [
      { address: '8.8.8.8', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ];
    answer(null, list);
    const result = await call({ all: true });
    expect(result.error).toBeNull();
    expect(result.address).toEqual(list);
  });

  it('refuses when any answer is a blocked address', async () => {
    answer(null, [
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
    const result = await call(undefined);
    expect(result.error?.code).toBe('EBLOCKED');
    expect(result.error?.message).toBe('The address is not allowed.');
    expect(result.address).toBe('');
  });

  it('refuses when the lookup returns no address', async () => {
    answer(null, []);
    const result = await call({ all: true });
    expect(result.error?.code).toBe('EBLOCKED');
    expect(result.error?.message).toBe('The address is not allowed.');
  });

  it('passes a resolver error on as the same object', async () => {
    const failure = Object.assign(new Error('not found'), {
      code: 'ENOTFOUND',
    }) as NodeJS.ErrnoException;
    answer(failure, []);
    const result = await call(undefined);
    expect(result.error).toBe(failure);
    expect(result.address).toBe('');
  });
});

describe('webhook target edge cases', () => {
  it('judges an empty string and a bare name as blocked', () => {
    expect(isBlockedAddress('')).toBe(true);
    expect(isBlockedAddress('example.com')).toBe(true);
  });

  it.each(['https://example.com./x', 'https://hooks.example.co.in./x'])(
    'accepts the public name with a trailing dot: %s',
    (text) => {
      const parsed = parseTargetUrl(text);
      expect(parsed.ok).toBe(true);
      expect(parsed.ok && parsed.url.hostname).toBe(new URL(text).hostname);
    },
  );

  it.each([
    'https://[2002:7f00:1::]/x',
    'https://[2002:a00:1::]/x',
    'https://[2001::1]/x',
    'https://[2001:db8::1]/x',
  ])('refuses the tunnel or documentation IPv6 literal %s', (text) => {
    expect(parseTargetUrl(text).ok).toBe(false);
  });

  it.each([
    ['100.127.255.255', true],
    ['100.128.0.1', false],
    ['172.31.255.255', true],
    ['172.32.0.1', false],
    ['9.255.255.255', false],
    ['223.255.255.255', false],
    ['224.0.0.1', true],
  ])('judges the range edge %s as blocked=%s', (address, blocked) => {
    expect(isBlockedAddress(address)).toBe(blocked);
  });

  it('treats a null options value as not-all', async () => {
    dns.lookup.mockReset();
    dns.lookup.mockImplementation(
      (
        _host: string,
        _options: unknown,
        cb: (e: null, a: { address: string; family: number }[]) => void,
      ) =>
        cb(null, [
          { address: '93.184.216.34', family: 4 },
          { address: '2606:2800::1', family: 6 },
        ]),
    );
    const cb = vi.fn();
    publicLookup('example.com', null as unknown as { all?: boolean }, cb);
    expect(cb).toHaveBeenCalledWith(null, '93.184.216.34', 4);
  });
});
