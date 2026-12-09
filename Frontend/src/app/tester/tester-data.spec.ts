import { buildStamp } from './tester-data';

describe('build stamp', () => {
  it('names the builds offered now, like Igor does', () => {
    expect(buildStamp([{ build: '101-1' }, { build: '100-1', trashed: true }, { build: '99-2' }, { build: '101-1' }, { build: null }])).toBe('101-1+99-2');
  });
  it('is empty without builds', () => { expect(buildStamp([{ build: null }, {}])).toBe(''); });
});
