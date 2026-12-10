import { Component, Injectable, computed, inject, input, signal } from '@angular/core';
import { CanActivateFn, Router, RouterLink } from '@angular/router';
import { ConfigService } from '../services/config.service';
import { AdminStore } from './admin/admin-store';
import { LIVE } from './tester-live';
import { Text } from './tester-data';
import { TesterStore } from './tester-store';

/**
 * Parts of Igor that can be switched off. The core (releases, lines, downloads, settings) works without them;
 * where it would show something of a module, it shows <app-module-off> instead.
 * Switching off keeps every piece of data: switched on again, everything is back.
 */
export type ModuleId = 'tester';
export interface ModuleInfo { id: ModuleId; enabled: boolean; changedBy?: string | null; changedAt?: string | null; }

export const MODULES: { id: ModuleId; icon: string; label: Text; hint: Text; brings: Text[] }[] = [{
  id: 'tester', icon: 'bi-airplane', label: { en: 'Testers', de: 'Tester' },
  hint: { en: 'Invited testers try new versions, report problems and confirm devices before a release.', de: 'Eingeladene Tester probieren neue Versionen aus, melden Probleme und bestätigen Geräte vor einem Release.' },
  brings: [
    { en: 'The tester area with invitations, setups, reports and measurements', de: 'Den Tester-Bereich mit Einladungen, Aufbauten, Meldungen und Messwerten' },
    { en: 'Problems and requests for the team', de: 'Probleme und Aufträge fürs Team' },
    { en: 'Confirmations per device and the flight warning on a release', de: 'Bestätigungen je Gerät und die Flugwarnung am Release' },
    { en: 'Testing and nightly builds in the ImageWriter for invited testers', de: 'Testing- und Nightly-Builds im ImageWriter für eingeladene Tester' },
  ],
}];

const DEMO = 'igor-demo-modules';
const read = (): Partial<Record<ModuleId, boolean>> => { try { return JSON.parse(localStorage.getItem(DEMO) || '{}'); } catch { return {}; } };

@Injectable({ providedIn: 'root' })
export class ModuleStore {
  private readonly config = inject(ConfigService);
  readonly list = signal<ModuleInfo[]>(MODULES.map(m => ({ id: m.id, enabled: true })));
  /** Whether Igor could be asked; until then everything counts as on, as before modules existed */
  readonly loaded = signal(false);
  readonly error = signal('');
  readonly tester = computed(() => this.on('tester'));
  on(id: ModuleId): boolean { return this.list().find(m => m.id === id)?.enabled ?? true; }

  private loading?: Promise<void>;
  private watching = false;
  /** Before the first page; asked again until Igor answers */
  load(): Promise<void> {
    if (this.loaded()) return Promise.resolve();
    return this.loading ??= this.fetch().finally(() => { this.loading = undefined; this.watch(); });
  }
  /** Asks Igor again: another owner may have switched meanwhile */
  refresh(): Promise<void> { return this.loading ??= this.fetch().finally(() => { this.loading = undefined; }); }
  private async fetch(): Promise<void> {
    if (!LIVE) { const d = read(); this.list.set(MODULES.map(m => ({ id: m.id, enabled: d[m.id] ?? true }))); this.loaded.set(true); return; }
    let token = ''; try { token = localStorage.getItem('auth_token') ?? ''; } catch { /* private mode */ }
    try {
      const r = await fetch(`${this.config.apiBaseUrl}/modules`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (r.ok) { this.list.set(await r.json()); this.loaded.set(true); }
    } catch { /* Igor not reachable: the last known state */ }
  }
  /** Every minute and when the tab comes back, so that pages follow a switch made elsewhere */
  private watch(): void {
    if (!LIVE || this.watching || typeof document === 'undefined') return;
    this.watching = true;
    setInterval(() => document.visibilityState === 'visible' && void this.refresh(), 60_000);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void this.refresh());
  }
  /** Igor answered "module off" to a request: believe it at once */
  switchedOff(id: ModuleId): void { this.list.update(l => l.map(m => m.id === id ? { ...m, enabled: false } : m)); }

