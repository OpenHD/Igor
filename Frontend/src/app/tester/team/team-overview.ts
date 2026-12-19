import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AdminStore } from '../admin/admin-store';
import { IMAGES, Release, ReleaseStore, Run, productOf, runState } from '../admin/release-store';
import { LIVE } from '../tester-live';
import { FlowStore } from '../flow/flow-store';
import { TesterStore } from '../tester-store';
import { ModuleOff, ModuleStore } from '../modules';

interface WorkItem { id: string; link: string[]; query?: Record<string, string>; name: string; line: string; stage: string; gate: string; gateQuery?: Record<string, string>; }

/** The situation at a glance: what blocks, what is with testers, what is building, what testers were asked. Every line leads to its page. */
@Component({
  selector: 'app-team-overview',
  imports: [DatePipe, RouterLink, ModuleOff],
  template: `
    <main class="w-overview">
      <div class="w-nums">
        @if (m.tester()) {
          <a routerLink="/test/team/problems"><strong>{{ todo() }}</strong>{{ t.l('problems to look at', 'Probleme anzusehen') }}</a>
          <a routerLink="/test/team/problems" [queryParams]="{ view: 'blocks' }"><strong>{{ blockers().length }}</strong>{{ t.l('block a release', 'blockieren ein Release') }}</a>
        }
        @if (admin()) {
          <a routerLink="/test/team/releases"><strong>{{ inWork().length }}</strong>{{ t.l('releases in the works', 'Releases in Arbeit') }}</a>
          <a routerLink="/test/admin/integrations"><strong>{{ running().length }}</strong>{{ t.l('builds running', 'Builds laufen') }}</a>
        }
        @if (m.tester()) { <a routerLink="/test/team/tests"><strong>{{ t.tasks().length }}</strong>{{ t.l('open requests', 'offene Aufträge') }}</a> }
      </div>

      @if (admin()) {
        <section class="t-card w-panel n-release">
          <h2><i class="bi bi-box-seam" aria-hidden="true"></i> {{ t.l('Releases in the works', 'Releases in Arbeit') }} <a routerLink="/test/team/releases">{{ t.l('All', 'Alle') }} →</a></h2>
          @if (r.error() && !r.releases().length) { <p class="t-error" role="alert">{{ r.error() }} <button type="button" class="t-btn t-second" (click)="r.load()">{{ t.l('Try again', 'Nochmal versuchen') }}</button></p> }
          <ul>@for (x of working(); track x.id) {
            <li><a [routerLink]="x.link" [queryParams]="x.query"><strong>{{ x.name }}</strong>
              <small>{{ x.stage }}@if (x.line) { · {{ x.line }} }</small></a>
              @if (x.gate) { <a class="w-chip" [routerLink]="x.link" [queryParams]="x.gateQuery" [title]="t.l('devices confirmed', 'Geräte bestätigt')"><i class="bi bi-shield-check" aria-hidden="true"></i> {{ x.gate }}</a> }</li>
          } @empty { @if (r.loaded()) { <li class="w-empty">{{ t.l('Nothing planned.', 'Nichts geplant.') }} <a class="t-textlink" routerLink="/test/team/releases" [queryParams]="{ plan: '1' }">{{ t.l('Plan a release', 'Release planen') }}</a></li> } }</ul>
        </section>
      }

      @if (m.tester()) {
      <section class="t-card w-panel n-problems">
        <h2><i class="bi bi-exclamation-octagon" aria-hidden="true"></i> {{ t.l('Blocks a release', 'Blockiert ein Release') }} <a routerLink="/test/team/problems">{{ t.l('All problems', 'Alle Probleme') }} →</a></h2>
        <ul>@for (p of blockers(); track p.id) {
          <li><a [routerLink]="['/test/team/problems', p.id]"><strong>{{ t.t(p.text) }}</strong><small>{{ p.devices.join(', ') }}</small></a></li>
        } @empty { <li class="w-empty">{{ t.l('Nothing blocks.', 'Nichts blockiert.') }}</li> }</ul>
      </section>
      }

      @if (admin()) {
        <section class="t-card w-panel n-settings">
          <h2><i class="bi bi-hammer" aria-hidden="true"></i> {{ t.l('Latest builds', 'Letzte Builds') }} <a routerLink="/test/admin/integrations">{{ t.l('Integrations', 'Integrationen') }} →</a></h2>
          <ul>@for (run of runs(); track run.id) {
            <li><span><strong><i class="bi {{ runIcon(run) }}" aria-hidden="true"></i> {{ run.title }}</strong><small>{{ run.workflow }} · {{ run.branch }} · {{ run.createdAt | date: 'yyyy-MM-dd HH:mm' }}</small></span>
              @if (releaseOf(run); as x) { <a class="w-chip" [routerLink]="['/test/team/releases', x.id]" [queryParams]="{ tab: 'builds' }">{{ x.version }}</a> }</li>
          } @empty { <li class="w-empty">{{ t.l('No builds yet.', 'Noch keine Builds.') }}</li> }</ul>
        </section>
      }

      @if (m.tester()) {
      <section class="t-card w-panel n-hangar">
        <h2><i class="bi bi-crosshair" aria-hidden="true"></i> {{ t.l('Asked of testers', 'Von Testern erbeten') }} <a routerLink="/test/team/tests">{{ t.l('Requests', 'Aufträge') }} →</a></h2>
        <ul>@for (k of t.tasks().slice(0, 5); track k.id) {
          <li><a routerLink="/test/team/tests"><strong>{{ t.t(k.text) }}</strong><small>{{ k.devices.join(', ') }} · {{ t.versionName(k.version) }}</small></a></li>
        } @empty { <li class="w-empty">{{ t.l('Nothing asked right now.', 'Gerade nichts erbeten.') }}</li> }</ul>
      </section>
      } @else { <app-module-off [what]="t.l('Problems, requests and what testers confirmed come from the module', 'Probleme, Aufträge und was Tester bestätigt haben, kommen vom Modul')" /> }
    </main>`,
})
export class TeamOverview {
  readonly t = inject(TesterStore);
  readonly m = inject(ModuleStore);
  readonly r = inject(ReleaseStore);
  private readonly a = inject(AdminStore);
  readonly admin = computed(() => !LIVE || this.a.signedIn());
  private readonly f = inject(FlowStore);
  constructor() { if (this.admin()) { void this.r.load(); void this.f.load(); } }

