import { Detail, Snapshot, Station, hardwareKey } from './tester-data';
import type { State } from './tester-store';

/** What a tester or the team said, as stored by Igor. The same owner, kind and ref is the same entry. */
export type Kind = 'WORKS' | 'ME_TOO' | 'CHECK' | 'REPORT' | 'POST' | 'MEASUREMENT' | 'TASK_ANSWER' | TeamKind;
export type TeamKind = 'STATE' | 'MERGED' | 'WARNING' | 'TASK' | 'CLOSED_TASK' | 'TEAM_PROBLEM' | 'TEAM_POST';
export interface Entry { kind: Kind; ref: string; body: any; who: string; name: string; mine: boolean; }
export const TEAM_KINDS: Kind[] = ['STATE', 'MERGED', 'WARNING', 'TASK', 'CLOSED_TASK', 'TEAM_PROBLEM', 'TEAM_POST'];

/** Identifies hardware and versions, so feedback starts over when something is swapped. */
/** Who used what; a station's build is part of it, so a confirmation of one build never counts for its replacement */
const run = (s: Station): string => s.build ? `${s.version}#${s.build}` : s.version;
export const keyOf = (u: Snapshot): string => `${u.air.id}/${u.ground.id}:${hardwareKey(u)}:${u.air.camera}:${run(u.air)}/${run(u.ground)}`;
/** Ids start with a letter and the time. The rest keeps those of two people apart. */
export const newId = (letter: string): string => `${letter}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
export const timeOf = (id: string): number => parseInt(id.slice(1), 10) || 0;
export const entryKey = (kind: Kind, ref: string): string => `${kind} ${ref}`;
export const splitKey = (key: string): [Kind, string] => { const i = key.indexOf(' '); return [key.slice(0, i) as Kind, key.slice(i + 1)]; };

/** All entries in a state, as JSON. known: what was sent before, for setups that have changed since. */
export function entriesOf(s: State, known: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  const add = (kind: Kind, ref: string, body: object) => out.set(entryKey(kind, ref), JSON.stringify(body));
  const setups = s.setups.flatMap(x => {
    const air = s.stations.find(y => y.id === x.air), ground = s.stations.find(y => y.id === x.ground);
    return air && ground ? [{ air, ground, note: x.note }] : [];
  });
  // One tap: sent once, with what was in use at that moment.
  const tap = (kind: Kind, ref: string, key: string, body: object) => {
    const before = known.get(entryKey(kind, ref)), used = before ? JSON.parse(before).used : setups.find(u => keyOf(u) === key);
    if (used) add(kind, ref, { ...body, used });
  };
  const split = (ref: string) => { const i = ref.indexOf('@'); return { problem: ref.slice(0, i), key: ref.slice(i + 1) }; };
  for (const k of s.works) tap('WORKS', k, k, {});
  for (const x of s.meToo) tap('ME_TOO', x, split(x).key, { problem: split(x).problem });
  for (const [x, value] of Object.entries(s.checks)) tap('CHECK', x, split(x).key, { problem: split(x).problem, value });
  for (const r of s.reports) add('REPORT', r.id, { used: r.used, also: r.also ?? [], area: r.area, areas: r.areas ?? [], text: r.text, harm: r.harm ?? '', flight: !!r.flight, details: (r.details ?? []).map((d: Detail) => ({ ...d, label: d.label ?? '' })), files: r.files ?? [] });
  for (const p of s.posts) add(p.team ? 'TEAM_POST' : 'POST', p.id, p.team ? { problem: p.problem, text: p.text } : { problem: p.problem, kind: p.kind, text: p.text, used: p.used, files: p.files ?? [] });
  for (const m of s.measurements) add('MEASUREMENT', `${m.benchmark}-${m.at}`, m);
  for (const { key, ...a } of s.taskAnswers) add('TASK_ANSWER', `${a.task}@${key}`, a);
  for (const [id, x] of Object.entries(s.states)) add('STATE', id, x);
  for (const [id, into] of Object.entries(s.merged)) add('MERGED', id, { into });
  for (const [v, text] of Object.entries(s.warnings)) add('WARNING', v, { text });
  for (const x of s.tasks) add('TASK', x.id, x);
  for (const x of s.closedTasks) add('CLOSED_TASK', x, {});
  for (const x of s.teamProblems) add('TEAM_PROBLEM', x.id, x);
  return out;
}

/** What the team said, which is the same for everyone. */
export function teamState(all: Entry[], s: State): Partial<State> {
  const of = (k: Kind) => all.filter(e => e.kind === k);
  const record = <T>(k: Kind, f: (e: Entry) => T) => Object.fromEntries(of(k).map(e => [e.ref, f(e)]));
  return {
    states: record('STATE', e => e.body), merged: record('MERGED', e => e.body.into as string), warnings: record('WARNING', e => e.body.text as string),
    tasks: of('TASK').map(e => e.body).reverse(), closedTasks: of('CLOSED_TASK').map(e => e.ref), teamProblems: of('TEAM_PROBLEM').map(e => e.body).reverse(),
    posts: [...s.posts.filter(p => !p.team), ...of('TEAM_POST').map(e => ({ id: e.ref, problem: e.body.problem, kind: 'note' as const, text: e.body.text, file: '', team: true }))],
  };
}

/** The state without own entries that the team has deleted. */
export function without(s: State, keys: string[]): Partial<State> {
  const gone = new Set(keys), keep = (kind: Kind, ref: string) => !gone.has(entryKey(kind, ref));
  return {
    works: s.works.filter(x => keep('WORKS', x)), meToo: s.meToo.filter(x => keep('ME_TOO', x)),
    checks: Object.fromEntries(Object.entries(s.checks).filter(([x]) => keep('CHECK', x))),
    reports: s.reports.filter(x => keep('REPORT', x.id)), posts: s.posts.filter(x => x.team || keep('POST', x.id)),
    measurements: s.measurements.filter(x => keep('MEASUREMENT', `${x.benchmark}-${x.at}`)),
    taskAnswers: s.taskAnswers.filter(x => keep('TASK_ANSWER', `${x.task}@${x.key}`)),
  };
}
