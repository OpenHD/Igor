import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { markdown } from '../admin/release-store';
import { FlowNav } from './flow-nav';
import { FlowStore, Stage, StageKind, Target, WORKFLOWS, ago } from './flow-store';

/** Like the releases page on GitHub: what is being worked on (each release a target with its stages) above what went out. */
@Component({
  selector: 'app-flow-releases',
  imports: [DatePipe, RouterLink, FlowNav],
  styleUrl: './flow.scss',
  template: `
    <main class="f-page">
      <app-flow-nav view="releases" />
      <header class="f-bar"><span></span>
        <button type="button" class="t-btn t-primary" (click)="planning.set(!planning())" [attr.aria-expanded]="planning()"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('Plan a release', 'Release planen') }}</button></header>
      @if (planning()) {
        <form class="t-card f-start" (submit)="plan($event, v.value, ti.value, br.value, due.value)">
          <label>{{ t.l('Version', 'Version') }}<input #v class="a-mono" [value]="suggest()" required pattern="\\d+\\.\\d+\\.\\d+" />
            <small>{{ t.l('x.y.0: a new release with betas · x.y.z: a bugfix release', 'x.y.0: neues Release mit Betas · x.y.z: Bugfix-Release') }}</small></label>
          <label>{{ t.l('Name (optional)', 'Name (freiwillig)') }}<input #ti placeholder="Condor" /></label>
          <label>{{ t.l('Built from branch', 'Gebaut aus Branch') }}<select #br>@for (b of allBranches; track b) { <option [value]="b">{{ b }}</option> }</select></label>
          <label>{{ t.l('Planned for (optional)', 'Geplant für (freiwillig)') }}<input #due type="date" /></label>
          <p class="t-quiet a-wide">{{ t.l('Planning builds nothing. From now on runs of the branch count towards this release; cut a beta or release candidate when it is ready.',
            'Planen baut nichts. Ab jetzt zählen Läufe des Branches zu diesem Release; eine Beta oder einen Release-Kandidaten schneidet man, wenn es so weit ist.') }}</p>
          <div class="a-buttons a-wide"><button type="button" class="t-btn t-second" (click)="planning.set(false)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Plan', 'Planen') }}</button></div>
        </form>
      }

      <section class="a-group">
        <h2>{{ t.l('Being worked on', 'In Arbeit') }}</h2>
        <ul class="f-targets">
          @for (x of working(); track x.id) {
            <li [class.f-planned]="x.state === 'planned'">
              <header>
                <a [routerLink]="['/test/team/next/r', x.id]"><strong>{{ x.version }}@if (x.title) { <span> {{ x.title }}</span> }</strong></a>
                @if (x.fix) { <span class="t-tag">{{ t.l('bugfix', 'Bugfix') }}</span> }
                @if (x.state === 'planned') { <span class="t-tag a-draft">{{ t.l('planned', 'geplant') }}</span> }
                <small class="a-mono">{{ x.branch }}</small>
                @if (x.due) { <small class="f-due"><i class="bi bi-calendar-event" aria-hidden="true"></i> {{ x.due | date: 'dd.MM.yyyy' }}</small> }
              </header>
              <ol class="f-ladder" [attr.aria-label]="t.l('Stages', 'Stufen')">
                <li class="on"><span>{{ t.l('Development', 'Entwicklung') }}</span></li>
                @for (s of f.stagesOf(x.id); track s.id) {
                  <li [class]="'on f-s-' + s.state"><a [routerLink]="['/test/team/next/r', x.id]" [queryParams]="{ stage: s.id }">{{ short(s) }}</a></li>
                }
                @for (k of ahead(x); track k) { <li class="f-ahead"><span>{{ kindName(k) }}</span></li> }
              </ol>
              <p class="f-facts">
                @if (latestRun(x); as r) { <a class="t-textlink" routerLink="/test/team/next/runs"><i class="bi" [class]="r.status === 'ok' ? 'bi-check-circle-fill f-green' : r.status === 'failed' ? 'bi-x-circle-fill f-red' : 'bi-arrow-repeat f-amber'" aria-hidden="true"></i> {{ t.l('run', 'Lauf') }} #{{ r.number }} {{ ago(r.at) }}</a> · {{ runsOf(x) }} {{ t.l('runs', 'Läufe') }} }
                @else { {{ t.l('no runs yet', 'noch keine Läufe') }} }
                · <a class="t-textlink" routerLink="/test/team/problems"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ x.problems.open }} {{ t.l('open', 'offen') }}@if (x.problems.blocking) { , <b class="f-red">{{ x.problems.blocking }} {{ t.l('blocking', 'blockierend') }}</b> }</a>
              </p>
              <div class="a-buttons f-left">
                <a class="t-btn t-primary" [routerLink]="['/test/team/next/r', x.id]" [queryParams]="{ cut: f.nextKind(x) }"><i class="bi" [class]="f.nextKind(x) === 'final' ? 'bi-rocket-takeoff' : 'bi-scissors'" aria-hidden="true"></i> {{ cutLabel(f.nextKind(x), x) }}</a>
                <a class="t-btn t-second" [routerLink]="['/test/team/next/r', x.id]">{{ t.l('Open', 'Öffnen') }}</a>
              </div>
            </li>
          }
        </ul>
      </section>

      <section class="a-group">
        <h2>{{ t.l('Released', 'Veröffentlicht') }}</h2>
        <div class="t-chips" role="group">@for (o of filters; track o.id) { <button type="button" class="t-pick" [attr.aria-pressed]="filter() === o.id" (click)="filter.set(o.id)">{{ t.t(o.label) }}</button> }</div>
        <ol class="f-timeline">
          @for (s of published(); track s.id) {
            <li [class.f-withdrawn]="s.state === 'withdrawn'">
              <aside><time>{{ s.at | date: 'dd.MM.yyyy' }}</time><span class="a-mono"><i class="bi bi-tag" aria-hidden="true"></i> {{ s.version }}</span><span class="a-mono"><i class="bi bi-git" aria-hidden="true"></i> {{ s.commit }}</span></aside>
              <article class="t-card">
                <header><a [routerLink]="['/test/team/next/r', s.target]" [queryParams]="{ stage: s.id }"><strong>{{ title(s) }}</strong></a>
                  @if (s.id === latest()?.id) { <span class="f-badge f-latest">Latest</span> }
                  @else if (s.state === 'withdrawn') { <span class="f-badge f-gone">{{ t.l('withdrawn', 'zurückgezogen') }}</span> }
                  @else if (s.kind !== 'final') { <span class="f-badge f-pre">Pre-release</span> }</header>
                <div class="a-md f-notes" [innerHTML]="md(s.notes)"></div>
                <details><summary>{{ files(s) }} {{ t.l('files', 'Dateien') }} · {{ s.kind === 'final' ? t.l('for everyone', 'für alle') : t.l('for testers', 'für Tester') }}</summary>
                  <ul class="f-files">@for (x of f.run(s.run)?.files ?? []; track x.file) { <li class="a-mono">{{ x.file }}</li> }</ul></details>
              </article>
            </li>
          } @empty { <li class="t-quiet">{{ t.l('Nothing yet.', 'Noch nichts.') }}</li> }
        </ol>
      </section>
    </main>`,
})
export class FlowReleases {
  readonly t = inject(TesterStore); readonly f = inject(FlowStore);
  private readonly router = inject(Router);
  readonly planning = signal(false);
  readonly allBranches = [...new Set(WORKFLOWS.flatMap(w => w.branches))];
  readonly filters = [{ id: 'all', label: { en: 'All', de: 'Alle' } }, { id: 'final', label: { en: 'Final', de: 'Finale' } }, { id: 'pre', label: { en: 'Pre-releases', de: 'Vorabversionen' } }];
  readonly filter = signal('all');
  readonly working = computed(() => this.f.targets().filter(x => x.state !== 'released')
    .sort((a, b) => (a.state === 'planned' ? 1 : 0) - (b.state === 'planned' ? 1 : 0) || b.version.localeCompare(a.version, undefined, { numeric: true })));
  readonly published = computed(() => this.f.stages().filter(s => s.state !== 'building' && (this.filter() === 'all' || (this.filter() === 'final') === (s.kind === 'final')))
    .sort((a, b) => b.at - a.at));
  readonly latest = computed(() => this.f.stages().filter(s => s.kind === 'final' && s.state === 'out').sort((a, b) => b.at - a.at)[0]);
  readonly suggest = computed(() => {
    const top = this.f.targets().map(x => x.version.split('.').map(Number)).sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
    return top ? `${top[0]}.${top[1] + 1}.0` : '1.0.0';
  });

