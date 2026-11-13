import type { Prisma } from '../generated/prisma/client.js';
import {
  flagUnderCommitment,
  headcountNoticeKey,
  shortfallOf,
  underCommitmentMessage,
} from './headcount-commitment.js';

const caller = {
  id: '00000000-0000-4000-8000-000000000001',
  agencyId: '00000000-0000-4000-8000-000000000900',
};

describe('shortfallOf', () => {
  it('is null with no commitment or while it is met', () => {
    expect(shortfallOf(null, 0)).toBeNull();
    expect(shortfallOf(5, 5)).toBeNull();
    expect(shortfallOf(5, 9)).toBeNull();
  });

  it('is how far under the commitment the contract is', () => {
    expect(shortfallOf(5, 2)).toBe(3);
  });
});

describe('notice text', () => {
  it('keys the notice per agreement and deployment', () => {
    expect(headcountNoticeKey('a', 'd')).toBe('headcount:a:d');
  });

  it('names the client, agreement and both numbers', () => {
    expect(underCommitmentMessage('Deepa Textiles', 'MSA', 2, 5)).toBe(
      'The agreement "MSA" for Deepa Textiles has 2 deployed, under its committed headcount of 5.',
    );
  });
});

describe('flagUnderCommitment', () => {
  const setup = (agreement: unknown, deployed = 1) => {
    const createMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = {
      clientAgreement: { findUnique: vi.fn().mockResolvedValue(agreement) },
      employeeDeployment: { count: vi.fn().mockResolvedValue(deployed) },
      user: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'u1', mutedNotificationKinds: [] }]),
      },
      notification: { createMany },
    };
    return {
      tx: tx as unknown as Prisma.TransactionClient,
      tx_: tx,
      createMany,
    };
  };
  const agreement = (committed: number | null) => ({
    id: 'ag',
    title: 'MSA',
    committedHeadcount: committed,
    client: { name: 'Deepa Textiles', managerId: 'm1' },
  });

  it('does nothing for a deployment with no agreement', async () => {
    const { tx, tx_ } = setup(null);
    expect(await flagUnderCommitment(tx, caller, null, 'd')).toBeNull();
    expect(tx_.clientAgreement.findUnique).not.toHaveBeenCalled();
  });

  it('does nothing for a missing agreement or one with no commitment', async () => {
    const a = setup(null);
    expect(await flagUnderCommitment(a.tx, caller, 'ag', 'd')).toBeNull();
    const b = setup(agreement(null));
    expect(await flagUnderCommitment(b.tx, caller, 'ag', 'd')).toBeNull();
    expect(b.tx_.employeeDeployment.count).not.toHaveBeenCalled();
  });

  it('does nothing while the commitment is still met', async () => {
    const { tx, createMany } = setup(agreement(2), 2);
    expect(await flagUnderCommitment(tx, caller, 'ag', 'd')).toBeNull();
    expect(createMany).not.toHaveBeenCalled();
  });

  it('tells the Owners and the Manager and answers the shortfall', async () => {
    const { tx, createMany } = setup(agreement(5), 2);
    expect(await flagUnderCommitment(tx, caller, 'ag', 'd1')).toBe(3);
    const arg = createMany.mock.calls[0]?.[0] as {
      data: { documentKey: string; kind: string }[];
      skipDuplicates: boolean;
    };
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data[0]).toMatchObject({
      kind: 'HEADCOUNT_UNDER_COMMITMENT',
      documentKey: 'headcount:ag:d1',
    });
  });
});
