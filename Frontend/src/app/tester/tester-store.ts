import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Area, EXAMPLE_SETUP, Lang, PROBLEMS, Problem, Setup, Text, VERSIONS, sameSetup } from './tester-data';

interface Report { id: string; device: string; version: string; area: Area; text: string; file: string; }
interface Measurement { device: string; version: string; benchmark: string; value: number; setup: Setup; }
interface State {
  lang: Lang; name: string; device: string; version: string;
  works: string[]; meToo: string[]; checks: Record<string, 'yes' | 'no'>;
  reports: Report[]; measurements: Measurement[]; setup: Setup; hintClosed: boolean;
}
const KEY = 'igor-tester-mockup';

function fresh(): State {
  const de = typeof navigator !== 'undefined' && navigator.language?.startsWith('de');
  return { lang: de ? 'de' : 'en', name: '', device: '', version: VERSIONS[0].id, works: [], meToo: [], checks: {},
           reports: [], measurements: [], setup: { ...EXAMPLE_SETUP }, hintClosed: false };
}
function load(): State {
  try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return fresh(); }
}

/** Mockup state: lives in this browser only, nothing is sent anywhere. */
@Injectable({ providedIn: 'root' })
export class TesterStore {
  readonly s = signal<State>(load());
  readonly version = computed(() => VERSIONS.find(v => v.id === this.s().version) ?? VERSIONS[0]);
  readonly key = computed(() => `${this.s().device}@${this.s().version}`);
  readonly works = computed(() => this.s().works.includes(this.key()));
  readonly problems = computed(() => PROBLEMS.filter(p => p.devices.includes(this.s().device)));
  readonly myReports = computed(() => this.s().reports.filter(r => r.device === this.s().device));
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
    const s = this.s();
    this.set({ reports: [...s.reports, { id: `r${Date.now()}`, device: s.device, version: s.version, area, text, file }] });
  }
  measure(benchmark: string, value: number): void {
    const s = this.s();
    this.set({ measurements: [...s.measurements, { device: s.device, version: s.version, benchmark, value, setup: { ...s.setup } }] });
  }
  /** Example values plus this tester's own, for the same device and setup only. */
  values(benchmark: string, samples: Record<string, number[]>, version: string): number[] {
    const s = this.s();
    const base = s.device === 'X20' && sameSetup(s.setup, EXAMPLE_SETUP) ? samples[version] ?? [] : [];
    return [...base, ...s.measurements.filter(m => m.benchmark === benchmark && m.version === version
      && m.device === s.device && sameSetup(m.setup, s.setup)).map(m => m.value)];
  }
}

export const joinedGuard: CanActivateFn = () => {
  const s = inject(TesterStore).s();
  const router = inject(Router);
  return !s.name ? router.createUrlTree(['/test/join']) : !s.device ? router.createUrlTree(['/test/device']) : true;
};
export const namedGuard: CanActivateFn = () =>
  inject(TesterStore).s().name ? true : inject(Router).createUrlTree(['/test/join']);
export const newGuestGuard: CanActivateFn = () =>
  inject(TesterStore).s().name ? inject(Router).createUrlTree(['/test']) : true;
