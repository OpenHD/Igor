import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { Activity, IntegrationsStore, Repo } from './integrations-store';
import { ReleaseStore } from './release-store';

/** GitHub as SonarCloud or CodeRabbit do it: one app, repositories connected with a click, what needs someone first. */
@Component({
  selector: 'app-admin-integrations',
  imports: [DatePipe, RouterLink],
  template: `
    <main class="i-page">
      <p class="i-preview" role="note"><i class="bi bi-eye" aria-hidden="true"></i> {{ t.l('Preview of the new integration. The data is invented, nothing is sent.', 'Vorschau der neuen Integration. Die Daten sind erfunden, nichts wird gesendet.') }}</p>

      <section class="t-card i-app">
        <header>
          <i class="bi bi-github" aria-hidden="true"></i>
          <span><strong>GitHub App <span class="a-mono">{{ s.app.slug }}</span></strong>
            <small>{{ t.l('installed on', 'installiert auf') }} {{ s.app.org }} · {{ s.app.allRepos ? t.l('all repositories', 'alle Repositories') : t.l('chosen repositories', 'ausgewählte Repositories') }}</small></span>
          <a class="t-btn t-second" [href]="s.app.installUrl" target="_blank" rel="noopener">{{ t.l('Settings on GitHub', 'Einstellungen auf GitHub') }} <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>
        </header>
        <ul class="i-checks">
          @for (c of s.checks(); track c.id) {
            <li [class]="c.ok ? 'ok' : c.optional ? 'opt' : 'no'"><i class="bi" [class]="c.ok ? 'bi-check-circle-fill' : c.optional ? 'bi-dash-circle' : 'bi-x-circle-fill'" aria-hidden="true"></i>
              <span><strong>{{ t.t(c.label) }}</strong>@if (c.optional && !c.ok) { <span class="t-tag">{{ t.l('optional', 'optional') }}</span> }<small>{{ t.t(c.detail) }}</small></span></li>
          }
        </ul>
        <p class="t-quiet">{{ t.l('Sign-in uses the same app:', 'Die Anmeldung nutzt dieselbe App:') }} <a class="t-textlink" routerLink="/test/admin/github">{{ t.l('who may sign in, who becomes admin', 'wer sich anmelden darf, wer Admin wird') }}</a></p>
      </section>

      @if (s.attention().length) {
        <section class="a-group">
          <h2>{{ t.l('Needs attention', 'Braucht Aufmerksamkeit') }} <b class="t-count">{{ s.attention().length }}</b></h2>
          <ul class="a-list i-attention">
            @for (a of s.attention(); track $index) {
              <li [class]="'i-' + a.tone"><a class="a-name" [routerLink]="['/test/admin/integrations', a.repo]" [queryParams]="{ tab: a.tab ?? null }"><i class="bi" [class]="a.icon" aria-hidden="true"></i>
                <span><strong>{{ a.repo }}</strong><small>{{ t.t(a.text) }}</small></span></a><i class="bi bi-chevron-right t-quiet" aria-hidden="true"></i></li>
            }
          </ul>
        </section>
      }

      <section class="a-group">
        <h2>{{ t.l('Connected repositories', 'Verbundene Repositories') }} <b class="t-count">{{ s.connected().length }}</b></h2>
        <ul class="i-repos">
          @for (r of s.connected(); track r.name) {
            <li [class]="'i-' + s.health(r)">
              <a [routerLink]="['/test/admin/integrations', r.name]">
                <span class="i-top"><i class="bi" [class]="healthIcon(r)" [attr.aria-label]="healthLabel(r)"></i><strong>{{ r.name }}</strong></span>
                <small class="t-quiet">{{ r.description }}</small>
                <span class="i-roles">
                  @if (r.product === 'openhd') { <span class="i-role"><i class="bi bi-hammer" aria-hidden="true"></i> {{ t.l('builds images', 'baut Images') }}</span> }
                  @else if (r.product) { <span class="i-role"><i class="bi bi-app-indicator" aria-hidden="true"></i> {{ t.l('publishes', 'veröffentlicht') }} {{ appName(r.product) }}</span> }
                  @else { <span class="i-role i-dim"><i class="bi bi-eye" aria-hidden="true"></i> {{ t.l('watched', 'beobachtet') }}</span> }
                  @if (r.notes) { <span class="i-role"><i class="bi bi-journal-text" aria-hidden="true"></i> {{ t.l('release texts', 'Release-Texte') }}</span> }
                  @if (startable(r)) { <span class="i-role"><i class="bi bi-play-circle" aria-hidden="true"></i> {{ startable(r) }} {{ t.l('startable', 'startbar') }}</span> }
                </span>
                <small class="i-last">@if (lastUpload(r); as u) { {{ u.ok ? t.l('Last published', 'Zuletzt veröffentlicht') : t.l('Refused', 'Abgelehnt') }}: <span class="a-mono">{{ u.version }}</span> · {{ u.at | date: 'dd.MM. HH:mm' }} }
                  @else { {{ healthLabel(r) }} · <span class="a-mono">{{ r.defaultBranch }}</span> }</small>
              </a>
            </li>
          }
        </ul>
      </section>

      <section class="a-group">
        <h2>{{ t.l('More repositories of', 'Weitere Repositories von') }} {{ s.app.org }} <b class="t-count">{{ s.others().length }}</b></h2>
        <p class="t-quiet">{{ t.l('The app sees them already. Connecting reads their workflows; nothing changes in the repository.', 'Die App sieht sie schon. Verbinden liest ihre Workflows; im Repository ändert sich nichts.') }}</p>
        <ul class="a-list">
          @for (r of shownOthers(); track r.name) {
            <li><span class="a-name"><i class="bi bi-journal-code" aria-hidden="true"></i><span><strong>{{ r.name }}</strong>
              <small>{{ r.description }}@if (r.workflows.length) { · {{ r.workflows.length }} {{ r.workflows.length === 1 ? 'Workflow' : 'Workflows' }} }</small>
              @if (r.hint) { <small class="i-hint"><i class="bi bi-lightbulb" aria-hidden="true"></i> {{ t.t(r.hint) }}</small> }</span></span>
              <button type="button" class="t-btn" [class.t-primary]="!!r.hint" [class.t-second]="!r.hint" (click)="s.connect(r.name)"><i class="bi bi-plug" aria-hidden="true"></i> {{ t.l('Connect', 'Verbinden') }}</button></li>
          } @empty { <li class="t-quiet">{{ t.l('All repositories are connected.', 'Alle Repositories sind verbunden.') }}</li> }
        </ul>
        @if (s.others().length > 4 && !allOthers()) { <button type="button" class="t-btn t-second i-more" (click)="allOthers.set(true)">{{ t.l('Show all', 'Alle zeigen') }} ({{ s.others().length }})</button> }
      </section>

      <section class="a-group">
        <h2>{{ t.l('Activity', 'Aktivität') }}</h2>
        <div class="t-chips">@for (f of filters; track f.id) { <button type="button" class="t-pick" [attr.aria-pressed]="filter() === f.id" (click)="filter.set(f.id)">{{ t.t(f.label) }}</button> }</div>
        <ol class="i-feed">
          @for (a of feed(); track $index) {
            <li [class]="'i-' + a.kind"><i class="bi" [class]="kindIcon(a)" aria-hidden="true"></i>
              <span><span>{{ t.t(a.text) }}</span><small><a class="t-textlink" [routerLink]="['/test/admin/integrations', a.repo]">{{ a.repo }}</a> · {{ a.at | date: 'dd.MM. HH:mm' }}
                @if (a.releaseId) { · <a class="t-textlink" [routerLink]="['/test/team/releases', a.releaseId]">{{ version(a.releaseId) }}</a> }
                @if (a.link) { · <a class="t-textlink" [href]="a.link" target="_blank" rel="noopener">GitHub</a> }</small></span></li>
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
        <a class="t-btn t-second" routerLink="/test/admin/ci">{{ t.l('Manage tokens', 'Schlüssel verwalten') }}</a>
      </details>
    </main>`,
  styleUrl: './integrations.scss',
})
export class AdminIntegrations {
  readonly t = inject(TesterStore); readonly s = inject(IntegrationsStore); readonly r = inject(ReleaseStore);
  readonly allOthers = signal(false);
  readonly filter = signal<'all' | 'problems' | 'published'>('all');
  readonly filters = [
    { id: 'all' as const, label: { en: 'All', de: 'Alle' } },
    { id: 'problems' as const, label: { en: 'Problems', de: 'Probleme' } },
    { id: 'published' as const, label: { en: 'Published', de: 'Veröffentlicht' } },
  ];
  constructor() { void this.r.load(); }

