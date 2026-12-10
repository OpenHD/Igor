import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Line, LineFix, LINES, lines, linesChanged, Attachment, Detail, DETAILS, Draft, Harm, Task, TASKS, TASK_ANSWERS, EXAMPLE_USE, WORKS_NEEDED, DEVICES, TeamState, age, atLeast, BENCHMARKS, Area, BUILT_IN, CONFIRMATIONS, Group, STATUSES, Status, Benchmark, EXAMPLE_CAMERA, NONE, PICTURES, UNKNOWN, EXAMPLE_HARDWARE, EXAMPLE_RADIO, Lang, PROBLEMS, PARTS, POSTS, PostKind, Problem, Radio, Setup, Snapshot, Station, Text, VERSIONS, hardwareKey, modulesText } from './tester-data';
import { LIVE, TesterLive } from './tester-live';
import { ModuleStore } from './modules';
import { AdminStore } from './admin/admin-store';
import { Entry, Kind, keyOf, newId, timeOf } from './tester-sync';

interface Report { id: string; used: Snapshot; /** The same with other setups. */ also?: Snapshot[]; area: Area; areas?: Area[]; text: string; file: string; flight?: boolean; harm?: Harm | ''; details?: Detail[]; files?: Attachment[]; }
const allUsed = (r: Report): Snapshot[] => [r.used, ...(r.also ?? [])];
interface Post { id: string; problem: string; kind: PostKind; text: string; file: string; files?: Attachment[]; used?: Snapshot; team?: boolean; }
interface TaskAnswer { task: string; value: 'yes' | 'no'; text: string; used: Snapshot; key: string; }
/** One thing a tester can do now. */
export interface Mission { id: string; kind: 'update' | 'need' | 'check' | 'task'; icon: string; title: string; sub: string; done: boolean; locked: string; problem?: Problem; task?: Task; }
/** Who is affected and with what. */
export interface Evidence { yes: boolean; facets: string[]; }
export type Queue = 'todo' | 'waiting' | 'later' | 'done';
interface Measurement { used: Snapshot; radio: Radio; benchmark: string; value: number; at?: number; }
export interface State {
  lang: Lang; name: string; stations: Station[]; setups: Setup[]; active: string;
  works: string[]; meToo: string[]; checks: Record<string, 'yes' | 'no'>;
  reports: Report[]; posts: Post[]; measurements: Measurement[]; radio: Radio; hintClosed: boolean;
  states: Record<string, TeamState>; merged: Record<string, string>; warnings: Record<string, string>;
  tasks: Task[]; closedTasks: string[]; taskAnswers: TaskAnswer[]; draft: Draft | null; teamProblems: Problem[];
}
const KEY = LIVE ? 'igor-tester' : 'igor-tester-mockup-4', OLD_KEYS = LIVE ? [] : ['igor-tester-mockup-3', 'igor-tester-mockup-2'];
const copy = (s: Station): Station => ({ ...s, modules: [...s.modules], parts: s.parts?.map(p => ({ ...p })) });

function fresh(): State {
  return { lang: 'en', name: '', stations: [], setups: [], active: '', works: [], meToo: [], checks: {},
           reports: [], posts: [], measurements: [], radio: { ...EXAMPLE_RADIO }, hintClosed: false, states: {},
           merged: {}, warnings: {}, tasks: [], closedTasks: [], taskAnswers: [], draft: null, teamProblems: [] };
}
function load(): State {
  try {
    const now = localStorage.getItem(KEY), old = OLD_KEYS.map(k => localStorage.getItem(k)).find(Boolean);
    const state: State = { ...fresh(), ...JSON.parse(now ?? old ?? '{}') };
    if (!now) state.lang = 'en'; // the preview is shown to everyone now; German is one tap away
    // Setups from the first preview had no pictures and could leave things out.
    state.stations = state.stations.map(x => ({ ...x, picture: x.picture || PICTURES[x.side][0],
      modules: x.modules.length ? x.modules : [UNKNOWN], camera: x.camera || (x.side === 'air' ? UNKNOWN : '') }));
    // Before files could be opened, there was only a name.
    const real = (list?: (Attachment | string)[]) => list?.map((f): Attachment => typeof f === 'string' ? { id: '', name: f, type: 'OTHER', size: 0 } : f);
    state.reports = state.reports.map(r => ({ ...r, files: real(r.files) }));
    if (state.draft) state.draft = { ...state.draft, files: real(state.draft.files) ?? [] };
    return state;
  } catch { return fresh(); }
}

