import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Area, BUILT_IN, CONFIRMATIONS, Group, STATUSES, Status, Benchmark, EXAMPLE_CAMERA, NONE, PICTURES, UNKNOWN, EXAMPLE_HARDWARE, EXAMPLE_RADIO, Lang, PROBLEMS, PARTS, POSTS, PostKind, Problem, Radio, Setup, Snapshot, Station, Text, VERSIONS, hardwareKey, modulesText } from './tester-data';

interface Report { id: string; used: Snapshot; area: Area; text: string; file: string; }
interface Post { id: string; problem: string; kind: PostKind; text: string; file: string; used: Snapshot; }
interface Measurement { used: Snapshot; radio: Radio; benchmark: string; value: number; }
interface State {
  lang: Lang; name: string; stations: Station[]; setups: Setup[]; active: string;
  works: string[]; meToo: string[]; checks: Record<string, 'yes' | 'no'>;
  reports: Report[]; posts: Post[]; measurements: Measurement[]; radio: Radio; hintClosed: boolean;
  team: boolean; states: Record<string, { status: Status; ask: string }>;
}
const KEY = 'igor-tester-mockup-3', OLD_KEY = 'igor-tester-mockup-2';
export const NEWEST = VERSIONS[0].id;
const copy = (s: Station): Station => ({ ...s, modules: [...s.modules], parts: s.parts?.map(p => ({ ...p })) });

function fresh(): State {
  const de = typeof navigator !== 'undefined' && navigator.language?.startsWith('de');
  return { lang: de ? 'de' : 'en', name: '', stations: [], setups: [], active: '', works: [], meToo: [], checks: {},
           reports: [], posts: [], measurements: [], radio: { ...EXAMPLE_RADIO }, hintClosed: false, team: false, states: {} };
}
function load(): State {
  try {
    const state: State = { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(OLD_KEY) ?? '{}') };
    // Setups from the first preview had no pictures and could leave things out.
    state.stations = state.stations.map(x => ({ ...x, picture: x.picture || PICTURES[x.side][0],
      modules: x.modules.length ? x.modules : [UNKNOWN], camera: x.camera || (x.side === 'air' ? UNKNOWN : '') }));
    return state;
  } catch { return fresh(); }
}

/** Mockup state: lives in this browser only, nothing is sent anywhere. */
@Injectable({ providedIn: 'root' })
export class TesterStore {
  readonly s = signal<State>(load());
  readonly setup = computed(() => this.s().setups.find(x => x.id === this.s().active) ?? this.s().setups[0]);
  readonly used = computed<Snapshot | null>(() => this.setup() ? this.parts(this.setup()) : null);
  /** Identifies hardware and versions, so feedback starts over when something is swapped. */
  readonly key = computed(() => {
    const u = this.used();
    return u ? `${u.air.id}/${u.ground.id}:${hardwareKey(u)}:${u.air.camera}:${u.air.version}/${u.ground.version}` : '';
  });
  readonly works = computed(() => this.s().works.includes(this.key()));
  /** Example problems and own reports, with what the team last set. */
  private readonly all = computed<Problem[]>(() => [
    ...this.s().reports.map(r => ({ id: r.id, devices: [r.used.air.device, r.used.ground.device], area: r.area, status: 'open' as Status, text: { en: r.text || r.file, de: r.text || r.file }, mine: true })),
    ...PROBLEMS,
  ].map(p => {
    const set = this.s().states[p.id];
    return set ? { ...p, status: set.status, ask: set.ask ? { en: set.ask, de: set.ask } : undefined } : p;
  }));
  readonly problems = computed(() => {
    const u = this.used();
    return u ? this.all().filter(p => p.mine ? this.mine(p.id, u) : p.devices.includes(u.air.device) || p.devices.includes(u.ground.device)) : [];
  });
  private mine(id: string, u: Snapshot): boolean {
    const r = this.s().reports.find(x => x.id === id);
    return r?.used.air.id === u.air.id && r.used.ground.id === u.ground.id;
  }
  inGroup(g: Group): Problem[] { return this.problems().filter(p => STATUSES[p.status].group === g); }
  /** The sentence under a problem: the team's question, else what the state means. */
  say(p: Problem): string { return p.ask ? this.t(p.ask) : this.t(STATUSES[p.status].say); }
  confirmed(p: Problem): number { return POSTS.filter(x => x.problem === p.id && x.kind === 'fixed').length + (this.check(p) === 'yes' ? 1 : 0); }
  isDone(p: Problem): boolean { return p.status === 'confirmed' || STATUSES[p.status].group === 'test' && this.confirmed(p) >= CONFIRMATIONS; }
  setState(id: string, status: Status, ask: string): void { this.set({ states: { ...this.s().states, [id]: { status, ask } } }); }
  readonly contributed = computed(() => {
    const s = this.s();
    return s.works.length + s.meToo.length + s.reports.length + s.posts.length + s.measurements.length + Object.keys(s.checks).length > 0;
  });