  readonly shownOthers = computed(() => this.allOthers() ? this.s.others() : this.s.others().slice(0, 4));
  readonly feed = computed(() => this.s.activity().filter(a => this.filter() === 'all' || (this.filter() === 'problems' ? a.kind === 'run-failed' || a.kind === 'rejected' : a.kind === 'published')));
  startable(r: Repo): number { return r.workflows.filter(w => w.startable).length; }
  lastUpload(r: Repo) { return r.uploads[0]; }
  healthIcon(r: Repo): string { return { ok: 'bi-check-circle-fill', failed: 'bi-x-octagon-fill', running: 'bi-arrow-repeat', none: 'bi-circle' }[this.s.health(r)]; }
  healthLabel(r: Repo): string {
    return { ok: this.t.l('green', 'grün'), failed: this.t.l('red', 'rot'), running: this.t.l('building', 'baut gerade'), none: this.t.l('no runs yet', 'noch keine Läufe') }[this.s.health(r)];
  }
  kindIcon(a: Activity): string {
    return { 'run-ok': 'bi-check-circle', 'run-failed': 'bi-x-octagon', 'run-started': 'bi-play-circle', published: 'bi-box-arrow-up', rejected: 'bi-shield-x', connected: 'bi-plug' }[a.kind];
  }
  appName(slug: string): string { return this.r.apps().find(a => a.slug === slug)?.name ?? slug; }
  version(id: string): string { return this.r.release(id)?.version ?? 'Release'; }
}