/** What this tester has and said, kept in this browser. With a real Igor, TesterLive sends the second part. */
@Injectable({ providedIn: 'root' })
export class TesterStore {
  readonly s = signal<State>(load());
  readonly live = inject(TesterLive);
  private of(kind: Kind): Entry[] { return this.live.others().filter(e => e.kind === kind); }
  readonly setup = computed(() => this.s().setups.find(x => x.id === this.s().active) ?? this.s().setups[0]);
  readonly used = computed<Snapshot | null>(() => this.setup() ? this.parts(this.setup()) : null);
  /** Identifies hardware and versions, so feedback starts over when something is swapped. */
  readonly key = computed(() => {
    const u = this.used();
    return u ? this.keyOf(u) : '';
  });
  private keyOf(u: Snapshot): string { return keyOf(u); }
  readonly works = computed(() => this.s().works.includes(this.key()));
  /** Example problems and own reports, with what the team last set. */
  readonly all = computed<Problem[]>(() => [
    ...this.s().reports.map(r => this.fromReport(r, true)),
    ...this.of('REPORT').map(e => this.fromReport({ ...e.body, id: e.ref }, false)),
    ...this.s().teamProblems,
    ...PROBLEMS,
  ].filter(p => !this.s().merged[p.id]).map((p: Problem) => {
    const { ask, asked: _, title, ...rest } = this.s().states[p.id] ?? {};
    return { ...p, ...rest, text: title ? { en: title, de: title } : p.text, ask: ask === undefined ? p.ask : ask ? { en: ask, de: ask } : undefined };
  }));
  private fromReport(r: Report, mine: boolean): Problem {
    const text = r.text || r.files?.map(f => f.name).join(', ') || r.file, none = { en: 'Report without words', de: 'Meldung ohne Worte' };
    return { id: r.id, devices: [...new Set(allUsed(r).flatMap(u => [u.air.device, u.ground.device]))], area: r.area, areas: r.areas, harm: r.harm, details: r.details, status: 'open', text: text ? { en: text, de: text } : none, mine, flight: r.flight, block: r.flight };
  }
  readonly problems = computed(() => {
    const u = this.used();
    return u ? this.all().filter(p => this.s().reports.some(r => this.resolve(r.id) === p.id && this.mine(r.id, u)) || !p.mine && ( p.devices.includes(u.air.device) || p.devices.includes(u.ground.device))) : [];
  });
  private mine(id: string, u: Snapshot): boolean {
    const r = this.s().reports.find(x => x.id === id);
    return !!r && allUsed(r).some(x => x.air.id === u.air.id && x.ground.id === u.ground.id);
  }
  reported(p: Problem): boolean { return this.s().reports.some(r => this.resolve(r.id) === p.id); }
  /** Reported by this tester, or they said something about it. With any setup. */
  readonly myProblems = computed(() => {
    const s = this.s(), ids = [...s.reports.map(x => x.id), ...s.posts.filter(x => !x.team).map(x => x.problem), ...[...s.meToo, ...Object.keys(s.checks)].map(x => x.split('@')[0])].map(x => this.resolve(x));
    return this.all().filter(p => ids.includes(p.id));
  });
  /** 1 reported, 2 the team is on it, 3 to be tested, 4 fixed. */
  step(p: Problem): number {
    const g = STATUSES[p.status].group;
    return this.isDone(p) ? 4 : g === 'test' ? 3 : g === 'need' || p.owner || p.status === 'failed' ? 2 : 1;
  }
  inGroup(g: Group): Problem[] { return this.problems().filter(p => STATUSES[p.status].group === g); }
  /** The sentence under a problem: the team's question, else what the state means. */
  say(p: Problem): string { return p.ask ? this.t(p.ask) : this.t(STATUSES[p.status].say).replace('{v}', this.inline(this.fixIn(p))); }
  fixIn(p: Problem): string { return p.fixIn ?? VERSIONS[0].id; }
  /** The release line of a version, if Igor knows it */
  lineOf(version: string): string | undefined {
    linesChanged();
    const known = VERSIONS.find(v => v.id === version)?.line;
    if (known) return known;
    // Older fixes are no longer in the version list: by the line's prefix, the longest first, as Igor does
    const takes = (p: string) => version.startsWith(p) && (version.length === p.length || !/\d$/.test(p) || !/^\d/.test(version.slice(p.length)));
    return LINES.filter(l => l.prefix && takes(l.prefix)).sort((a, b) => b.prefix!.length - a.prefix!.length)[0]?.id;
  }
  /** Lines other than the one the fix is in, with what the team said about each */
  otherLines(p: Problem): { line: Line; fix?: LineFix }[] {
    const own = this.lineOf(this.fixIn(p));
    return lines().filter(l => l.id !== own && l.status !== 'ended').map(line => ({ line, fix: p.lines?.[line.id] }));
  }
  /** Fixed in its own line, but still to be brought to another one that is kept up */
  needsBackport(p: Problem): boolean { return this.otherLines(p).some(x => x.fix?.state === 'needed'); }
  lineFix(id: string, line: string, fix: LineFix | null): void {
    const p = this.all().find(x => x.id === id), next = { ...(p?.lines ?? {}) };
    if (fix) next[line] = fix; else delete next[line];
    this.team(id, { lines: next });
  }
  confirmed(p: Problem): number { return POSTS.filter(x => x.problem === p.id && x.kind === 'fixed').length + (this.check(p) === 'yes' ? 1 : 0)
    + new Set(this.of('CHECK').filter(e => this.resolve(e.body.problem) === p.id && e.body.value === 'yes').map(e => e.who)).size; }
  isDone(p: Problem): boolean { return p.status === 'confirmed' || STATUSES[p.status].group === 'test' && this.confirmed(p) >= CONFIRMATIONS; }
  team(id: string, patch: TeamState): void {
    const asked = patch.status || patch.ask ? { asked: Date.now() } : {};
    this.set({ states: { ...this.s().states, [id]: { ...this.s().states[id], ...patch, ...asked } } });
  }
  queue(p: Problem): Queue {
    const g = STATUSES[p.status].group;
    return this.isDone(p) ? 'done' : g === 'later' ? 'later' : g === 'need' || g === 'test' ? 'waiting' : 'todo';
  }
  /** Two reports of the same thing become one; everything people said moves along. */
  resolve(id: string): string { return this.s().merged[id] ?? id; }
  merge(from: string, into: string): void {
    const merged = { ...this.s().merged, [from]: into };
    for (const k of Object.keys(merged)) if (merged[k] === from) merged[k] = into;
    this.set({ merged });
  }
  unmerge(id: string): void { const merged = { ...this.s().merged }; delete merged[id]; this.set({ merged }); }
  mergedInto(id: string): { id: string; text: string }[] {
    return Object.keys(this.s().merged).filter(k => this.s().merged[k] === id).map(k => {
      const r = this.s().reports.find(x => x.id === k) ?? this.of('REPORT').find(x => x.ref === k)?.body as Report | undefined, p = [...this.s().teamProblems, ...PROBLEMS].find(x => x.id === k);
      return { id: k, text: r ? r.text || r.file : p ? this.t(p.text) : k };
    });
  }

