import { describe, expect, it } from 'vitest';
import { rankPeople } from '../performance/performance-counts.js';
import { pickPerformers } from './team-performers.js';

const person = (name: string, joinings: number, submissions: number) => ({
  id: name,
  name,
  joinings,
  submissions,
});

const pick = (...people: ReturnType<typeof person>[]) =>
  pickPerformers(rankPeople(people));

describe('pickPerformers (T-781)', () => {
  it('has neither side for an empty team', () => {
    expect(pick()).toEqual({ top: null, lowest: null });
  });

  it('names the first and the last of the ranking', () => {
    const { top, lowest } = pick(
      person('Asha', 1, 5),
      person('Deepa', 3, 4),
      person('Bina', 1, 2),
    );
    expect(top).toMatchObject({ name: 'Deepa', joinings: 3, tiedWith: 0 });
    expect(lowest).toMatchObject({ name: 'Bina', submissions: 2, tiedWith: 0 });
  });

  it('shows a team of one as the top and no lowest', () => {
    const { top, lowest } = pick(person('Deepa', 0, 2));
    expect(top?.name).toBe('Deepa');
    expect(lowest).toBeNull();
  });

  it('has no lowest when everybody is level', () => {
    const { top, lowest } = pick(person('Asha', 1, 3), person('Bina', 1, 3));
    expect(top).toMatchObject({ name: 'Asha', tiedWith: 1 });
    expect(lowest).toBeNull();
  });

  it('has neither side while nobody has any activity', () => {
    expect(pick(person('Asha', 0, 0), person('Bina', 0, 0))).toEqual({
      top: null,
      lowest: null,
    });
  });

  it('shows a recruiter with no activity as the lowest when others have some', () => {
    const { top, lowest } = pick(person('Asha', 0, 4), person('Bina', 0, 0));
    expect(top?.name).toBe('Asha');
    expect(lowest).toMatchObject({ name: 'Bina', submissions: 0, tiedWith: 0 });
  });

  it('picks the last by name among several at the lowest score and counts the rest', () => {
    const { top, lowest } = pick(
      person('Deepa', 2, 5),
      person('Asha', 0, 1),
      person('Bina', 0, 1),
      person('Chitra', 0, 1),
    );
    expect(top?.name).toBe('Deepa');
    expect(lowest).toMatchObject({ name: 'Chitra', tiedWith: 2 });
  });
});
