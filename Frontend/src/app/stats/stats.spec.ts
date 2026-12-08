import { bars, change, niceMax, top } from './stats';

describe('stats', () => {
  const days = (n: number) => Array.from({ length: n }, (_, i) => ({ day: `d${i}`, count: 1 }));

  it('shows days, or complete weeks ending today', () => {
    expect(bars(days(30)).length).toBe(30);
    const weeks = bars(days(365));
    expect(weeks.length).toBe(52);
    expect(weeks.at(-1)).toEqual({ from: 'd358', to: 'd364', count: 7 });
    expect(weeks.every(w => w.count === 7)).toBe(true);
  });

  it('rounds the axis up', () => {
    expect([0, 1, 3, 9, 10, 11, 45, 130, 999].map(niceMax)).toEqual([2, 2, 4, 10, 10, 20, 50, 200, 1000]);
  });

  it('puts the rest together', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ name: i ? `n${i}` : '', count: 1 }));
    const t = top(many, 'Unknown');
    expect(t.length).toBe(8);
    expect(t[0].name).toBe('Unknown');
    expect(t.at(-1)).toEqual({ name: '3 others', count: 3 });
  });

  it('compares', () => {
    expect(change(15, 10)).toContain('+50 %');
    expect(change(5, 10)).toContain('−50 %');
    expect(change(0, 0)).toBe('');
  });
});