  /** The newest version nobody warns about. */
  readonly best = computed(() => VERSIONS.find(v => !this.s().warnings[v.id]) ?? VERSIONS[0]);
  isOld(version: string): boolean { return age(version) > age(this.best().id); }
  readonly outdated = computed(() => { const u = this.used(); return !!u && [u.air, u.ground].some(x => x.version === UNKNOWN || this.isOld(x.version)); });
  /** The team warns about a version this tester has installed. */
  readonly alarm = computed(() => {
    const u = this.used(), v = u && [u.air.version, u.ground.version].find(x => this.s().warnings[x]);
    return v ? { version: v, text: this.s().warnings[v] } : null;
  });
  warn(version: string, text: string): void {
    const warnings = { ...this.s().warnings };
    if (text) warnings[version] = text; else delete warnings[version];
    this.set({ warnings });
  }

  readonly tasks = computed<Task[]>(() => [...this.s().tasks, ...TASKS].filter(x => !this.s().closedTasks.includes(x.id)));
  taskAnswer(id: string): TaskAnswer | undefined { return this.s().taskAnswers.find(x => x.task === id && x.key === this.key()); }
  answerTask(task: string, value?: 'yes' | 'no', text = ''): void {
    const rest = this.s().taskAnswers.filter(x => !(x.task === task && x.key === this.key()));
    this.set({ taskAnswers: value ? [...rest, { task, value, text, used: this.snapshot(), key: this.key() }] : rest });
  }
  taskResults(id: string) {
    return [...TASK_ANSWERS.filter(x => x.task === id).map(x => ({ value: x.value, text: this.t(x.text), used: x.used })),
      ...[...this.s().taskAnswers, ...this.of('TASK_ANSWER').map(e => e.body as TaskAnswer)].filter(x => x.task === id).map(x => ({ value: x.value, text: x.text, used: this.usedText(x.used) }))];
  }
  private measuredSince(task: Task): boolean {
    const made = timeOf(task.id), u = this.used()!;
    return this.s().measurements.some(m => m.benchmark === task.kind && this.keyOf(m.used) === this.keyOf(u) && (m.at ?? 0) >= (made > 1000 ? made : 0));
  }
  readonly missions = computed<Mission[]>(() => {
    const u = this.used();
    if (!u) return [];
    const install = (v: string) => this.l(`Install ${this.inline(v)} first`, `Erst installieren: ${this.versionName(v)}`);
    const list: Mission[] = [];
    if (this.outdated()) list.push({ id: 'update', kind: 'update', icon: 'bi-box-arrow-in-down', done: false, locked: '',
      title: this.l(`Install ${this.inline(this.best().id)}`, `${this.best().label.de} installieren`), sub: this.l('New version', 'Neue Version') });
    for (const p of this.inGroup('need')) {
      const since = this.s().states[p.id]?.asked ?? 0;
      list.push({ id: p.id, kind: 'need', icon: 'bi-chat-dots', title: this.say(p), sub: this.t(p.text), problem: p, locked: '',
        done: this.s().posts.some(x => !x.team && this.resolve(x.problem) === p.id && timeOf(x.id) > since) });
    }
    for (const p of this.inGroup('test')) list.push({ id: p.id, kind: 'check', icon: 'bi-arrow-repeat', title: this.t(p.text), sub: this.say(p), problem: p,
      done: !!this.check(p), locked: this.hasFix(p) ? '' : install(this.fixIn(p)) });
    for (const x of this.tasks()) {
      const mine = [u.air, u.ground].filter(y => x.devices.includes(y.device));
      if (!mine.length) continue;
      list.push({ id: x.id, kind: 'task', icon: BENCHMARKS.find(b => b.id === x.kind)?.icon ?? 'bi-crosshair', title: this.t(x.text), sub: this.l('Request from the team', 'Auftrag vom Team'), task: x,
        done: x.kind === 'try' ? !!this.taskAnswer(x.id) : this.measuredSince(x), locked: mine.some(y => atLeast(y.version, x.version)) ? '' : install(x.version) });
    }
    return list;
  });
  readonly openMissions = computed(() => this.missions().filter(m => !m.done && !m.locked).length);

