import { parsePayComponentFields } from './pay-component.js';

{
  describe('Common: stored pay component fields', () => {
    it('fills what an older audit row lacks and keeps what it has', () => {
      expect(parsePayComponentFields({})).toEqual({
        name: '',
        kind: 'FLAT_PAISE',
        value: 0,
        capPaise: null,
        active: true,
        sortOrder: 0,
      });
      expect(
        parsePayComponentFields({
          name: 'PF',
          kind: 'PERCENT_OF_GROSS',
          value: 1200,
          capPaise: 5,
          active: false,
          sortOrder: 3,
        }),
      ).toEqual({
        name: 'PF',
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: 5,
        active: false,
        sortOrder: 3,
      });
    });
  });
}
