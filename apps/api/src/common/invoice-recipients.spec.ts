import { describe, expect, it, vi } from 'vitest';
import {
  lockInvoiceRow,
  ownerAndClientManagerIds,
} from './invoice-recipients.js';

const caller = { id: 'me', agencyId: 'ag1' };

function tx(ids: string[]) {
  return {
    user: { findMany: vi.fn().mockResolvedValue(ids.map((id) => ({ id }))) },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
}

describe('ownerAndClientManagerIds', () => {
  it('asks for active Owners and the client manager inside the caller agency', async () => {
    const t = tx(['o1', 'm1']);
    const ids = await ownerAndClientManagerIds(t as never, caller, 'm1');
    expect(t.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: 'ag1',
        archivedAt: null,
        OR: [{ role: 'BOSS' }, { id: 'm1' }],
      },
      select: { id: true },
    });
    expect(ids).toEqual(['o1', 'm1']);
  });

  it('never returns the caller', async () => {
    const t = tx(['me', 'm1']);
    expect(await ownerAndClientManagerIds(t as never, caller, 'm1')).toEqual([
      'm1',
    ]);
  });

  it('returns nothing when nobody else is left', async () => {
    const t = tx([]);
    expect(await ownerAndClientManagerIds(t as never, caller, 'm1')).toEqual(
      [],
    );
  });
});

describe('lockInvoiceRow', () => {
  it('runs one FOR UPDATE on the invoice id', async () => {
    const t = tx([]);
    await lockInvoiceRow(t as never, 'inv1');
    expect(t.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings, id] = t.$queryRaw.mock.calls[0] as [string[], string];
    expect(strings.join('?')).toContain('FOR UPDATE');
    expect(id).toBe('inv1');
  });
});