  /** Everyone who said something about a problem, with their hardware. Same order as FACETS. */
  evidence(id: string): Evidence[] {
    const yes: PostKind[] = ['same', 'but', 'broken', 'almost'], no: PostKind[] = ['not', 'fixed'];
    const facets = (u: Snapshot) => [u.air.device, this.modules(u.air), this.word(u.air.camera), u.ground.device, this.modules(u.ground), u.air.version, u.ground.version];
    const parse = (t: string) => { const [a, g] = t.split(' → ').map(y => y.split(' · ')); return [...a, g[0], g[1], g[2], g[2]]; };
    const here = (p: string) => this.resolve(p) === id;
    // One voice per setup; a written reply counts more than a tap.
    const own = new Map<string, Evidence>();
    for (const r of this.s().reports.filter(y => here(y.id))) for (const u of allUsed(r)) own.set(this.keyOf(u), { yes: true, facets: facets(u) });
    for (const x of this.s().setups.map(y => this.parts(y))) {
      const key = this.keyOf(x), said = (p: string) => p.endsWith('@' + key) && here(p.slice(0, -key.length - 1));
      if (this.s().meToo.some(said)) own.set(key, { yes: true, facets: facets(x) });
      for (const c of Object.keys(this.s().checks).filter(said)) own.set(key, { yes: this.s().checks[c] === 'no', facets: facets(x) });
    }
    for (const x of this.s().posts) if (here(x.problem) && x.used && !x.team && [...yes, ...no].includes(x.kind)) own.set(this.keyOf(x.used), { yes: yes.includes(x.kind), facets: facets(x.used) });
    const voice = (e: Entry, u: Snapshot, agrees: boolean) => own.set(`${e.who} ${keyOf(u)}`, { yes: agrees, facets: facets(u) });
    for (const e of this.of('REPORT').filter(y => here(y.ref))) for (const u of allUsed(e.body)) voice(e, u, true);
    for (const e of this.of('ME_TOO').filter(y => here(y.body.problem))) voice(e, e.body.used, true);
    for (const e of this.of('CHECK').filter(y => here(y.body.problem))) voice(e, e.body.used, e.body.value === 'no');
    for (const e of this.of('POST').filter(y => here(y.body.problem) && y.body.kind !== 'note')) voice(e, e.body.used, yes.includes(e.body.kind));
    return [...POSTS.filter(x => here(x.problem) && !x.team && x.kind !== 'note').map(x => ({ yes: yes.includes(x.kind), facets: parse(x.used) })), ...own.values()];
  }
  affected(id: string): number { return this.evidence(id).filter(x => x.yes).length; }

