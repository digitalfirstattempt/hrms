import { Injectable } from '@nestjs/common';
import { request } from 'node:https';
import { publicLookup } from './webhook-target.js';

export const WEBHOOK_TIMEOUT_MS = 5_000;

/** What came back from the receiver: the status code only. The reply body is read to the end and dropped. */
export type TransportResult = { status: number };

/** A failure with one fixed sentence that is safe to store and show; it never holds a URL, a header or part of a reply. */
export class TransportError extends Error {}

/**
 * The one place a webhook leaves the server (T-872, D-304). `https` only, the connection's DNS lookup is `publicLookup`,
 * redirects are not followed (a 3xx counts as a failed try), 5 second limit. Tests replace this class, so the e2e never
 * opens a socket; the address rules are tested on `webhook-target.ts`.
 */
@Injectable()
export class WebhookTransport {
  post(
    url: URL,
    headers: Record<string, string>,
    body: string,
  ): Promise<TransportResult> {
    return new Promise((resolve, reject) => {
      const req = request(
        url,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
          lookup: publicLookup,
          timeout: WEBHOOK_TIMEOUT_MS,
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
          res.on('error', () =>
            reject(new TransportError('The receiver stopped answering.')),
          );
        },
      );
      req.on('timeout', () => {
        req.destroy();
        reject(new TransportError('The receiver did not answer in time.'));
      });
      req.on('error', (error: NodeJS.ErrnoException) =>
        reject(
          new TransportError(
            error.code === 'EBLOCKED'
              ? 'The address is not allowed.'
              : 'Could not connect to the receiver.',
          ),
        ),
      );
      req.end(body);
    });
  }
}
