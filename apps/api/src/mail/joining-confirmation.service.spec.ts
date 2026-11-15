import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { JoiningConfirmationService } from './joining-confirmation.service.js';
import type { MailMessage, MailService } from './mail.service.js';

type Person = { email: string; archivedAt: Date | null };

function setup(owner: { reportsTo: Person | null }, clientManager: Person) {
  const sent: MailMessage[] = [];
  const prisma = {
    submission: {
      findUnique: vi.fn().mockResolvedValue({
        owner: { email: 'rec@x.test', ...owner },
        joining: null,
        candidate: { name: 'Deepa', vendor: null },
        requirement: {
          title: 'Dev',
          client: { name: 'Acme', manager: clientManager },
        },
      }),
    },
  } as unknown as PrismaService;
  const mail = {
    isSetUp: () => true,
    send: (m: MailMessage) => {
      sent.push(m);
      return Promise.resolve();
    },
  } as unknown as MailService;
  return { svc: new JoiningConfirmationService(prisma, mail), sent };
}

const clientManager: Person = { email: 'clientmgr@x.test', archivedAt: null };

describe('JoiningConfirmationService CC', () => {
  it('CCs the reporting manager, not the client Manager', async () => {
    const { svc, sent } = setup(
      { reportsTo: { email: 'boss@x.test', archivedAt: null } },
      clientManager,
    );
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual(['boss@x.test']);
  });

  it('falls back to the client Manager with no reporting manager', async () => {
    const { svc, sent } = setup({ reportsTo: null }, clientManager);
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual(['clientmgr@x.test']);
  });

  it('falls back when the reporting manager is archived', async () => {
    const { svc, sent } = setup(
      { reportsTo: { email: 'boss@x.test', archivedAt: new Date() } },
      clientManager,
    );
    await svc.send('s1');
    expect(sent[0]?.cc).toEqual(['clientmgr@x.test']);
  });
});