  /** How far each device is from a release. */
  /** [build]: the release's build stamp; then only confirmations of those builds count, older ones had another image */
  readiness(version: string, build = '') {
    const same = (y: Station) => y.version === version && (!build || y.build === build);
    return DEVICES.map(device => {
      const [said, downloads] = EXAMPLE_USE[version]?.[device] ?? [0, 0];
      const me = this.s().setups.map(x => this.parts(x)).some(u => this.s().works.includes(this.keyOf(u)) && [u.air, u.ground].some(y => y.device === device && same(y)));
      const runs = (u: Snapshot) => [u.air, u.ground].some(y => y.device === device && same(y));
      const works = said + (me ? 1 : 0) + new Set(this.of('WORKS').filter(e => runs(e.body.used)).map(e => e.who)).size;
      const open = this.all().filter(p => p.devices.includes(device) && this.queue(p) !== 'done');
      const blockers = open.filter(p => p.block);
      return { device, works, downloads, open: open.length, blockers, missing: Math.max(0, WORKS_NEEDED - works), ready: !blockers.length && works >= WORKS_NEEDED };
    });
  }
  readonly contributed = computed(() => {
    const s = this.s();
    return s.works.length + s.meToo.length + s.reports.length + s.posts.filter(x => !x.team).length + s.measurements.length + Object.keys(s.checks).length + s.taskAnswers.length > 0;
  });

  constructor() {
    effect(() => {
      this.save();
      if (LIVE) this.live.changed();
    });
    if (!LIVE) return;
    const router = inject(Router);
    this.live.connect({ get: () => this.s(), set: patch => this.set(patch), removed: () => { this.clear(); router.navigate(['/test/join']); } });
    // Another tab changed something. What the team said always comes from Igor, never from another tab.
    addEventListener('storage', e => { if (e.key === KEY && e.newValue) { this.live.otherTab(); const s = load(); this.s.set({ ...s, ...this.teamPart(s) }); } });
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
  /** In the middle of a sentence. */
  inline(id: string): string { const n = this.versionName(id); return this.s().lang === 'en' ? n.charAt(0).toLowerCase() + n.slice(1) : n; }
  versionName(id: string): string { const v = VERSIONS.find(x => x.id === id); return v ? this.t(v.label) : this.word(id); }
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
    this.set({ stations: this.s().stations.map(p => p.id === x.air || p.id === x.ground ? { ...p, version: this.best().id } : p) });
  }
  /** A fix can only be judged on a unit that runs the version containing it. */
  hasFix(p: Problem): boolean {
    const u = this.used();
    return STATUSES[p.status].group === 'test' && !!u && [u.air, u.ground].some(x => p.devices.includes(x.device) && atLeast(x.version, this.fixIn(p)));
  }
  private freeze(u: Snapshot): Snapshot { return { air: copy(u.air), ground: copy(u.ground), note: u.note }; }
  private snapshot(): Snapshot { return this.freeze(this.used()!); }

