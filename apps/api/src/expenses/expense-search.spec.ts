import { expenseSearch } from './expense-search.js';

describe('expenseSearch (T-2508)', () => {
  it('finds the text in the title or the notes, in any case', () => {
    expect(expenseSearch('taxi')).toEqual({
      OR: [
        { title: { contains: 'taxi', mode: 'insensitive' } },
        { notes: { contains: 'taxi', mode: 'insensitive' } },
      ],
    });
  });
});
