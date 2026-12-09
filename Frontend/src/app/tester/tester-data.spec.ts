import { buildStamp } from './tester-data';
import { keyOf } from './tester-sync';

describe('build stamp', () => {
  it('names the builds offered now, like Igor does', () => {
    expect(buildStamp([{ build: '101-1' }, { build: '100-1', trashed: true }, { build: '99-2' }, { build: '101-1' }, { build: null }])).toBe('101-1+99-2');
  });
  it('is empty without builds', () => { expect(buildStamp([{ build: null }, {}])).toBe(''); });
});

describe('confirmations and builds', () => {
  const station = (build?: string) => ({ id: 'a', side: 'air' as const, device: 'X20', modules: [], camera: 'c', version: '3.0', build, picture: '' });
  it('a build still uploading does not change the stamp', () => {
    expect(buildStamp([{ build: 'A', state: 'READY' }, { build: 'B', state: 'UPLOADING' }])).toBe('A');
  });
  it('a confirmation of one build is not one of its replacement, and old ones keep their key', () => {
    const ground = { ...station(), id: 'g', side: 'ground' as const };
    expect(keyOf({ air: station('A'), ground })).not.toBe(keyOf({ air: station('B'), ground }));
    expect(keyOf({ air: station(), ground })).toContain(':3.0/3.0');
  });
});
