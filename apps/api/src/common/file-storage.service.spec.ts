import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { FileStorageService } from './file-storage.service.js';

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe('FileStorageService', () => {
  let dir: string;
  let storage: FileStorageService;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fa-storage-'));
    const config = {
      getOrThrow: (key: string) => {
        if (key !== 'UPLOAD_DIR') throw new Error(`unexpected ${key}`);
        return join(dir, 'uploads');
      },
    } as unknown as ConfigService;
    storage = new FileStorageService(config);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('makes keys of a UUID and the extension', () => {
    expect(storage.newKey('.pdf')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/,
    );
    expect(storage.newKey('.pdf')).not.toBe(storage.newKey('.pdf'));
  });

  it('writes, reads back and removes a file, creating UPLOAD_DIR', async () => {
    const key = storage.newKey('.pdf');
    await storage.write(key, Buffer.from('%PDF-1.4 hello'));
    expect(await readdir(join(dir, 'uploads'))).toEqual([key]);

    const file = await storage.read(key);
    expect(file?.size).toBe(14);
    expect((await readAll(file!.stream)).toString()).toBe('%PDF-1.4 hello');

    await storage.remove(key);
    expect(await storage.read(key)).toBeNull();
  });

  it('never overwrites an existing key', async () => {
    const key = storage.newKey('.doc');
    await storage.write(key, Buffer.from('one'));
    await expect(storage.write(key, Buffer.from('two'))).rejects.toThrow();
  });

  it('reads a missing key as null and removes it without error', async () => {
    const key = storage.newKey('.docx');
    expect(await storage.read(key)).toBeNull();
    await expect(storage.remove(key)).resolves.toBeUndefined();
  });

  it.each([
    '../secret.pdf',
    '../../etc/passwd',
    '/etc/passwd',
    'resume.pdf',
    '00000000-0000-4000-8000-000000000000.pdf/../../x',
    '00000000-0000-4000-8000-000000000000',
    '00000000-0000-4000-8000-000000000000.PDF',
    '',
  ])('refuses the key %j', async (key) => {
    await expect(storage.write(key, Buffer.from('x'))).rejects.toThrow(
      'Invalid storage key.',
    );
    await expect(storage.read(key)).rejects.toThrow('Invalid storage key.');
    await expect(storage.remove(key)).rejects.toThrow('Invalid storage key.');
  });

  it('refuses an extension that would make an invalid key', () => {
    expect(() => storage.newKey('/../x')).toThrow('Invalid storage key.');
  });
});
