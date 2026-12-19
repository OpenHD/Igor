import { describe, expect, it } from 'vitest';
import { firstVersion } from './flow-store';

describe('firstVersion', () => {
  it('fills the prefix of a line up to x.y.z', () => {
    expect(firstVersion('3.0')).toBe('3.0.0');
    expect(firstVersion('3.0.')).toBe('3.0.0');
    expect(firstVersion('4')).toBe('4.0.0');
    expect(firstVersion('3.0.0')).toBe('3.0.0');
  });
});
