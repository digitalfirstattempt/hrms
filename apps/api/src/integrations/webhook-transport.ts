import { Injectable } from '@nestjs/common';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { publicLookup } from './webhook-target.js';

/** Idle limit of the socket, and the hard limit of the whole try (connect, send and read), so a receiver that drips bytes cannot hold a try open. */
export const WEBHOOK_TIMEOUT_MS = 5_000;
export const WEBHOOK_DEADLINE_MS = 10_000;
/** Reply bytes read before the try is cut: the body is dropped anyway, so a receiver that never stops sending is a failed try. */
export const WEBHOOK_MAX_REPLY_BYTES = 64 * 1024;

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
  /** Whole-try limit; a test shortens it. */
  deadlineMs = WEBHOOK_DEADLINE_MS;
  /** What a test swaps to talk to a local server; production never does. */
  send: typeof httpRequest | typeof httpsRequest = httpsRequest;
  lookup: typeof publicLookup | undefined = publicLookup;

  post(
    url: URL,
    headers: Record<string, string>,
    body: string,
  ): Promise<TransportResult> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const settle = (done: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        done();
      };
      const fail = (message: string) => {
        settle(() => reject(new TransportError(message)));
        req.destroy();
      };
      const deadline = setTimeout(
        () => fail('The receiver did not answer in time.'),
        this.deadlineMs,
      );
      const req = this.send(
        url,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
          lookup: this.lookup,
          timeout: WEBHOOK_TIMEOUT_MS,
        },
        (res) => {
          let read = 0;
          res.on('data', (chunk: Buffer) => {
            read += chunk.length;
            if (read > WEBHOOK_MAX_REPLY_BYTES) {
              fail('The receiver sent too much data.');
              res.destroy();
            }
          });
          res.on('end', () =>
            settle(() => resolve({ status: res.statusCode ?? 0 })),
          );
          res.on('error', () => fail('The receiver stopped answering.'));
        },
      );
      req.on('timeout', () => fail('The receiver did not answer in time.'));
      req.on('error', (error: NodeJS.ErrnoException) =>
        fail(
          error.code === 'EBLOCKED'
            ? 'The address is not allowed.'
            : 'Could not connect to the receiver.',
        ),
      );
      req.end(body);
    });
  }
}
