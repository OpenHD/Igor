import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Area, EXAMPLE_HARDWARE, EXAMPLE_RADIO, Lang, PROBLEMS, Problem, Radio, Setup, Snapshot, Station, Text, VERSIONS, hardwareKey } from './tester-data';

interface Report { id: string; used: Snapshot; area: Area; text: string; file: string; }
interface Measurement { used: Snapshot; radio: Radio; benchmark: string; value: number; }
interface State {
  lang: Lang; name: string; stations: Station[]; setups: Setup[]; active: string;
  works: string[]; meToo: string[]; checks: Record<string, 'yes' | 'no'>;
  reports: Report[]; measurements: Measurement[]; radio: Radio; hintClosed: boolean;
}
const KEY = 'igor-tester-mockup-2';
export const NEWEST = VERSIONS[0].id;
const copy = (s: Station): Station => ({ ...s, modules: [...s.modules] });

function fresh(): State {
  const de = typeof navigator !== 'undefined' && navigator.language?.startsWith('de');
  return { lang: de ? 'de' : 'en', name: '', stations: [], setups: [], active: '', works: [], meToo: [], checks: {},
           reports: [], measurements: [], radio: { ...EXAMPLE_RADIO }, hintClosed: false };
}
function load(): State {
  try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return fresh(); }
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
  readonly problems = computed(() => {
    const u = this.used();
    return u ? PROBLEMS.filter(p => p.devices.includes(u.air.device) || p.devices.includes(u.ground.device)) : [];
  });
  readonly myReports = computed(() => {
    const u = this.used();
    return this.s().reports.filter(r => u && r.used.air.id === u.air.id && r.used.ground.id === u.ground.id);
  });
  readonly contributed = computed(() => {
    const s = this.s();
    return s.works.length + s.meToo.length + s.reports.length + s.measurements.length + Object.keys(s.checks).length > 0;
  });

  constructor() {
    effect(() => {
      const value = JSON.stringify(this.s());
      try { localStorage.setItem(KEY, value); } catch { /* private mode: keep it in memory */ }
    });
  }

  parts(setup: Setup): Snapshot {
    const find = (id: string) => this.s().stations.find(x => x.id === id)!;
    return { air: find(setup.air), ground: find(setup.ground) };
  }
  setupName(setup: Setup): string {
    const p = this.parts(setup);
    return setup.name || `${p.air.device} → ${p.ground.device}`;
  }
  versionName(id: string): string { return this.t((VERSIONS.find(v => v.id === id) ?? VERSIONS[0]).label); }
  /** "Test version 12" or, if the two sides differ, both. */
  versionsText(u: Snapshot): string {
    return u.air.version === u.ground.version ? this.versionName(u.air.version)
      : `${this.l('Air', 'Luft')}: ${this.versionName(u.air.version)}, ${this.l('ground', 'Boden')}: ${this.versionName(u.ground.version)}`;
  }
  sharedWith(stationId: string, setupId: string): Setup[] {
    return this.s().setups.filter(x => x.id !== setupId && (x.air === stationId || x.ground === stationId));
  }
  saveSetup(id: string, name: string, air: Station, ground: Station): void {
    const s = this.s();
    const stamp = Date.now();
    const a = { ...copy(air), id: air.id || `a${stamp}` }, g = { ...copy(ground), id: ground.id || `g${stamp}` };
    const setup: Setup = { id: id || `s${stamp}`, name, air: a.id, ground: g.id };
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
    return p.status === 'check' && !!u && [u.air, u.ground].some(x => p.devices.includes(x.device) && x.version === NEWEST);
  }
  private snapshot(): Snapshot { const u = this.used()!; return { air: copy(u.air), ground: copy(u.ground) }; }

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
  /** Example values plus this tester's own, for the same hardware and radio settings, both sides on that version. */
  values(benchmark: string, samples: Record<string, number[]>, version: string): number[] {
    const hardware = hardwareKey(this.used()!), r = this.s().radio;
    const same = (x: Radio) => x.width === r.width && x.mcs === r.mcs;
    return [...(hardware === EXAMPLE_HARDWARE && same(EXAMPLE_RADIO) ? samples[version] ?? [] : []),
      ...this.s().measurements.filter(m => m.benchmark === benchmark && same(m.radio) && hardwareKey(m.used) === hardware
        && m.used.air.version === version && m.used.ground.version === version).map(m => m.value)];
  }
}

export const joinedGuard: CanActivateFn = () => {
  const s = inject(TesterStore).s();
  const router = inject(Router);
  return !s.name ? router.createUrlTree(['/test/join']) : !s.setups.length ? router.createUrlTree(['/test/setup/new']) : true;
};
export const namedGuard: CanActivateFn = () =>
  inject(TesterStore).s().name ? true : inject(Router).createUrlTree(['/test/join']);
export const newGuestGuard: CanActivateFn = () =>
  inject(TesterStore).s().name ? inject(Router).createUrlTree(['/test']) : true;
