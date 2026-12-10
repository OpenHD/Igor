import { parseLog, sizeText, typeOf } from './tester-files';

describe('attached files', () => {
  it('finds errors and warnings in a log', () => {
    const lines = parseLog('start\r\n\x1b[31mERROR no camera\x1b[0m\nWarning: hot\n0 errors\nterror\n');
    expect(lines.map(x => x.level)).toEqual(['', 'error', 'warn', '', '']);
    expect(lines[1]).toMatchObject({ n: 2, text: 'ERROR no camera' });
  });
  it('knows what a file is', () => {
    expect(['a.JPG', 'b.mov', 'c.log', 'd.log.gz', 'e.tar.gz', 'f.zip', 'g.svg'].map(x => typeOf(x))).toEqual(['IMAGE', 'VIDEO', 'LOG', 'LOG', 'OTHER', 'OTHER', 'OTHER']);
  });
  it('writes sizes for people', () => { expect([0, 12, 2048, 5242880].map(sizeText)).toEqual(['', '12 B', '2 KB', '5.0 MB']); });
});
