import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { INTEGRATION_URL_MAX } from '@fa/shared';

/**
 * Where a webhook may be sent (T-872, D-304). A receiver must be an https address on the public internet: never a
 * loopback, private, link-local, carrier-grade NAT, multicast or reserved address, and never a name that resolves to one.
 * `parseTargetUrl` checks the text on save; `publicLookup` is the DNS lookup the connection itself uses, so a name that
 * pointed at a public address when saved and at a private one later (DNS rebinding) is refused at connect time.
 */
const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  // Teredo, documentation and 6to4 (which embeds an IPv4 address that could be private).
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED.addSubnet(net, prefix, 'ipv6');
}

/** True for an address a webhook must never reach. An IPv4 address written as IPv6 (`::ffff:127.0.0.1`) is judged as IPv4. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  return BLOCKED.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

const NOT_ALLOWED =
  'Use an https address on the public internet. Local, private and internal addresses are not allowed.';
const INTERNAL_NAME = /(^|\.)(localhost|local|internal|localdomain|home|lan)$/i;

export type ParsedTarget =
  { ok: true; url: URL } | { ok: false; message: string };

/** Checks a receiver address as typed. Names are checked again when the connection is made. */
export function parseTargetUrl(text: string): ParsedTarget {
  if (text.length > INTEGRATION_URL_MAX) {
    return { ok: false, message: 'That address is too long.' };
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return {
      ok: false,
      message: 'Enter a full address such as https://example.com/hooks.',
    };
  }
  if (url.protocol !== 'https:') return { ok: false, message: NOT_ALLOWED };
  if (url.username || url.password) {
    return {
      ok: false,
      message: 'Leave the user name and password out of the address.',
    };
  }
  // A trailing dot (`localhost.`) is the same name: drop it so the checks below see the whole label.
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host) !== 0) {
    return isBlockedAddress(host)
      ? { ok: false, message: NOT_ALLOWED }
      : { ok: true, url };
  }
  // A name with no dot is an intranet name (`db`, `metadata`); the rest of the list names the usual internal suffixes.
  if (!host.includes('.') || INTERNAL_NAME.test(host)) {
    return { ok: false, message: NOT_ALLOWED };
  }
  return { ok: true, url };
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** Drop-in for the `lookup` option of `https.request`: resolves like `dns.lookup` but fails when any answer is a blocked address. */
export function publicLookup(
  hostname: string,
  options: { all?: boolean } | number | undefined,
  callback: LookupCallback,
): void {
  const all = typeof options === 'object' && options?.all === true;
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    if (
      addresses.length === 0 ||
      addresses.some((a) => isBlockedAddress(a.address))
    ) {
      const blocked = new Error(
        'The address is not allowed.',
      ) as NodeJS.ErrnoException;
      blocked.code = 'EBLOCKED';
      return callback(blocked, '');
    }
    const first = addresses[0];
    if (all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
}
