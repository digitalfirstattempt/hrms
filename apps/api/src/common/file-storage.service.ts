import { randomUUID } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** A storage key: a UUID plus a short lower-case extension, e.g. `…-4a1b.pdf`. Nothing else. */
const KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/;

/**
 * Uploaded files on the API server's local disk, under `UPLOAD_DIR` (D-020). Files are
 * addressed by a key this service makes (`newKey`); a key is never built from a client
 * path or name, and any other string is refused, so a key cannot leave `UPLOAD_DIR`.
 * The database row that owns a file stores its key and metadata.
 */
@Injectable()
export class FileStorageService {
  private readonly root: string;

  constructor(config: ConfigService) {
    this.root = resolve(config.getOrThrow<string>('UPLOAD_DIR'));
  }

  /** A fresh key with this extension (`'.pdf'`, lower-case, with the dot). */
  newKey(extension: string): string {
    const key = `${randomUUID()}${extension}`;
    this.pathFor(key);
    return key;
  }

  /** Writes a new file. Fails if the key already exists, so a file is never overwritten. */
  async write(key: string, data: Buffer): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(this.root, { recursive: true });
    await writeFile(path, data, { flag: 'wx' });
  }

  /** Opens a file for streaming, or `null` when there is no file with this key. */
  async read(
    key: string,
  ): Promise<{ stream: ReadStream; size: number } | null> {
    const path = this.pathFor(key);
    try {
      const info = await stat(path);
      return { stream: createReadStream(path), size: info.size };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  /** Deletes a file. A key with no file is not an error. */
  async remove(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  private pathFor(key: string): string {
    if (!KEY_PATTERN.test(key)) {
      throw new Error('Invalid storage key.');
    }
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) {
      throw new Error('Invalid storage key.');
    }
    return path;
  }
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  );
}
