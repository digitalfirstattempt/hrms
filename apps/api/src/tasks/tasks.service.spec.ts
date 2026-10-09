import {
  assignedMessage,
  dueWindowWhere,
  kolkataToday,
  taskEditError,
} from './tasks.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e5f1a-3c4d-4e6f-8a9b-1c2d3e4f5a6b';

describe('kolkataToday', () => {
  it('uses the Asia/Kolkata date, not the UTC date', () => {
    // 20:00 UTC on 9 Oct is 01:30 on 10 Oct in India.
    expect(kolkataToday(new Date('2026-10-09T20:00:00Z')).toISOString()).toBe(
      '2026-10-10T00:00:00.000Z',
    );
    expect(kolkataToday(new Date('2026-10-09T10:00:00Z')).toISOString()).toBe(
      '2026-10-09T00:00:00.000Z',
    );
  });
});

describe('dueWindowWhere', () => {
  const today = new Date('2026-10-09T00:00:00.000Z');
  const tomorrow = new Date('2026-10-10T00:00:00.000Z');

  it('overdue is before today and not done', () => {
    expect(dueWindowWhere('OVERDUE', today)).toEqual({
      dueDate: { lt: today },
      status: { not: 'DONE' },
    });
  });

  it('today, tomorrow and later match the business date', () => {
    expect(dueWindowWhere('TODAY', today)).toEqual({ dueDate: today });
    expect(dueWindowWhere('TOMORROW', today)).toEqual({ dueDate: tomorrow });
    expect(dueWindowWhere('LATER', today)).toEqual({
      dueDate: { gt: tomorrow },
    });
  });
});

describe('taskEditError', () => {
  const givenToMe = { assigneeId: ME, createdById: OTHER };
  const mine = { assigneeId: OTHER, createdById: ME };

  it('the creator may change anything', () => {
    expect(
      taskEditError({ id: ME, role: 'TL' }, mine, {
        title: 'Call Deepa',
        assigneeId: ME,
      }),
    ).toBeNull();
  });

  it('the Owner may change anything', () => {
    expect(
      taskEditError(
        { id: ME, role: 'BOSS' },
        { ...mine, createdById: OTHER },
        {
          title: 'Call Deepa',
        },
      ),
    ).toBeNull();
  });

  it('the assignee may change only the status', () => {
    const me = { id: ME, role: 'RECRUITER' } as const;
    expect(taskEditError(me, givenToMe, { status: 'DONE' })).toBeNull();
    expect(
      taskEditError(me, givenToMe, { status: 'DONE', title: undefined }),
    ).toBeNull();
    expect(taskEditError(me, givenToMe, { title: 'Something else' })).toBe(
      'You can only change the status of a task given to you.',
    );
  });

  it('someone who only sees the task may not change it', () => {
    expect(
      taskEditError(
        { id: ME, role: 'MANAGER' },
        { assigneeId: OTHER, createdById: OTHER },
        { status: 'DONE' },
      ),
    ).toBe('Only the person who created this task can change it.');
  });
});

describe('assignedMessage', () => {
  it('names who gave it and what it is', () => {
    expect(assignedMessage('Deepa', 'TASK', 'Send the CVs')).toBe(
      'Deepa gave you a task: Send the CVs',
    );
    expect(assignedMessage('Deepa', 'FOLLOW_UP', 'Call back')).toBe(
      'Deepa gave you a follow-up: Call back',
    );
  });
});
