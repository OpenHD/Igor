import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { AdminStore } from './admin-store';
import { IgorEvent, IntegrationsStore, Repo } from './integrations-store';
import { ReleaseStore } from './release-store';

/** GitHub as SonarCloud or CodeRabbit do it: one app, repositories connected with a click, what needs someone first. */
@Component({
  selector: 'app-admin-integrations',
  imports: [DatePipe, RouterLink],
  template: `
    <main class="i-page">
      @if (!s.live) { <p class="i-preview" role="note"><i class="bi bi-eye" aria-hidden="true"></i> {{ t.l('Preview with invented data. Nothing is sent.', 'Vorschau mit erfundenen Daten. Nichts wird gesendet.') }}</p> }
      @if (s.error()) { <p class="t-error" role="alert">{{ s.error() }}</p> }

      @if (s.app(); as app) {
        <section class="t-card i-app">
          <header>
            <i class="bi bi-github" aria-hidden="true"></i>
            <span><strong>GitHub App @if (app.slug) { <span class="a-mono">{{ app.slug }}</span> }</strong>
              <small>@if (app.installed) { {{ t.l('installed on', 'installiert auf') }} {{ app.org }} · {{ app.allRepos ? t.l('all repositories', 'alle Repositories') : t.l('chosen repositories', 'ausgewählte Repositories') }} }
                @else if (app.configured) { {{ t.l('not installed on', 'nicht installiert auf') }} {{ app.org }} } @else { {{ t.l('not set up yet', 'noch nicht eingerichtet') }} }</small></span>
            @if (app.configured) { <button type="button" class="t-btn t-second" (click)="s.sync()" [disabled]="s.busy()"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> {{ t.l('Ask GitHub now', 'Jetzt bei GitHub nachsehen') }}</button> }
            @if (app.installationUrl) { <a class="t-btn t-second" [href]="app.installationUrl" target="_blank" rel="noopener">{{ t.l('Installation on GitHub', 'Installation auf GitHub') }} <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a> }
          </header>
          @if (app.configured) {
            <ul class="i-checks">
              @for (c of s.checks(); track c.id) {
                <li [class]="c.ok ? 'ok' : c.optional ? 'opt' : 'no'"><i class="bi" [class]="c.ok ? 'bi-check-circle-fill' : c.optional ? 'bi-dash-circle' : 'bi-x-circle-fill'" aria-hidden="true"></i>
                  <span><strong>{{ t.t(c.label) }}</strong>@if (c.optional && !c.ok) { <span class="t-tag">{{ t.l('optional', 'optional') }}</span> }<small>{{ t.t(c.detail) }}</small></span></li>
              }
            </ul>
          }
          @if (!app.configured || setup()) {
            <form class="i-setup" (submit)="save($event, id.value, key.value, secret.value)" autocomplete="off">
              <p class="t-quiet">{{ t.l('From the app settings on GitHub (Settings → Developer settings → GitHub Apps → the app). Key and secret are stored encrypted and never shown again.', 'Aus den App-Einstellungen auf GitHub (Settings → Developer settings → GitHub Apps → die App). Key und Secret werden verschlüsselt gespeichert und nie wieder angezeigt.') }}</p>
              <label>App ID<input #id class="a-mono" [value]="app.appId" inputmode="numeric" required /></label>
              <label>{{ t.l('Private key (.pem)', 'Private Key (.pem)') }}
                <textarea #key class="a-mono" rows="3" [placeholder]="app.keyStored ? t.l('stored – leave empty to keep it', 'hinterlegt – leer lassen, um ihn zu behalten') : '-----BEGIN RSA PRIVATE KEY-----'"></textarea></label>
              <input type="file" accept=".pem" (change)="readKey($event, key)" [attr.aria-label]="t.l('Load .pem file', '.pem-Datei laden')" />
              <label>{{ t.l('Webhook secret', 'Webhook-Secret') }}
                <span class="i-row"><input #secret class="a-mono" type="password" [placeholder]="app.secretStored ? t.l('stored – leave empty to keep it', 'hinterlegt – leer lassen, um es zu behalten') : ''" autocomplete="new-password" />
                  <button type="button" class="t-btn t-second" (click)="makeSecret(secret)">{{ t.l('Make one', 'Erzeugen') }}</button></span></label>
              @if (made()) { <p class="i-made" role="status">{{ t.l('Enter the same secret in the app settings on GitHub, with this webhook URL:', 'Dasselbe Secret in den App-Einstellungen auf GitHub eintragen, mit dieser Webhook-URL:') }}<br /><code>{{ app.webhookUrl }}</code></p> }
              <p class="t-quiet">{{ t.l('Webhook URL:', 'Webhook-URL:') }} <code>{{ app.webhookUrl }}</code> · {{ t.l('Events: Workflow run, Push, Repository; permissions: Actions read & write, Contents read.', 'Events: Workflow run, Push, Repository; Rechte: Actions lesen & schreiben, Contents lesen.') }}</p>
              <div class="a-buttons">@if (app.configured) { <button type="button" class="t-btn t-second" (click)="setup.set(false)">{{ t.l('Cancel', 'Abbrechen') }}</button> }
                <button type="submit" class="t-btn t-primary" [disabled]="s.busy() || (s.live && !a.isOwner())">{{ t.l('Save', 'Speichern') }}</button></div>
              @if (s.live && !a.isOwner()) { <small class="t-no">{{ t.l('Only owners can change this.', 'Das dürfen nur Owner ändern.') }}</small> }
            </form>
          } @else {
            <p class="t-quiet">{{ t.l('Sign-in with GitHub:', 'Anmeldung mit GitHub:') }} <a class="t-textlink" routerLink="/test/admin/github">{{ t.l('who may sign in, who becomes admin', 'wer sich anmelden darf, wer Admin wird') }}</a>
              · <button type="button" class="t-textlink i-link" (click)="setup.set(true)">{{ t.l('Change app access', 'App-Zugang ändern') }}</button></p>
          }
        </section>
      } @else if (!s.error()) { <p class="t-quiet">{{ t.l('Loading …', 'Lade …') }}</p> }

      @if (s.attention().length) {
        <section class="a-group">
          <h2>{{ t.l('Needs attention', 'Braucht Aufmerksamkeit') }} <b class="t-count">{{ s.attention().length }}</b></h2>
          <ul class="a-list i-attention">
            @for (x of s.attention(); track $index) {
              <li [class]="'i-' + x.tone">
                @if (x.repo) { <a class="a-name" [routerLink]="['/test/admin/integrations', x.repo]" [queryParams]="{ tab: x.tab ?? null }"><i class="bi" [class]="x.icon" aria-hidden="true"></i>
                  <span><strong>{{ x.repo }}</strong><small>{{ t.t(x.text) }}</small></span></a><i class="bi bi-chevron-right t-quiet" aria-hidden="true"></i> }
                @else { <span class="a-name"><i class="bi" [class]="x.icon" aria-hidden="true"></i><span><strong>GitHub</strong><small>{{ t.t(x.text) }}</small></span></span> }
              </li>
            }
          </ul>
        </section>
      }

      @if (s.app()?.installed || !s.live) {
        <section class="a-group">
          <h2>{{ t.l('Connected repositories', 'Verbundene Repositories') }} <b class="t-count">{{ s.connected().length }}</b></h2>
          <ul class="i-repos">
            @for (r of s.connected(); track r.id) {
              <li [class]="'i-' + s.health(r)">
                <a [routerLink]="['/test/admin/integrations', r.name]">
                  <span class="i-top"><i class="bi" [class]="healthIcon(r)" aria-hidden="true"></i><strong>{{ r.name }}</strong></span>
                  <small class="t-quiet">{{ r.description }}</small>
                  <span class="i-roles">
                    @if (r.product === 'openhd') { <span class="i-role"><i class="bi bi-hammer" aria-hidden="true"></i> {{ t.l('builds images', 'baut Images') }}</span> }
                    @else if (r.product) { <span class="i-role"><i class="bi bi-app-indicator" aria-hidden="true"></i> {{ t.l('publishes', 'veröffentlicht') }} {{ appName(r.product) }}</span> }
                    @else { <span class="i-role i-dim"><i class="bi bi-eye" aria-hidden="true"></i> {{ t.l('watched', 'beobachtet') }}</span> }
                    @if (r.notes) { <span class="i-role"><i class="bi bi-journal-text" aria-hidden="true"></i> {{ t.l('release texts', 'Release-Texte') }}</span> }
                    @if (r.startable) { <span class="i-role"><i class="bi bi-play-circle" aria-hidden="true"></i> {{ r.startable }} {{ t.l('startable', 'startbar') }}</span> }
                  </span>
                  <small class="i-last">{{ t.l('Default branch', 'Standard-Branch') }} <span class="a-mono">{{ r.defaultBranch }}</span>: {{ healthLabel(r) }}
                    @if (s.lastUpload(r); as u) { <br />{{ u.kind === 'published' ? t.l('Last published', 'Zuletzt veröffentlicht') : t.l('Refused', 'Abgelehnt') }}: <span class="a-mono">{{ u.version }}</span> · {{ u.at | date: 'dd.MM. HH:mm' }} }</small>
                </a>
              </li>
            } @empty { <li class="t-quiet i-empty">{{ t.l('None yet: connect one below.', 'Noch keins: unten eins verbinden.') }}</li> }
          </ul>
        </section>

        <section class="a-group">
          <h2>{{ t.l('More repositories of', 'Weitere Repositories von') }} {{ s.app()?.org }} <b class="t-count">{{ s.others().length }}</b></h2>
          <p class="t-quiet">{{ t.l('The app sees them already. Connecting reads their workflows; nothing changes in the repository.', 'Die App sieht sie schon. Verbinden liest ihre Workflows; im Repository ändert sich nichts.') }}</p>
          @if (s.others().length > 8) { <input class="i-filter" [value]="find()" (input)="find.set($any($event.target).value)" [placeholder]="t.l('Find a repository', 'Repository suchen')" [attr.aria-label]="t.l('Find a repository', 'Repository suchen')" /> }
          <ul class="a-list">
            @for (r of shownOthers(); track r.id) {
              <li><span class="a-name"><i class="bi bi-journal-code" aria-hidden="true"></i><span><strong>{{ r.name }}</strong>
                <small>{{ r.description }}</small>
                @if (r.hint) { <small class="i-hint"><i class="bi bi-lightbulb" aria-hidden="true"></i> {{ r.hint === 'app' ? t.l('An app in Igor comes from here', 'Eine App in Igor kommt von hier') : t.l('Has workflows that build or publish', 'Hat Workflows, die bauen oder veröffentlichen') }}</small> }</span></span>
                <button type="button" class="t-btn" [class.t-primary]="!!r.hint" [class.t-second]="!r.hint" [disabled]="s.busy()" (click)="s.connect(r.name)"><i class="bi bi-plug" aria-hidden="true"></i> {{ t.l('Connect', 'Verbinden') }}</button></li>
            } @empty { <li class="t-quiet">{{ find() ? t.l('No match.', 'Nichts gefunden.') : t.l('All repositories are connected.', 'Alle Repositories sind verbunden.') }}</li> }
          </ul>
          @if (filteredOthers().length > shownOthers().length) { <button type="button" class="t-btn t-second i-more" (click)="allOthers.set(true)">{{ t.l('Show all', 'Alle zeigen') }} ({{ filteredOthers().length }})</button> }
        </section>
      }

      <section class="a-group">
        <h2>{{ t.l('Activity', 'Aktivität') }}</h2>
        <div class="t-chips">@for (f of filters; track f.id) { <button type="button" class="t-pick" [attr.aria-pressed]="filter() === f.id" (click)="filter.set(f.id)">{{ t.t(f.label) }}</button> }</div>
        <ol class="i-feed">
          @for (e of feed(); track e.id) {
            <li [class]="'i-' + e.kind"><i class="bi" [class]="kindIcon(e)" aria-hidden="true"></i>
              <span><span>{{ t.t(s.text(e)) }}</span><small><a class="t-textlink" [routerLink]="['/test/admin/integrations', e.repo.split('/')[1]]">{{ e.repo.split('/')[1] }}</a> · {{ e.at | date: 'dd.MM. HH:mm' }}
                @if (e.releaseId) { · <a class="t-textlink" [routerLink]="['/test/team/releases', e.releaseId]">{{ version(e.releaseId) }}</a> }
                @if (e.link) { · <a class="t-textlink" [href]="e.link" target="_blank" rel="noopener">GitHub</a> }</small></span></li>
          } @empty { <li class="t-quiet">{{ t.l('Nothing yet.', 'Noch nichts.') }}</li> }
        </ol>
      </section>

      <details class="t-card i-advanced">
        <summary>{{ t.l('Advanced: CI outside GitHub', 'Erweitert: CI außerhalb von GitHub') }}</summary>
        <p class="t-quiet">{{ t.l('Workflows on GitHub need no token: they prove with OIDC which repository and branch they come from. A token is only for other build servers; it may publish only into the chosen channels.',
          'Workflows auf GitHub brauchen keinen Schlüssel: Sie weisen per OIDC nach, aus welchem Repository und Branch sie kommen. Ein Schlüssel ist nur für andere Build-Server; er darf nur in die gewählten Kanäle veröffentlichen.') }}</p>
        <ul class="a-list">
          @for (k of r.tokens(); track k.id) { <li><span class="a-name"><i class="bi bi-key" aria-hidden="true"></i><span><strong>{{ k.name }}</strong><small>{{ k.channels.join(', ') }} · {{ t.l('last used', 'zuletzt benutzt') }} {{ k.lastUsedAt ? (k.lastUsedAt | date: 'dd.MM. HH:mm') : t.l('never', 'nie') }}</small></span></span></li> }
        </ul>
        <a class="t-btn t-second" routerLink="/test/admin/ci">{{ t.l('Manage tokens and release text sources', 'Schlüssel und Release-Text-Quellen verwalten') }}</a>
      </details>
    </main>`,
  styleUrl: './integrations.scss',
})
export class AdminIntegrations {
  readonly t = inject(TesterStore); readonly s = inject(IntegrationsStore); readonly r = inject(ReleaseStore); readonly a = inject(AdminStore);
  readonly allOthers = signal(false); readonly find = signal(''); readonly setup = signal(false); readonly made = signal('');
  readonly filter = signal<'all' | 'problems' | 'published'>('all');
  readonly filters = [
    { id: 'all' as const, label: { en: 'All', de: 'Alle' } },
    { id: 'problems' as const, label: { en: 'Problems', de: 'Probleme' } },
    { id: 'published' as const, label: { en: 'Published', de: 'Veröffentlicht' } },
  ];
  constructor() { void this.s.load(); }