  t(text: Text): string { return text[this.s().lang]; }
  l(en: string, de: string): string { return this.s().lang === 'de' ? de : en; }
  // At once: whoever leaves the page right after a tap loses nothing.
  set(patch: Partial<State>): void { this.s.update(s => ({ ...s, ...patch })); this.save(); }
  private save(): void {
    const value = JSON.stringify(this.s());
    try { localStorage.setItem(KEY, value); } catch { /* private mode: keep it in memory */ }
  }
  private clear(): void { const s = { ...fresh(), lang: this.s().lang }; this.s.set(LIVE ? { ...s, ...this.teamPart(s) } : s); }
  /** What belongs to the team and not to this tester: never lost when a tester starts over. */
  private teamPart(own: State): Partial<State> {
    const { states, merged, warnings, tasks, closedTasks, teamProblems, posts } = this.s();
    return { states, merged, warnings, tasks, closedTasks, teamProblems, posts: [...own.posts.filter(p => !p.team), ...posts.filter(p => p.team)] };
  }
  /** False if Igor could not be reached. */
  async reset(): Promise<boolean> {
    if (LIVE && !await this.live.leave()) return false;
    this.clear();
    return true;
  }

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
  areas(p: Problem): Area[] { return p.areas?.length ? p.areas : [p.area]; }
  detailName(d: Detail): string { const k = DETAILS.find(x => x.id === d.kind); return d.kind === 'own' && d.label ? d.label : k ? this.t(k.label) : d.kind; }
  detailText(d: Detail): string { const o = DETAILS.find(x => x.id === d.kind)?.options?.find(x => x.id === d.text); return o ? this.t(o.label) : d.text; }
  /** Send a new report, or change an own one. What was in use at the time stays as it was. */
  saveReport(d: Draft, id = ''): void {
    const common = { area: d.areas[0] ?? 'other' as Area, areas: d.areas, text: d.text.trim(), file: d.files.map(f => f.name).join(', '), files: d.files, harm: d.harm, flight: d.harm === 'flight',
      details: d.details.map(x => ({ ...x, text: x.text.trim() })).filter(x => x.text) };
    if (id) { this.set({ reports: this.s().reports.map(r => r.id === id ? { ...r, ...common } : r) }); return; }
    const setups = this.s().setups.filter(x => d.setups.includes(x.id)), [used, ...also] = (setups.length ? setups : [this.setup()]).map(x => this.freeze(this.parts(x)));
    this.set({ draft: null, reports: [...this.s().reports, { id: newId('r'), used, also, ...common }] });
  }
  withdraw(id: string): void { this.set({ reports: this.s().reports.filter(r => r.id !== id), posts: this.s().posts.filter(x => x.problem !== id) }); }
  addProblem(p: Omit<Problem, 'id' | 'status'>): string {
    const id = newId('q');
    this.set({ teamProblems: [{ ...p, id, status: 'open' }, ...this.s().teamProblems] });
    return id;
  }
  measure(benchmark: string, value: number): void {
    this.set({ measurements: [...this.s().measurements, { used: this.snapshot(), radio: { ...this.s().radio }, benchmark, value, at: Date.now() }] });
  }
  /** Optional parts and notes, one line each. */
  extras(u: Snapshot): string[] {
    return [...[u.air, u.ground].flatMap(x => (x.parts ?? []).map(p => `${x.side === 'air' ? this.l('Air', 'Luft') : this.l('Ground', 'Boden')}, ${this.partName(p.kind)}: ${p.text}`)), ...(u.note ? [u.note] : [])];
  }
  partName(kind: string): string { return this.t((PARTS[kind] ?? PARTS['other']).label); }
  usedText(u: Snapshot): string { return `${this.station(u.air)} · ${this.word(u.air.camera)} → ${this.station(u.ground)} · ${this.versionsText(u)}`; }

