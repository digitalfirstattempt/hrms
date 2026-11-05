import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  TransportError,
  WEBHOOK_MAX_REPLY_BYTES,
  WebhookTransport,
} from './webhook-transport.js';

/** Real sockets against a local server; the transport is pointed at plain http on loopback for the test only. */
describe('WebhookTransport', () => {
  let server: Server | undefined;
  const sockets = new Set<import('node:net').Socket>();

  const serve = async (
    handler: Parameters<typeof createServer>[1],
  ): Promise<URL> => {
    server = createServer(handler);
    server.on('connection', (s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    await new Promise<void>((resolve) =>
      server!.listen(0, '127.0.0.1', resolve),
    );
    return new URL(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    );
  };
  const transport = (deadlineMs = 10_000) => {
    const t = new WebhookTransport();
    t.send = httpRequest;
    t.lookup = undefined;
    t.deadlineMs = deadlineMs;
    return t;
  };

  afterEach(async () => {
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) =>
      server ? server.close(() => resolve()) : resolve(),
    );
    server = undefined;
  });

  it('returns the status code of a normal reply', async () => {
    const url = await serve((_req, res) => res.writeHead(204).end());
    await expect(transport().post(url, {}, '{}')).resolves.toEqual({
      status: 204,
    });
  });

  it('cuts a receiver that keeps dripping bytes at the overall deadline', async () => {
    const url = await serve((_req, res) => {
      res.writeHead(200);
      const timer = setInterval(() => res.write('x'), 20);
      res.on('close', () => clearInterval(timer));
    });
    const started = Date.now();
    await expect(transport(300).post(url, {}, '{}')).rejects.toThrow(
      new TransportError('The receiver did not answer in time.'),
    );
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('cuts a reply larger than the byte cap as a failed try', async () => {
    const url = await serve((_req, res) => {
      res.writeHead(200);
      res.write(Buffer.alloc(WEBHOOK_MAX_REPLY_BYTES + 1024, 'x'));
      const timer = setInterval(() => res.write('x'), 20);
      res.on('close', () => clearInterval(timer));
    });
    await expect(transport().post(url, {}, '{}')).rejects.toThrow(
      new TransportError('The receiver sent too much data.'),
    );
  });

  it('answers a refused connection with a fixed sentence', async () => {
    const url = await serve((_req, res) => res.end());
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    await expect(transport().post(url, {}, '{}')).rejects.toThrow(
      new TransportError('Could not connect to the receiver.'),
    );
  });
});
