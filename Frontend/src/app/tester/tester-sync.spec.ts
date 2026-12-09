import { Snapshot, Station } from './tester-data';
import type { State } from './tester-store';
import { Entry, entriesOf, keyOf, newId, teamState, timeOf, without } from './tester-sync';

const station = (side: 'air' | 'ground', version = '12'): Station => ({ id: side[0] + '1', side, device: side === 'air' ? 'X20' : 'Rock 5', modules: ['?'], camera: side === 'air' ? '?' : '', version, picture: 'p' });
const state = (patch: Partial<State> = {}): State => ({ lang: 'en', name: 'Alex', stations: [station('air'), station('ground')], setups: [{ id: 's1', name: '', air: 'a1', ground: 'g1' }], active: 's1',
  works: [], meToo: [], checks: {}, reports: [], posts: [], measurements: [], radio: { width: '10', mcs: '1' }, hintClosed: false, states: {}, merged: {}, warnings: {}, tasks: [], closedTasks: [], taskAnswers: [], draft: null, teamProblems: [], ...patch });
const used: Snapshot = { air: station('air'), ground: station('ground') };
const key = keyOf(used);

describe('tester sync', () => {
  it('keeps what was in use when a setup changes later', () => {
    const before = entriesOf(state({ works: [key] }), new Map());
    expect(JSON.parse(before.get('WORKS ' + key)!).used.air.version).toBe('12');
    const changed = state({ works: [key], stations: [station('air', '13'), station('ground', '13')] });
    expect(entriesOf(changed, before)).toEqual(before);
    expect(entriesOf(changed, new Map()).size).toBe(0);
  });
  it('names the problem of a tap', () => {
    const e = entriesOf(state({ meToo: ['r1@' + key], checks: { ['r2@' + key]: 'no' } }), new Map());
    expect(JSON.parse(e.get(`ME_TOO r1@${key}`)!).problem).toBe('r1');
    expect(JSON.parse(e.get(`CHECK r2@${key}`)!)).toMatchObject({ problem: 'r2', value: 'no' });
  });
  it('takes over what the team said and sends back the same', () => {
    const post = { id: 't1765270000000-a', problem: 'r1', kind: 'note' as const, text: 'Mine', file: '', used };
    const a = state({ states: { r1: { status: 'fixed' } }, merged: { r2: 'r1' }, warnings: { '12': 'No' }, closedTasks: ['k1'], posts: [post, { id: 't1765270000001-b', problem: 'r1', kind: 'note', text: 'Team', file: '', team: true }] });
    const sent = entriesOf(a, new Map());
    const entries = [...sent].map(([k, v]): Entry => ({ kind: k.split(' ')[0] as Entry['kind'], ref: k.slice(k.indexOf(' ') + 1), body: JSON.parse(v), who: 'team', name: '', mine: false }));
    const b = state({ posts: [post], states: { old: { status: 'open' } } });
    expect(entriesOf({ ...b, ...teamState(entries, b) }, new Map())).toEqual(sent);
  });
  it('removes what the team deleted, and nothing else', () => {
    const s = state({ works: [key], meToo: ['r1@' + key] });
    expect(without(s, ['WORKS ' + key])).toMatchObject({ works: [], meToo: ['r1@' + key] });
  });
  it('makes ids that carry the time and fit the rules of the server', () => {
    const id = newId('r');
    expect(id).toMatch(/^r\d{10,16}[a-z0-9-]{0,20}$/);
    expect(Math.abs(timeOf(id) - Date.now())).toBeLessThan(5000);
  });
});