  /** Owners only; in the demo in this browser */
  async set(id: ModuleId, enabled: boolean): Promise<boolean> {
    this.error.set('');
    if (!LIVE) {
      try { localStorage.setItem(DEMO, JSON.stringify({ ...read(), [id]: enabled })); } catch { /* private mode */ }
      this.list.update(l => l.map(m => m.id === id ? { ...m, enabled } : m));
      return true;
    }
    let token = ''; try { token = localStorage.getItem('auth_token') ?? ''; } catch { /* private mode */ }
    try {
      const r = await fetch(`${this.config.apiBaseUrl}/modules/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ enabled }) });
      if (!r.ok) { this.error.set(r.status === 403 ? 'owner' : 'failed'); return false; }
      const now: ModuleInfo = await r.json();
      this.list.update(l => l.map(m => m.id === id ? now : m));
      return true;
    } catch { this.error.set('failed'); return false; }
  }
}

/** A page of a module that is off: the team lands on its overview, others on a short note */
export const moduleGuard = (id: ModuleId): CanActivateFn => async () => {
  // inject() only before the first await
  const m = inject(ModuleStore), router = inject(Router), admin = inject(AdminStore);
  await m.load();
  if (m.on(id)) return true;
  return router.createUrlTree(LIVE && !admin.signedIn() ? ['/test/off'] : ['/test/team'], { queryParams: { module: id } });
};

/** Someone opened a page (e.g. an invitation) of a module that is off */
@Component({
  selector: 'app-module-off-page',
  imports: [RouterLink],
  template: `<main class="t-page"><section class="t-card w-moduleoff">
    <h2><i class="bi bi-power" aria-hidden="true"></i> {{ t.l('The tester area is switched off', 'Der Tester-Bereich ist ausgeschaltet') }}</h2>
    <p>{{ t.l('The OpenHD team does not test with Igor right now. Released versions are in the ImageWriter and on openhdfpv.org.', 'Das OpenHD-Team testet gerade nicht mit Igor. Veröffentlichte Versionen gibt es im ImageWriter und auf openhdfpv.org.') }}</p>
    @if (t.s().name) { <p class="t-quiet">{{ t.l('Your setups and reports are kept and will be back when it is switched on again.', 'Deine Aufbauten und Meldungen bleiben erhalten und sind wieder da, wenn er wieder eingeschaltet wird.') }}</p> }
    <p><a class="t-textlink" routerLink="/test/admin/login">{{ t.l('Sign in as team', 'Als Team anmelden') }}</a></p>
  </section></main>`,
})
export class ModuleOffPage {
  readonly t = inject(TesterStore);
}

/** Where the core would show something of a module that is off */
@Component({
  selector: 'app-module-off',
  imports: [RouterLink],
  template: `<p class="t-card t-quiet w-moduleoff"><i class="bi {{ info().icon }}" aria-hidden="true"></i>
    <span>{{ what() || t.l('This is provided by the module', 'Das stellt das Modul') }} <strong>{{ t.t(info().label) }}</strong>{{ what() ? '' : t.l('', ' bereit') }}. {{ t.l('It is switched off.', 'Es ist ausgeschaltet.') }}
    @if (owner()) { <a class="t-textlink" routerLink="/test/admin/modules">{{ t.l('Modules', 'Module') }} →</a> }</span></p>`,
})
export class ModuleOff {
  readonly module = input<ModuleId>('tester');
  /** Instead of "This is provided by the module …": e.g. "What testers confirmed comes from the module" */
  readonly what = input('');
  readonly t = inject(TesterStore);
  private readonly admin = inject(AdminStore);
  readonly info = computed(() => MODULES.find(m => m.id === this.module())!);
  readonly owner = computed(() => !LIVE || this.admin.isOwner());
}
