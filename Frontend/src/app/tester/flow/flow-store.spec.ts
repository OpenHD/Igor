import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { FlowStore, Run, Stage, Target, firstVersion } from './flow-store';

describe('firstVersion', () => {
  it('fills the prefix of a line up to x.y.z', () => {
    expect(firstVersion('3.0')).toBe('3.0.0');
    expect(firstVersion('3.0.')).toBe('3.0.0');
    expect(firstVersion('4')).toBe('4.0.0');
    expect(firstVersion('3.0.0')).toBe('3.0.0');
  });
});

// As the backend counts, see FlowTests.kt
describe('what comes next for a release', () => {
  const t: Target = { id: 't', version: '3.0.0', title: '', line: '3.0', branch: 'dev-release', state: 'development', notes: '' };
  const github = (id: string, n: number, more: Partial<Run> = {}): Run => ({ id, number: n, workflow: 'w', repo: 'r', branch: 'dev-release', commit: 'c' + id, title: `OpenHD 3.0-albatros-rc${n} (all)`,
    trigger: 'manual', actor: 'raphael', at: n * 1000, minutes: 40, status: 'ok', files: [], version: '', names: { base: '3.0.0', kind: 'rc', n, label: `3.0-albatros-rc${n}` }, ...more });
  const stage = (state: Stage['state'], kind: Stage['kind'], n: number): Stage => ({ id: kind + n + state, target: 't', kind, n, version: `3.0.0-${kind}${n}`, state, from: '', run: '', commit: '', at: 1, by: '', notes: '', confirmations: [] });
  const store = (runs: Run[], stages: Stage[]) => {
    TestBed.configureTestingModule({ providers: [provideHttpClient()] });
    const f = TestBed.inject(FlowStore); f.targets.set([t]); f.runs.set(runs); f.stages.set(stages); return f;
  };
  it('offers a candidate built on GitHub to testers under its own number', () => {
    const f = store([github('a', 3), github('b', 4), github('c', 4, { title: 'OpenHD 3.0-albatros-rc4 (x21-update)', at: 9000 })], [stage('empty', 'beta', 1)]);
    expect(f.outside(t).map(o => o.label)).toEqual(['3.0-albatros-rc3', '3.0-albatros-rc4']);
    // The run with all images, not the newest one with a single update
    expect(f.nextStep(t)?.query).toEqual({ cut: 'rc', from: 'b' });
    expect(f.nextVersion(t, 'rc', f.run('b'))).toBe('3.0.0-rc4');
    expect(f.nextVersion(t, 'rc')).toBe('3.0.0-rc5');
  });
  it('counts on from what Igor knows, also when the runs loaded do not reach back that far', () => {
    const f = store([github('x', 0, { names: undefined, title: 'OpenHD 3.0.0 (all)' })], []);
    expect(f.nextVersion({ ...t, named: { beta: 0, rc: 4 } }, 'rc', f.run('x'))).toBe('3.0.0-rc5');
  });
  it('goes on to the final version once testers have the newest candidate', () => {
    const f = store([github('b', 4)], [stage('testing', 'rc', 4)]);
    expect(f.outside(t)).toEqual([]);
    expect(f.nextStep(t)?.query).toEqual({ cut: 'final' });
  });
  it('asks a person to release a final version that is built, and says what is missing', () => {
    const f = store([github('b', 4)], [stage('testing', 'rc', 4), stage('ready', 'final', 0)]);
    expect(f.nextStep(t)?.query).toEqual({ stage: 'final0ready' });
    expect(f.nextStep(t)?.warn).toBeFalsy();
    f.stages.update(ss => ss.map(s => s.state === 'ready' ? { ...s, missing: ['x20'] } : s));
    expect(f.nextStep(t)?.warn).toBe(true);
    expect(f.nextStep(t)?.text).toContain('Runcam WiFiLink (X20)');
  });
  it('lets a whole candidate go to testers by itself', () => {
    expect(store([], [stage('ready', 'rc', 4)]).nextStep(t)?.wait).toBe(true);
  });
  it('waits for a build, and names a failed one first', () => {
    expect(store([github('b', 4)], [stage('building', 'rc', 4)]).nextStep(t)?.wait).toBe(true);
    TestBed.resetTestingModule();
    expect(store([github('b', 4)], [stage('failed', 'rc', 4)]).nextStep(t)?.warn).toBe(true);
  });
});
