import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { LIVE } from '../tester-live';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { AdminStore } from './admin-store';

interface Settings { enabled: boolean; clientId: string; secretSet: boolean; secretReadable: boolean; org: string; adminTeam: string; recheck: boolean; accounts: number; }
type Draft = Omit<Settings, 'secretSet' | 'secretReadable' | 'accounts'> & { clientSecret: string };

/** Sign-in with GitHub: the OAuth App, which organisation may sign in, which team becomes admin. Owners only. */
@Component({
  selector: 'app-admin-github',
  imports: [AdminMe],
  template: `
    <main>
      <header class="t-head"><app-admin-me /></header>
      <p class="t-quiet">{{ t.l('Members of the GitHub organisation sign in with their GitHub account. Members of the admin team become ADMIN, everyone else USER. The roles follow GitHub; OWNER is only given here in Igor.', 'Mitglieder der GitHub-Organisation melden sich mit ihrem GitHub-Konto an. Mitglieder des Admin-Teams werden ADMIN, alle anderen USER. Die Rollen folgen GitHub; OWNER wird nur hier in Igor vergeben.') }}</p>
      @if (!a.isOwner() && live) { <p class="t-error" role="alert">{{ t.l('Only owners can change this.', 'Das dürfen nur Owner ändern.') }}</p> }
      @else if (d(); as e) {
        <form class="t-card a-edit" (submit)="save($event)" autocomplete="off">
          <label class="a-switch"><input type="checkbox" role="switch" [checked]="e.enabled" (change)="patch({ enabled: $any($event.target).checked })" /> {{ t.l('Sign in with GitHub is on', 'Anmeldung mit GitHub ist an') }}</label>
          <label>{{ t.l('Organisation', 'Organisation') }}<input [value]="e.org" (input)="patch({ org: $any($event.target).value.trim() })" placeholder="OpenHD" /></label>
          <label>{{ t.l('Admin team (name or link)', 'Admin-Team (Name oder Link)') }}<input [value]="e.adminTeam" (input)="patch({ adminTeam: $any($event.target).value.trim() })" placeholder="openhd-igor" /></label>
          <label>Client ID<input class="a-mono" [value]="e.clientId" (input)="patch({ clientId: $any($event.target).value.trim() })" /></label>
          <label>Client secret<input class="a-mono" type="password" [value]="e.clientSecret" (input)="patch({ clientSecret: $any($event.target).value })"
            [placeholder]="s()?.secretSet ? t.l('unchanged', 'unverändert') : ''" autocomplete="new-password" /></label>
          @if (s()?.secretSet && !s()?.secretReadable) { <small class="t-no">{{ t.l('The client secret has to be entered again.', 'Das Client Secret muss neu eingegeben werden.') }}</small> }
          <label class="a-switch"><input type="checkbox" role="switch" [checked]="e.recheck" (change)="patch({ recheck: $any($event.target).checked })" /> {{ t.l('Check every hour whether people are still members', 'Stündlich prüfen, ob die Leute noch Mitglied sind') }}</label>
          <p class="t-quiet">{{ t.l('Callback URL for the OAuth App:', 'Callback-URL für die OAuth App:') }} <code class="a-mono">{{ callback }}</code><br />
            {{ t.l('Turn on "Expire user access tokens" there: Igor renews them itself. Igor stores the secret and the tokens encrypted and never shows them.', 'Dort „Expire user access tokens“ einschalten: Igor erneuert sie selbst. Igor speichert Secret und Tokens verschlüsselt und zeigt sie nie an.') }}</p>
          @if (error()) { <p class="t-error" role="alert">{{ error() }}</p> }
          @if (note()) { <p class="t-yes" role="status">{{ note() }}</p> }
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="check()" [disabled]="busy()">{{ t.l('Check members now', 'Mitglieder jetzt prüfen') }}</button>
            <button type="submit" class="t-btn t-primary" [disabled]="busy()">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
        <p class="t-quiet">{{ s()?.accounts ?? 0 }} {{ t.l('accounts sign in with GitHub.', 'Konten melden sich mit GitHub an.') }}</p>
      }
    </main>`,
})
export class AdminGithub {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly http = inject(HttpClient);
  private readonly api = inject(ConfigService).apiBaseUrl;
  readonly live = LIVE;
  readonly callback = (typeof window === 'undefined' ? '' : window.location.origin) + '/api/auth/github/callback';
  readonly s = signal<Settings | null>(null);
  readonly d = signal<Draft | null>(null);
  readonly busy = signal(false); readonly error = signal(''); readonly note = signal('');
  constructor() { void this.a.ensure().then(() => this.load()); }

  private async load(): Promise<void> {
    if (!LIVE) { this.show({ enabled: true, clientId: 'Ov23li-demo', secretSet: true, secretReadable: true, org: 'OpenHD', adminTeam: 'openhd-igor', recheck: true, accounts: 3 }); return; }
    if (!this.a.isOwner()) return;
    try { this.show(await firstValueFrom(this.http.get<Settings>(`${this.api}/github-settings`))); } catch (e) { this.fail(e); }
  }
  private show(s: Settings): void { this.s.set(s); this.d.set({ enabled: s.enabled, clientId: s.clientId, clientSecret: '', org: s.org, adminTeam: s.adminTeam, recheck: s.recheck }); }
  patch(p: Partial<Draft>): void { this.d.update(e => e && { ...e, ...p }); this.note.set(''); }
  private fail(e: unknown): void { const x = e as HttpErrorResponse; this.error.set(x.error?.message || x.error?.detail || this.t.l('That did not work.', 'Das hat nicht geklappt.')); }

  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.d(); if (!e) return;
    this.busy.set(true); this.error.set('');
    try {
      if (LIVE) this.show(await firstValueFrom(this.http.put<Settings>(`${this.api}/github-settings`, { ...e, clientSecret: e.clientSecret || null })));
      this.note.set(this.t.l('Saved.', 'Gespeichert.'));
    } catch (x) { this.fail(x); }
    this.busy.set(false);
  }
  async check(): Promise<void> {
    this.busy.set(true); this.error.set('');
    try {
      const r = LIVE ? await firstValueFrom(this.http.post<{ checked: number; dropped: number }>(`${this.api}/github-settings/check`, {})) : { checked: 3, dropped: 0 };
      this.note.set(this.t.l(`${r.checked} checked, ${r.dropped} lost their rights.`, `${r.checked} geprüft, ${r.dropped} haben ihre Rechte verloren.`));
      await this.a.reload();
    } catch (x) { this.fail(x); }
    this.busy.set(false);
  }
}
