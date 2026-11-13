import { vi } from 'vitest';

const lookup = vi.fn();
vi.mock('node:dns', () => ({
  lookup: (...args: unknown[]) => lookup(...args),
}));

import { publicLookup } from './webhook-target.js';

type Answer = { address: string; family: number }[];

function resolves(addresses: Answer): void {
  lookup.mockImplementation(
    (_host: string, _opts: unknown, cb: (e: Error | null, a: Answer) => void) =>
      cb(null, addresses),
  );
}

function call(options?: { all?: boolean } | number) {
  return new Promise<{
    error: NodeJS.ErrnoException | null;
    address: unknown;
    family?: number;
  }>((resolve) =>
    publicLookup('hooks.example.com', options, (error, address, family) =>
      resolve({ error, address, family }),
    ),
  );
}

describe('publicLookup', () => {
  it('answers the first public address like dns.lookup', async () => {
    resolves([{ address: '8.8.8.8', family: 4 }]);
    await expect(call()).resolves.toEqual({
      error: null,
      address: '8.8.8.8',
      family: 4,
    });
  });

  it('answers the whole list when asked for all', async () => {
    const list = [
      { address: '8.8.8.8', family: 4 },
      { address: '1.1.1.1', family: 4 },
    ];
    resolves(list);
    const out = await call({ all: true });
    expect(out.address).toEqual(list);
  });

  it('refuses a name when any answer is a private address (DNS rebinding)', async () => {
    resolves([
      { address: '8.8.8.8', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ]);
    const out = await call();
    expect(out.error?.code).toBe('EBLOCKED');
    expect(out.error?.message).toBe('The address is not allowed.');
  });

  it('refuses a name with no answers', async () => {
    resolves([]);
    expect((await call()).error?.code).toBe('EBLOCKED');
  });

  it('passes a resolver error through', async () => {
    lookup.mockImplementation(
      (_h: string, _o: unknown, cb: (e: Error | null, a: Answer) => void) =>
        cb(new Error('ENOTFOUND'), []),
    );
    expect((await call(4)).error?.message).toBe('ENOTFOUND');
  });
});