  short(s: Stage): string { return s.kind === 'final' ? this.t.l('Final', 'Final') : `${s.kind === 'rc' ? 'RC' : 'Beta'} ${s.n}`; }
  kindName(k: StageKind): string { return { beta: 'Beta', rc: 'RC', final: 'Final' }[k]; }
  /** Stages still to come, shown greyed */
  ahead(x: Target): StageKind[] {
    const have = this.f.stagesOf(x.id), last = have[have.length - 1];
    const all: StageKind[] = x.fix ? ['rc', 'final'] : ['beta', 'rc', 'final'];
    const rank = { beta: 0, rc: 1, final: 2 };
    return all.filter(k => !last || rank[k] > rank[last.kind]);
  }
  cutLabel(k: StageKind, x: Target): string {
    const v = this.f.nextVersion(x, k);
    return k === 'final' ? this.t.l(`Release ${v}`, `${v} veröffentlichen`) : this.t.l(`Cut ${v}`, `${v} schneiden`);
  }
  latestRun(x: Target) { return [...this.f.runs()].sort((a, b) => b.at - a.at).find(r => !r.stage && this.f.targetOf(r).target?.id === x.id); }
  runsOf(x: Target): number { return this.f.runs().filter(r => !r.stage && this.f.targetOf(r).target?.id === x.id).length; }
  title(s: Stage): string {
    const x = this.f.target(s.target);
    return s.kind === 'final' ? `${s.version}${x?.title ? ' – ' + x.title : ''}` : `${x?.title || x?.version} ${this.short(s)}`;
  }
  files(s: Stage): number { return this.f.run(s.run)?.files.length ?? 0; }
  md(text: string): string { return markdown(text); }
  ago(at: number): string { return ago(at, Date.now(), this.t.s().lang === 'de'); }
  plan(e: Event, version: string, title: string, branch: string, due: string): void {
    e.preventDefault(); const x = this.f.plan(version.trim(), title.trim(), branch, due); this.planning.set(false);
    void this.router.navigate(['/test/team/next/r', x.id]);
  }
}