  constructor() {
    effect(() => {
      const value = JSON.stringify(this.s());
      try { localStorage.setItem(KEY, value); } catch { /* private mode: keep it in memory */ }
    });
  }

  parts(setup: Setup): Snapshot {
    const find = (id: string) => this.s().stations.find(x => x.id === id)!;
    return { air: find(setup.air), ground: find(setup.ground), note: setup.note };
  }
  setupName(setup: Setup): string {
    const p = this.parts(setup);
    return setup.name || `${p.air.device} → ${p.ground.device}`;
  }
  /** Plain words for the special values. */
  word(value: string): string {
    return value === UNKNOWN ? this.l('Not sure', 'Weiß nicht') : value === NONE ? this.l('None', 'Keins') : value === BUILT_IN ? this.l('Built in', 'Eingebaut') : value;
  }
  modules(x: Station): string { return x.modules.length === 1 ? this.word(x.modules[0]) : modulesText(x.modules.map(m => this.word(m))); }
  station(x: Station): string { return `${x.device} · ${this.modules(x)}`; }
  versionName(id: string): string { return id === UNKNOWN ? this.word(id) : this.t((VERSIONS.find(v => v.id === id) ?? VERSIONS[0]).label); }
  /** "Test version 12" or, if the two sides differ, both. */
  versionsText(u: Snapshot): string {
    return u.air.version === u.ground.version ? this.versionName(u.air.version)
      : `${this.l('Air', 'Luft')}: ${this.versionName(u.air.version)}, ${this.l('ground', 'Boden')}: ${this.versionName(u.ground.version)}`;
  }
  sharedWith(stationId: string, setupId: string): Setup[] {
    return this.s().setups.filter(x => x.id !== setupId && (x.air === stationId || x.ground === stationId));
  }
  saveSetup(id: string, name: string, note: string, air: Station, ground: Station): void {
    const s = this.s();
    const stamp = Date.now();
    const a = { ...copy(air), id: air.id || `a${stamp}` }, g = { ...copy(ground), id: ground.id || `g${stamp}` };
    const setup: Setup = { id: id || `s${stamp}`, name, note, air: a.id, ground: g.id };
    this.set({
      stations: [...s.stations.filter(x => x.id !== a.id && x.id !== g.id), a, g],
      setups: id ? s.setups.map(x => x.id === id ? setup : x) : [...s.setups, setup],
      active: setup.id,
    });
  }
  removeSetup(id: string): void {
    const setups = this.s().setups.filter(x => x.id !== id);
    if (!setups.length) return;
    this.set({ setups, stations: this.s().stations.filter(x => setups.some(y => y.air === x.id || y.ground === x.id)),
               active: this.s().active === id ? setups[0].id : this.s().active });
  }
  /** Both units of the current setup now run the newest version. */
  installed(): void {
    const x = this.setup();
    this.set({ stations: this.s().stations.map(p => p.id === x.air || p.id === x.ground ? { ...p, version: NEWEST } : p) });
  }
  /** A fix can only be judged on a unit that runs the version containing it. */
  hasFix(p: Problem): boolean {
    const u = this.used();
    return STATUSES[p.status].group === 'test' && !!u && [u.air, u.ground].some(x => p.devices.includes(x.device) && x.version === NEWEST);
  }
  private snapshot(): Snapshot { const u = this.used()!; return { air: copy(u.air), ground: copy(u.ground), note: u.note }; }

  t(text: Text): string { return text[this.s().lang]; }
  l(en: string, de: string): string { return this.s().lang === 'de' ? de : en; }
  set(patch: Partial<State>): void { this.s.update(s => ({ ...s, ...patch })); }
  reset(): void { this.s.set({ ...fresh(), lang: this.s().lang }); }

