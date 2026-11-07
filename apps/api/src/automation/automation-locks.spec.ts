import { AUTOMATION_RULES_MAX, AUTOMATION_RUNS_PER_MINUTE } from '@fa/shared';
import { AutomationRulesService } from './automation-rules.service.js';
import { AutomationRunnerService } from './automation-runner.service.js';

/** T-871: the cap checks take an advisory lock before they count, so parallel callers cannot overshoot. */
describe('automation cap locks', () => {
  const order: string[] = [];
  const makeTx = (count: number, recentStatuses: string[] = []) => ({
    $executeRaw: vi.fn((strings: TemplateStringsArray) => {
      order.push(`lock:${strings.join('?')}`);
      return Promise.resolve(1);
    }),
    automationRule: {
      count: vi.fn(() => {
        order.push('count');
        return Promise.resolve(count);
      }),
      create: vi.fn(),
    },
    automationRun: {
      findMany: vi.fn(() => {
        order.push('recent');
        return Promise.resolve(recentStatuses.map((status) => ({ status })));
      }),
      create: vi.fn((args: { data: { status: string } }) => {
        order.push(`create:${args.data.status}`);
        return Promise.resolve({ id: 'run-1' });
      }),
    },
  });
  const prismaOf = (tx: ReturnType<typeof makeTx>) => ({
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  });

  beforeEach(() => {
    order.length = 0;
  });

  it('locks the rule table before counting live rules, and refuses at the cap', async () => {
    const tx = makeTx(AUTOMATION_RULES_MAX);
    const service = new AutomationRulesService(prismaOf(tx) as never);
    // The people check reads users; this case is about the lock and the cap only.
    Object.assign(service, { assertPeople: () => Promise.resolve() });
    await expect(
      service.create({ id: 'u1', agencyId: 'a1' }, {
        name: 'Deepa rule',
        event: 'submission.stage_changed',
        conditions: [],
        actions: [{ type: 'NOTIFY', userId: 'u1', text: 'Hi' }],
      } as never),
    ).rejects.toThrow();
    expect(order[0]).toContain("hashtext('automation_rules')");
    expect(order[1]).toBe('count');
    expect(tx.automationRule.create).not.toHaveBeenCalled();
  });

  const runRule = (tx: ReturnType<typeof makeTx>) => {
    const service = new AutomationRunnerService(
      prismaOf(tx) as never,
      {} as never,
      {} as never,
    );
    const rule = {
      id: 'rule-1',
      name: 'Deepa rule',
      actions: [],
      createdBy: {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: 'u1',
        name: 'Deepa',
        role: 'BOSS',
        archivedAt: null,
      },
    };
    return (
      service as unknown as {
        runRule: (...a: unknown[]) => Promise<void>;
      }
    ).runRule(
      rule,
      'submission.stage_changed',
      { id: 's1', facts: {} },
      new Date(),
    );
  };

  it('locks the rule before counting its recent runs and writes one BLOCKED row at the cap', async () => {
    const full = Array.from(
      { length: AUTOMATION_RUNS_PER_MINUTE },
      () => 'SUCCEEDED',
    );
    const tx = makeTx(0, full);
    await runRule(tx);
    expect(order).toEqual([
      expect.stringContaining('lock:'),
      'recent',
      'create:BLOCKED',
    ]);
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual([
      'automation_rule_runs:rule-1',
    ]);
  });

  it('writes no second BLOCKED row when one is already in the window', async () => {
    const full = Array.from(
      { length: AUTOMATION_RUNS_PER_MINUTE - 1 },
      () => 'SUCCEEDED',
    );
    const tx = makeTx(0, [...full, 'BLOCKED']);
    await runRule(tx);
    expect(tx.automationRun.create).not.toHaveBeenCalled();
  });
});