  /** Attached to the reports of a problem. */
  reportFiles(id: string): Attachment[] {
    return [...this.s().reports, ...this.of('REPORT').map(e => ({ ...e.body, id: e.ref }) as Report)].filter(r => this.resolve(r.id) === id).flatMap(r => r.files ?? []);
  }
  /** Also to the replies. */
  allFiles(id: string): Attachment[] { return [...this.reportFiles(id), ...(this.thread(id)?.posts ?? []).flatMap(p => p.files)]; }
  thread(address: string) {
    const id = this.resolve(address);
    const problem = this.all().find(x => x.id === id);
    if (!problem) return null;
    const posts = [
      ...POSTS.filter(x => this.resolve(x.problem) === id).map((x, i) => ({ id: `${id}-${i}`, name: x.name, kind: x.kind, text: this.t(x.text), files: [] as Attachment[], used: x.used, extras: [] as string[], team: !!x.team, own: false })),
      ...this.s().posts.filter(x => this.resolve(x.problem) === id).map(x => ({ ...x, files: x.files ?? [], name: x.team ? 'OpenHD Team' : this.s().name, used: x.used ? this.usedText(x.used) : '', extras: x.used ? this.extras(x.used) : [], team: !!x.team, own: !x.team })),
      ...this.of('POST').filter(e => this.resolve(e.body.problem) === id).map(e => ({ id: e.ref, name: e.name, kind: e.body.kind as PostKind, text: e.body.text as string, files: (e.body.files ?? []) as Attachment[], used: this.usedText(e.body.used), extras: this.extras(e.body.used), team: false, own: false })),
    ];
    if (LIVE) posts.sort((a, b) => timeOf(a.id) - timeOf(b.id));
    return { problem, title: this.t(problem.text), test: this.hasFix(problem), mine: this.s().reports.find(x => x.id === id), files: this.reportFiles(id), posts };
  }
  replies(id: string): string {
    const n = this.thread(id)?.posts.length ?? 0;
    return n ? `${n} ${n === 1 ? this.l('reply', 'Antwort') : this.l('replies', 'Antworten')}` : this.l('No replies yet', 'Noch keine Antworten');
  }
  teamReply(problem: string, text: string): void {
    this.set({ posts: [...this.s().posts, { id: newId('t'), problem, kind: 'note', text, file: '', team: true }] });
  }
  reply(address: string, kind: PostKind, text: string, files: Attachment[] = []): void {
    const id = this.resolve(address);
    this.set({ posts: [...this.s().posts, { id: newId('t'), problem: id, kind, text, file: '', files, used: this.snapshot() }] });
    const p = this.all().find(x => x.id === id)!;
    if (kind === 'same' || kind === 'but') this.addMeToo(p);
    if (kind === 'not' && this.isMeToo(p)) this.toggleMeToo(p);
    if (kind === 'fixed') this.answer(p, 'yes');
    if (kind === 'almost' || kind === 'broken') this.answer(p, 'no');
  }
  removePost(id: string): void { this.set({ posts: this.s().posts.filter(x => x.id !== id) }); }
  /** Of everyone. */
  readonly measurements = computed<Measurement[]>(() => [...this.s().measurements, ...this.of('MEASUREMENT').map(e => e.body as Measurement)]);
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
      ...this.measurements().filter(m => m.benchmark === b.id && same(m.radio) && hardwareKey(m.used) === hardware && camera(m.used.air.camera)
        && m.used.air.version === version && m.used.ground.version === version).map(m => m.value)];
  }
}

/** Before the first page: the real versions and what others said. */
export const startGuard: CanActivateFn = async () => {
  inject(TesterStore); const live = inject(TesterLive), modules = inject(ModuleStore);
  await modules.load();
  await live.start();
  return true;
};
/** The team: known from the tester module, or without it from the sign-in to Igor (the team is Igor's admins) */
export const teamGuard: CanActivateFn = (_, state) => {
  const live = inject(TesterLive), team = inject(ModuleStore).tester() ? live.team() || live.teamUnknown() : inject(AdminStore).signedIn();
  return !LIVE || team || inject(Router).createUrlTree(['/test/admin/login'], { queryParams: { next: state.url } });
};
export const joinedGuard: CanActivateFn = () => {
  const s = inject(TesterStore).s();
  const router = inject(Router);
  return !s.name ? router.createUrlTree(['/test/join']) : !s.setups.length ? router.createUrlTree(['/test/setups/new']) : true;
};
export const namedGuard: CanActivateFn = () =>
  inject(TesterStore).s().name ? true : inject(Router).createUrlTree(['/test/join']);
export const newGuestGuard: CanActivateFn = () =>
  inject(TesterStore).s().name ? inject(Router).createUrlTree(['/test']) : true;