  readonly todo = computed(() => this.t.all().filter(p => this.t.queue(p) === 'todo').length);
  readonly blockers = computed(() => this.t.all().filter(p => p.block && this.t.queue(p) !== 'done'));
  /** Images: releases not out yet, with their stage; then apps: versions planned or with testers */
  readonly inWork = computed<WorkItem[]>(() => [
    ...this.f.targets().filter(x => x.state !== 'released')
      .sort((a, b) => Number(a.state === 'planned') - Number(b.state === 'planned') || a.version.localeCompare(b.version, undefined, { numeric: true }))
      .map(x => {
        const ss = this.f.stagesOf(x.id).filter(s => s.state !== 'withdrawn'), last = ss.at(-1), testing = ss.filter(s => s.state === 'testing').at(-1);
        const rows = testing && this.m.tester() ? this.f.confirmations(testing) : [];
        const l = this.t.l.bind(this.t);
        return { id: x.id, link: ['/test/team/targets', x.id], name: `${x.version}${x.title ? ' – ' + x.title : ''}`, line: this.f.line(x.line).name,
          stage: !last ? (x.state === 'planned' ? l('planned', 'geplant') : l('in development', 'in Entwicklung'))
            : last.state === 'building' ? `${last.version} ${l('being built', 'wird gebaut')}` : `${last.version} ${this.m.tester() ? l('with testers', 'bei Testern') : l('in testing', 'im Testing')}`,
          gate: rows.length ? `${rows.filter(c => this.f.confirmed(c)).length}/${rows.length}` : '', gateQuery: testing ? { stage: testing.id } : undefined };
      }),
    ...this.r.releases().filter(x => productOf(x) !== IMAGES && (x.channel === 'TESTING' || (x.status === 'DRAFT' && x.channel !== 'NIGHTLY')))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(x => ({ id: x.id, link: ['/test/team/releases', x.id], name: this.name(x), line: this.lineName(x), stage: this.stage(x), gate: '' })),
  ]);
  /** The first of them, for the panel; the number above counts all */
  readonly working = computed(() => this.inWork().slice(0, 6));
  readonly running = computed(() => this.r.runs().filter(x => ['running', 'waiting'].includes(runState(x))));
  readonly runs = computed(() => [...this.r.runs()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5));

  name(x: Release): string { const p = this.r.product(productOf(x)); return `${p.slug === IMAGES ? '' : p.name + ' '}${x.version}${x.title ? ' – ' + x.title : ''}`; }
  lineName(x: Release): string { return this.r.line(productOf(x), x.line)?.name ?? ''; }
  stage(x: Release): string {
    if (x.status === 'DRAFT') {
      const runs = this.r.runsOf(x.id).map(runState);
      if (runs.some(s => s === 'running' || s === 'waiting')) return this.t.l('building', 'wird gebaut');
      if (x.files.length) return this.m.tester() ? this.t.l('built, not with testers yet', 'gebaut, noch nicht bei Testern') : this.t.l('built, not published yet', 'gebaut, noch nicht veröffentlicht');
      if (runs.some(s => s === 'failed')) return this.t.l('build failed', 'Build fehlgeschlagen');
      return this.t.l('planned, nothing built yet', 'geplant, noch nichts gebaut');
    }
    return this.m.tester() ? this.t.l('with testers', 'bei Testern') : this.t.l('in testing', 'im Testing');
  }
  releaseOf(run: Run): Release | undefined { return run.releaseId ? this.r.release(run.releaseId) : undefined; }
  runIcon(run: Run): string { return { running: 'bi-arrow-repeat', waiting: 'bi-hourglass', ok: 'bi-check-circle', failed: 'bi-x-octagon', cancelled: 'bi-slash-circle' }[runState(run)]; }
}