  private toggle(list: string[], id: string): string[] { return list.includes(id) ? list.filter(i => i !== id) : [...list, id]; }
  toggleWorks(): void { this.set({ works: this.toggle(this.s().works, this.key()) }); }
  isMeToo(p: Problem): boolean { return this.s().meToo.includes(`${p.id}@${this.key()}`); }
  toggleMeToo(p: Problem): void { this.set({ meToo: this.toggle(this.s().meToo, `${p.id}@${this.key()}`) }); }
  addMeToo(p: Problem): void { if (!this.isMeToo(p)) this.toggleMeToo(p); }
  check(p: Problem): 'yes' | 'no' | undefined { return this.s().checks[`${p.id}@${this.key()}`]; }
  answer(p: Problem, value?: 'yes' | 'no'): void {
    const checks = { ...this.s().checks };
    const id = `${p.id}@${this.key()}`;
    if (value) checks[id] = value; else delete checks[id];
    this.set({ checks });
  }
  report(area: Area, text: string, file: string): void {
    this.set({ reports: [...this.s().reports, { id: `r${Date.now()}`, used: this.snapshot(), area, text, file }] });
  }
  measure(benchmark: string, value: number): void {
    this.set({ measurements: [...this.s().measurements, { used: this.snapshot(), radio: { ...this.s().radio }, benchmark, value }] });
  }
  /** Optional parts and notes, one line each. */
  extras(u: Snapshot): string[] {
    return [...[u.air, u.ground].flatMap(x => (x.parts ?? []).map(p => `${x.side === 'air' ? this.l('Air', 'Luft') : this.l('Ground', 'Boden')}, ${this.partName(p.kind)}: ${p.text}`)), ...(u.note ? [u.note] : [])];
  }
  partName(kind: string): string { return this.t((PARTS[kind] ?? PARTS['other']).label); }
  usedText(u: Snapshot): string { return `${this.station(u.air)} · ${this.word(u.air.camera)} → ${this.station(u.ground)} · ${this.versionsText(u)}`; }

  thread(id: string) {
    const problem = this.all().find(x => x.id === id);
    if (!problem) return null;
    const posts = [
      ...POSTS.filter(x => x.problem === id).map((x, i) => ({ id: `${id}-${i}`, name: x.name, kind: x.kind, text: this.t(x.text), file: '', used: x.used, extras: [] as string[], team: !!x.team, own: false })),
      ...this.s().posts.filter(x => x.problem === id).map(x => ({ ...x, name: this.s().name, used: this.usedText(x.used), extras: this.extras(x.used), team: false, own: true })),
    ];
    return { problem, title: this.t(problem.text), test: this.hasFix(problem), mine: this.s().reports.find(x => x.id === id), posts };
  }
  replies(id: string): string {
    const n = this.thread(id)?.posts.length ?? 0;
    return n ? `${n} ${n === 1 ? this.l('reply', 'Antwort') : this.l('replies', 'Antworten')}` : this.l('Reply', 'Antworten');
  }
  reply(id: string, kind: PostKind, text: string, file: string): void {
    this.set({ posts: [...this.s().posts, { id: `t${Date.now()}`, problem: id, kind, text, file, used: this.snapshot() }] });
    const p = this.all().find(x => x.id === id)!;
    if (kind === 'same' || kind === 'but') this.addMeToo(p);
    if (kind === 'not' && this.isMeToo(p)) this.toggleMeToo(p);
    if (kind === 'fixed') this.answer(p, 'yes');
    if (kind === 'almost' || kind === 'broken') this.answer(p, 'no');
  }
  removePost(id: string): void { this.set({ posts: this.s().posts.filter(x => x.id !== id) }); }
  /** What this tester last measured with exactly the current units. */
  last(benchmark: string): number | undefined {
    const u = this.used()!;
    return this.s().measurements.filter(m => m.benchmark === benchmark && m.used.air.id === u.air.id && m.used.ground.id === u.ground.id).at(-1)?.value;
  }
  /** Example values plus this tester's own, for the same hardware and radio settings, both sides on that version. */
  values(b: Benchmark, version: string): number[] {
    const u = this.used()!, hardware = hardwareKey(u), r = this.s().radio;
    const same = (x: Radio) => x.width === r.width && x.mcs === r.mcs;
    const camera = (c: string) => !b.needsCamera || c === u.air.camera;
    return [...(hardware === EXAMPLE_HARDWARE && same(EXAMPLE_RADIO) && camera(EXAMPLE_CAMERA) ? b.samples[version] ?? [] : []),
      ...this.s().measurements.filter(m => m.benchmark === b.id && same(m.radio) && hardwareKey(m.used) === hardware && camera(m.used.air.camera)
        && m.used.air.version === version && m.used.ground.version === version).map(m => m.value)];
  }
}

export const joinedGuard: CanActivateFn = () => {
  const s = inject(TesterStore).s();
  const router = inject(Router);
  return !s.name ? router.createUrlTree(['/test/join']) : !s.setups.length ? router.createUrlTree(['/test/setups/new']) : true;
};
export const namedGuard: CanActivateFn = () =>
  inject(TesterStore).s().name ? true : inject(Router).createUrlTree(['/test/join']);
export const newGuestGuard: CanActivateFn = () =>
  inject(TesterStore).s().name ? inject(Router).createUrlTree(['/test']) : true;