  readonly filteredOthers = computed(() => { const q = this.find().trim().toLowerCase(); return this.s.others().filter(r => !q || r.fullName.toLowerCase().includes(q)); });
  readonly shownOthers = computed(() => this.allOthers() || this.find() ? this.filteredOthers() : this.filteredOthers().slice(0, 6));
  readonly feed = computed(() => this.s.events().filter(e => this.filter() === 'all' || (this.filter() === 'problems' ? e.kind === 'run-failed' || e.kind === 'rejected' || e.kind === 'replaced' : e.kind === 'published')));
  healthIcon(r: Repo): string { return { ok: 'bi-check-circle-fill', failed: 'bi-x-octagon-fill', running: 'bi-arrow-repeat', none: 'bi-circle' }[this.s.health(r)]; }
  healthLabel(r: Repo): string {
    return { ok: this.t.l('green', 'grün'), failed: this.t.l('red', 'rot'), running: this.t.l('building', 'baut gerade'), none: this.t.l('no runs yet', 'noch keine Läufe') }[this.s.health(r)];
  }
  kindIcon(e: IgorEvent): string {
    return ({ 'run-ok': 'bi-check-circle', 'run-failed': 'bi-x-octagon', 'run-started': 'bi-play-circle', published: 'bi-box-arrow-up', rejected: 'bi-shield-x', connected: 'bi-plug' } as Record<string, string>)[e.kind] ?? 'bi-dot';
  }
  appName(slug: string): string { return this.r.apps().find(a => a.slug === slug)?.name ?? slug; }
  version(id: string): string { return this.r.release(id)?.version ?? 'Release'; }

  readKey(event: Event, into: HTMLTextAreaElement): void {
    const f = (event.target as HTMLInputElement).files?.[0]; if (!f) return;
    void f.text().then(text => { into.value = text; });
  }
  makeSecret(into: HTMLInputElement): void {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    into.value = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''); into.type = 'text'; this.made.set(into.value);
  }
  async save(event: Event, id: string, key: string, secret: string): Promise<void> {
    event.preventDefault();
    if (await this.s.saveApp(id.trim(), key.trim(), secret.trim())) { this.setup.set(false); this.made.set(''); }
  }
}
