import { colorOf, logoBox } from './invoice-branding.js';

describe('colorOf', () => {
  it('turns #RRGGBB into 0..1 channels', () => {
    expect(colorOf('#FF0000')).toEqual([1, 0, 0]);
    expect(colorOf('#00ff80')?.[2]).toBeCloseTo(128 / 255);
  });

  it.each([null, '', 'FF0000', '#FFF', '#GG0000', '#FF00000'])(
    'refuses %s',
    (v) => expect(colorOf(v)).toBeNull(),
  );
});

describe('logoBox', () => {
  it('shrinks to fit and keeps the ratio', () => {
    expect(logoBox(400, 200, 100, 100)).toEqual({ width: 100, height: 50 });
    expect(logoBox(200, 400, 100, 100)).toEqual({ width: 50, height: 100 });
  });

  it('never enlarges past the pixels and never goes under 1', () => {
    expect(logoBox(10, 10, 100, 100)).toEqual({ width: 10, height: 10 });
    expect(logoBox(1000, 1, 10, 10)).toEqual({ width: 10, height: 1 });
  });
});
