import type { Readable } from 'node:stream';
import {
  InternalServerErrorException,
  Logger,
  NotFoundException,
  StreamableFile,
  type HttpException,
} from '@nestjs/common';
import type { Response } from 'express';
import { attachmentDisposition } from './content-disposition.js';

const logger = new Logger('StoredFileDownload');

/** The response Nest hands a stream's error handler (the type is not exported by `@nestjs/common`). */
type DownloadResponse = Parameters<StreamableFile['errorHandler']>[1];

/** What a service hands back for a download: the open stream and the row's metadata. */
export type StoredFile = {
  stream: Readable;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

/** The sentence for a file that disappears between the stat and the read. */
export const FILE_NOT_READABLE = 'The file could not be read.';

/**
 * The download response for a stored file. Nest's default for a stream that fails answers 400
 * with `err.message` as text, and a read error's message holds the absolute path on the server.
 * This replaces it: the error is logged here (name and code only, never the message), and when
 * no byte has gone out the client gets the project's JSON error shape (404 for a missing file,
 * 500 otherwise); once the body has started the connection is destroyed so the client sees a
 * failed download, not a short file that looks whole.
 */
export function storedFileDownload(file: StoredFile): StreamableFile {
  return new StreamableFile(file.stream, {
    type: file.mimeType,
    length: file.sizeBytes,
    disposition: attachmentDisposition(file.fileName),
  }).setErrorHandler(failDownload);
}

/** The error handler `storedFileDownload` installs; exported for its unit test. */
export function failDownload(error: Error, response: DownloadResponse): void {
  const code = (error as NodeJS.ErrnoException).code;
  logger.error(
    `Download failed: ${error.name}${code ? ` ${code}` : ''}`,
    frames(error),
  );
  if (response.destroyed) return;
  const res = response as unknown as Response;
  if (response.headersSent) {
    // Part of the body is out already: a clean end would look like a complete file.
    res.destroy();
    return;
  }
  const http: HttpException =
    code === 'ENOENT'
      ? new NotFoundException(FILE_NOT_READABLE)
      : new InternalServerErrorException();
  // The file's own headers were set before the stream opened; none of them fits an error body.
  res.removeHeader('Content-Type');
  res.removeHeader('Content-Length');
  res.removeHeader('Content-Disposition');
  res.status(http.getStatus()).json(http.getResponse());
}

/** The stack without its message line(s), which hold the server path. */
function frames(error: Error): string | undefined {
  return error.stack
    ?.split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .join('\n');
}
