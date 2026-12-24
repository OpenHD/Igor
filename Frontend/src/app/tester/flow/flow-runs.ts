import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IMAGES } from '../admin/release-store';
import { TesterStore } from '../tester-store';
import { FlowNav } from './flow-nav';
import { DEVICE_NAMES, FlowStore, Keep, Run, StageKind, Target, ago, gb } from './flow-store';

/** Builds that make something people get, each with its release; checks and pull requests only when asked for. */
@Component({
  selector: 'app-flow-runs',
  imports: [RouterLink, FlowNav],
  styleUrl: './flow.scss',
  template: `
    <main class="f-page">
      <app-flow-nav view="runs" [product]="product()" />
      @if (f.error()) { <p class="t-card t-no" role="alert">{{ f.error() }}</p> }
      <header class="f-bar">
        <p class="t-quiet f-sum"><i class="bi bi-hourglass-split" aria-hidden="true"></i> {{ summary() }}
          <a class="t-textlink" routerLink="/test/admin/retention/builds">{{ t.l('Change', 'Ändern') }}</a></p>
        @if (images()) { <button type="button" class="t-btn t-primary" (click)="starting.set(!starting())" [attr.aria-expanded]="starting()"><i class="bi bi-play-fill" aria-hidden="true"></i> {{ t.l('Start a build', 'Build starten') }}</button> }
      </header>
      @if (images() && starting()) {
        <form class="t-card f-start" (submit)="start($event, wf.value, br.value)">
          <label>Workflow<select #wf (change)="pickWf($any($event.target).value)">@for (w of f.workflows(); track w.id) { <option [value]="w.id">{{ w.name }} · {{ w.repo }}</option> }</select></label>
          <label>Branch<select #br>@for (b of startBranches(); track b) { <option [value]="b">{{ b }}</option> }</select></label>
          <p class="t-quiet a-wide">{{ t.l('An ordinary build with a dev version. Betas, release candidates and final versions are built on the page of their release.',
            'Ein normaler Build mit Dev-Version. Betas, Release-Kandidaten und finale Versionen baut man auf der Seite ihres Releases.') }}</p>
          <div class="a-buttons a-wide"><button type="button" class="t-btn t-second" (click)="starting.set(false)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Run', 'Starten') }}</button></div>
        </form>
      }

      <div class="f-runlayout">
      <aside class="f-side" [class.open]="filtersOpen()">
      <button type="button" class="t-btn t-second f-filtertoggle" (click)="filtersOpen.set(!filtersOpen())" [attr.aria-expanded]="filtersOpen()"><i class="bi bi-funnel" aria-hidden="true"></i> {{ t.l('Filter', 'Filter') }}@if (filtered()) { <b class="t-count">{{ filtered() }}</b> }</button>
      <div class="f-filters">
        @if (wfNames().length > 1) { <label>Workflow<select (change)="wfFilter.set($any($event.target).value)"><option value="">{{ t.l('all', 'alle') }}</option>@for (w of wfNames(); track w) { <option [value]="w" [selected]="w === wfFilter()">{{ w }}</option> }</select></label> }
        <label>Branch<select (change)="branchFilter.set($any($event.target).value)"><option value="">{{ t.l('all', 'alle') }}</option>@for (b of branches(); track b) { <option [value]="b" [selected]="b === branchFilter()">{{ b }}</option> }</select></label>
        <label>Status<select (change)="statusFilter.set($any($event.target).value)"><option value="">{{ t.l('all', 'alle') }}</option>
          <option value="ok">{{ t.l('succeeded', 'erfolgreich') }}</option><option value="failed">{{ t.l('failed', 'fehlgeschlagen') }}</option><option value="running">{{ t.l('running', 'läuft') }}</option><option value="tonight">{{ t.l('deleted tonight', 'heute Nacht gelöscht') }}</option></select></label>
        @if (images() && f.live) { <label class="a-switch f-checks"><input type="checkbox" role="switch" [checked]="f.checks()" (change)="f.showChecks($any($event.target).checked)" /> {{ t.l('Also checks and pull requests', 'Auch Prüfläufe und Pull Requests') }}</label> }
      </div>

      </aside>
      <div class="f-list">
      <div class="f-countbar"><p class="t-quiet f-count">{{ shown().length }} {{ t.l('builds', 'Builds') }}</p>
        @if (images()) { <div class="t-tabs" role="group" [attr.aria-label]="t.l('Group by', 'Gruppieren nach')">
          @for (m of modes; track m.id) { <button type="button" [attr.aria-pressed]="mode() === m.id" (click)="picked.set(m.id)">{{ t.t(m.label) }}</button> }</div> }</div>
      @for (g of groups(); track g.key) {
      <section class="f-rungroup">
        @if (mode() !== 'none') {
          <button type="button" class="f-grouphead" (click)="fold(g.key)" [attr.aria-expanded]="!folded().has(g.key)">
            <i class="bi" [class]="folded().has(g.key) ? 'bi-chevron-right' : 'bi-chevron-down'" aria-hidden="true"></i>
            <strong>{{ g.label }}</strong>@if (g.sub) { <small>{{ g.sub }}</small> }
            <span class="f-groupcount">@if (g.busy) { <span class="f-amber"><i class="bi bi-arrow-repeat" aria-hidden="true"></i> {{ g.busy }}</span> }
              <span class="f-green"><i class="bi bi-check-circle-fill" aria-hidden="true"></i> {{ g.ok }}</span>@if (g.failed) { <span class="f-red"><i class="bi bi-x-circle-fill" aria-hidden="true"></i> {{ g.failed }}</span> }
              @if (g.gone) { <span class="f-red">{{ g.gone }} {{ t.l('go tonight', 'gehen heute Nacht') }}</span> }</span>
          </button>
        }
        @if (!folded().has(g.key)) {
      <ul class="f-runs">
        @for (r of g.runs.slice(0, allOf(g) ? undefined : 5); track r.id) {
          <li [class]="'f-' + r.status" [class.f-gone]="keepOf(r).why === 'tonight'">
            <button type="button" class="f-row" (click)="toggle(r.id)" [attr.aria-expanded]="open() === r.id">
              <i class="bi f-state" [class]="icon(r)" aria-hidden="true"></i>
              <span class="f-main"><strong>{{ r.version || r.title }}</strong>
                <small>@if (r.version) { {{ r.title }} · } {{ r.workflow }}@if (r.number) { #{{ r.number }} }@if (r.commit) { · <span class="a-mono">{{ r.commit }}</span> } · {{ trigger(r) }}</small></span>
              <span class="f-meta"><span class="f-target">@if (f.targetOf(r); as a) { @if (a.target && (mode() !== 'release' || a.how === 'stage' || a.how === 'hand')) { <span class="f-chip" [class.f-chip-stage]="a.how === 'stage'" [title]="how(a.how, r)"><i class="bi" [class]="a.how === 'stage' ? 'bi-tag-fill' : 'bi-bullseye'" aria-hidden="true"></i> {{ r.stage ? r.version : a.target.version }}</span> } @else if (images() && !a.target && mode() !== 'release') { <span class="f-chip f-none" [title]="how('none', r)">{{ t.l('no release', 'kein Release') }}</span> } }</span>
              <span class="a-mono f-branch">{{ r.branch }}</span>
              <span class="f-when"><span>{{ ago(r.at) }}</span><small>{{ r.status === 'running' || r.status === 'queued' ? t.l('running', 'läuft') : r.minutes + ' min' }}</small></span>
              <span class="f-keep" [class]="'f-k-' + keepOf(r).why">{{ keepLabel(keepOf(r)) }}</span></span>
            </button>
            @if (open() === r.id) {
              <div class="f-detail">
                <dl>
                  @if (r.version) { <div><dt>{{ t.l('Version', 'Version') }}</dt><dd class="a-mono">{{ r.version }}</dd></div> }
                  @if (images()) { <div><dt>{{ t.l('Belongs to', 'Gehört zu') }}</dt><dd>@if (f.targetOf(r).target; as x) { <a class="t-textlink" [routerLink]="['/test/team/targets', x.id]">{{ x.version }}@if (x.title) { – {{ x.title }} }</a> } @else { – } <small>{{ how(f.targetOf(r).how, r) }}</small></dd></div> }
                  @if (f.devRun().get(r.branch)?.id === r.id) { <div><dt>{{ t.l('Testers', 'Tester') }}</dt><dd><i class="bi bi-broadcast" aria-hidden="true"></i> {{ t.l('Testers on “development” get this build', 'Tester auf „Entwicklung“ bekommen diesen Build') }}</dd></div> }
                  @if (r.failedJob) { <div><dt>{{ t.l('Failed', 'Fehlgeschlagen') }}</dt><dd class="f-red">{{ r.failedJob }}</dd></div> }
                </dl>
                @if (r.files.length) {
                  <ul class="f-files">@for (x of r.files; track x.file) { <li><i class="bi bi-file-earmark-zip" aria-hidden="true"></i> <span>{{ deviceName(x.device) }}</span> <small class="a-mono">{{ x.file }} · {{ gb(x.size) }}</small></li> }</ul>
                }
                <div class="a-buttons f-left">
                  @if (images() && !r.check && !r.stage && r.status === 'ok' && f.targetOf(r).target; as x) { @if (x.state !== 'released') { <a class="t-btn t-primary" [routerLink]="['/test/team/targets', x.id]" [queryParams]="{ cut: kindFor(x, r), from: r.id }"><i class="bi bi-people" aria-hidden="true"></i> {{ t.l('Build', 'Baue') }} {{ f.nextVersion(x, kindFor(x, r), r) }} {{ t.l('for testers from it', 'daraus für Tester') }}</a> } }
                  @if (!r.stage && r.files.length) { <button type="button" class="t-btn t-second" (click)="pin(r)"><i class="bi" [class]="r.pinned ? 'bi-pin-angle-fill' : 'bi-pin-angle'" aria-hidden="true"></i> {{ r.pinned ? t.l('Unpin', 'Nicht mehr anheften') : t.l('Pin: keep it', 'Anheften: behalten') }}</button>
                    @if (images()) { <label class="f-move">{{ t.l('Move to', 'Zuordnen zu') }}<select (change)="move(r, $any($event.target).value)">
                      <option value="" [selected]="!r.target">{{ t.l('automatic', 'automatisch') }}</option>
                      @for (x of f.targets(); track x.id) { @if (x.state !== 'released') { <option [value]="x.id" [selected]="r.target === x.id">{{ x.version }}</option> } }</select></label> } }
                  @if (githubOf(r); as url) { <a class="t-btn t-second" [href]="url" target="_blank" rel="noopener">GitHub <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a> }
                </div>
              </div>
            }
          </li>
        }
      </ul>
      @if (g.runs.length > 5 && !allOf(g)) { <button type="button" class="t-textlink f-more" (click)="showMore(g.key)">{{ g.runs.length - 5 }} {{ t.l('more', 'weitere') }}</button> }
        }
      </section>
      } @empty { <p class="t-quiet f-empty">{{ t.l('No build fits.', 'Kein Build passt.') }}</p> }
      </div></div>
    </main>`,
})
export class FlowRuns {
  readonly t = inject(TesterStore); readonly f = inject(FlowStore);
  readonly gb = gb;
  readonly startWf = signal('');
  readonly startBranches = computed(() => { const all = this.f.workflows(); return (all.find(w => w.id === this.startWf()) ?? all[0])?.branches ?? []; });
  /** The product chosen above; the images unless the address says otherwise */
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  readonly product = computed(() => this.query()?.get('product') || IMAGES);
  readonly images = computed(() => this.product() === IMAGES);
  /** Another product closes the form */
  readonly starting = linkedSignal({ source: this.product, computation: () => false });
  private readonly own = computed(() => this.f.runs().filter(r => (r.product ?? IMAGES) === this.product() && (this.f.checks() || !r.check)));
  /** Testers get betas and candidates from it; the final version is made from a candidate only */
  kindFor(x: Target, r: Run): StageKind { const k = r.names?.base === x.version ? r.names.kind : this.f.nextKind(x); return k === 'final' ? 'rc' : k; }
  readonly wfNames = computed(() => [...new Set(this.own().map(r => r.workflow))].sort());
  readonly branches = computed(() => [...new Set(this.own().map(r => r.branch))].sort());
  // A choice that is no longer offered (other product, checks left out) no longer filters
  readonly wfFilter = this.choice(this.wfNames); readonly branchFilter = this.choice(this.branches); readonly statusFilter = signal('');
  private choice(offered: () => string[]) {
    return linkedSignal<string[], string>({ source: offered, computation: (now, before) => before && now.includes(before.value) ? before.value : '' });
  }
  /** The build a link led here for; it may be further down than the first five */
  private readonly asked = computed(() => this.query()?.get('open') ?? '');
  readonly open = linkedSignal(() => this.asked());
  allOf(g: { key: string; runs: Run[] }): boolean { return this.mode() === 'none' || this.more().has(g.key) || (!!this.asked() && g.runs.findIndex(r => r.id === this.asked()) >= 5); }
  readonly filtersOpen = signal(false);
  /** Filters in use, shown on the folded filter button */
  readonly filtered = computed(() => [this.wfFilter(), this.branchFilter(), this.statusFilter()].filter(Boolean).length);
  readonly shown = computed(() => this.own().filter(r =>
    (!this.wfFilter() || r.workflow === this.wfFilter()) && (!this.branchFilter() || r.branch === this.branchFilter()) &&
    (!this.statusFilter() || (this.statusFilter() === 'tonight' ? this.f.keep().get(r.id)?.why === 'tonight' : this.statusFilter() === 'running' ? r.status === 'running' || r.status === 'queued' : r.status === this.statusFilter()))
  ).sort((a, b) => b.at - a.at));
  readonly modes = [{ id: 'release', label: { en: 'Release', de: 'Release' } }, { id: 'branch', label: { en: 'Branch', de: 'Branch' } }, { id: 'none', label: { en: 'None', de: 'Keine' } }] as const;
  readonly picked = signal<'release' | 'branch' | 'none'>('release');
  /** Apps have no releases to group by */
  readonly mode = computed(() => this.images() ? this.picked() : 'none');
  /** A link to a build unfolds the groups, it may be in one of them */
  readonly folded = linkedSignal({ source: this.asked, computation: () => new Set<string>() }); readonly more = signal(new Set<string>());
  fold(key: string): void { this.folded.update(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; }); }
  showMore(key: string): void { this.more.update(s => new Set([...s, key])); }
  /** By release (open ones first, then those out, then runs without a release), by branch, or not at all */
  readonly groups = computed(() => {
    const runs = this.shown(), mode = this.mode();
    if (mode === 'none') return runs.length ? [this.group('all', '', '', runs)] : [];
    const map = new Map<string, Run[]>();
    for (const r of runs) { const k = mode === 'branch' ? r.branch : this.f.targetOf(r).target?.id ?? ''; map.set(k, [...(map.get(k) ?? []), r]); }
    const order = (k: string) => { if (mode === 'branch') return 0; const x = this.f.target(k); return !x ? 3 : x.state === 'development' ? 0 : x.state === 'planned' ? 1 : 2; };
    return [...map].sort((a, b) => order(a[0]) - order(b[0]) || b[1][0].at - a[1][0].at).map(([k, list]) => {
      if (mode === 'branch') { const x = list.map(r => this.f.targetOf(r).target).find(Boolean); return this.group('b-' + k, k, x ? '→ ' + x.version : '', list); }
      const x = this.f.target(k);
      return this.group('t-' + k, x ? `${x.version}${x.title ? ' – ' + x.title : ''}` : this.t.l('Without release', 'Ohne Release'),
        x ? `${this.f.line(x.line).name} · ${x.branch}${x.state === 'released' ? ' · ' + this.t.l('out', 'draußen') : ''}` : this.t.l('from branches no release is worked on', 'aus Branches, von denen an keinem Release gearbeitet wird'), list);
    });
  });
  private group(key: string, label: string, sub: string, runs: Run[]) {
    return { key, label, sub, runs, ok: runs.filter(r => r.status === 'ok').length, failed: runs.filter(r => r.status === 'failed').length,
      busy: runs.filter(r => r.status === 'running' || r.status === 'queued').length, gone: runs.filter(r => this.f.keep().get(r.id)?.why === 'tonight').length };
  }
  readonly summary = computed(() => {
    if (!this.f.rules().some(r => r.enabled)) return this.t.l('No retention rules: builds stay until someone deletes them.', 'Keine Aufbewahrungsregeln: Builds bleiben, bis sie jemand löscht.');
    const rules = this.f.rules().filter(r => r.enabled).map(r => `${r.branch === '*' ? this.t.l('other branches', 'andere Branches') : r.branch}: ${this.t.l('newest', 'neueste')} ${r.keepCount}${r.keepDays ? ` + ${r.keepDays} ${this.t.l('days', 'Tage')}` : ''}`);
    const gone = this.f.goingTonight().length;
    return `${this.t.l('Kept', 'Behalten')}: ${rules.join(' · ')} · ${this.t.l('betas, candidates, releases and pinned ones always', 'Betas, Kandidaten, Releases und Angeheftete immer')}${gone ? ` · ${gone} ${this.t.l('go tonight', 'gehen heute Nacht')}` : ''}.`;
  });

  pickWf(id: string): void { this.startWf.set(id); }
  async start(e: Event, wf: string, branch: string): Promise<void> { e.preventDefault(); if (await this.f.start(wf, branch)) this.starting.set(false); }
  githubOf(r: Run): string { return r.url ?? (r.repo ? `https://github.com/${r.repo}/actions` : ''); }
  toggle(id: string): void { this.open.set(this.open() === id ? '' : id); }
  move(r: Run, id: string): void { void this.f.move(r, id || null); }
  keepOf(r: Run): Keep { return this.f.keep().get(r.id) ?? { why: 'newest', n: Infinity }; }
  ago(at: number): string { return ago(at, Date.now(), this.t.s().lang === 'de'); }
  deviceName(d: string): string { return DEVICE_NAMES[d] ?? d; }
  icon(r: Run): string { return { ok: 'bi-check-circle-fill', failed: 'bi-x-circle-fill', running: 'bi-arrow-repeat', queued: 'bi-hourglass', cancelled: 'bi-slash-circle' }[r.status]; }
  pin(r: Run): void { void this.f.pin(r); }
  trigger(r: Run): string {
    if (r.trigger === 'upload') return this.t.l('uploaded', 'hochgeladen');
    return { push: this.t.l('pushed by', 'Push von'), manual: this.t.l('started by', 'gestartet von'), igor: this.t.l('started in Igor by', 'in Igor gestartet von'), pr: this.t.l('pull request by', 'Pull Request von') }[r.trigger] + ' ' + r.actor;
  }
  how(how: string, r: Run): string {
    return {
      stage: this.t.l('Started by Igor for exactly this version.', 'Von Igor für genau diese Version gestartet.'),
      hand: this.t.l('Moved here by hand.', 'Von Hand hierher verschoben.'),
      name: this.t.l(`Its title says ${r.names?.label}; started on GitHub, not by Igor.`, `Sein Titel sagt ${r.names?.label}; auf GitHub gestartet, nicht von Igor.`),
      branch: this.t.l(`Branch ${r.branch}: the release worked on from it at that time.`, `Branch ${r.branch}: das Release, an dem dort zu der Zeit gearbeitet wurde.`),
      base: this.t.l(`Feature branch: its pull request goes into ${r.base}.`, `Feature-Branch: sein Pull Request geht nach ${r.base}.`),
      none: this.t.l('No release is worked on from this branch. Retention decides how long it stays.', 'Von diesem Branch wird an keinem Release gearbeitet. Wie lange er bleibt, entscheidet die Aufbewahrung.'),
    }[how] ?? '';
  }
  keepLabel(k: Keep): string {
    switch (k.why) {
      case 'stage': return this.t.l('in', 'in') + ' ' + k.stage;
      case 'pinned': return this.t.l('pinned', 'angeheftet');
      case 'newest': return k.n === Infinity ? this.t.l('kept', 'behalten') : this.t.l(`newest ${k.n}`, `neueste ${k.n}`);
      case 'young': return this.t.l('until', 'bis') + ' ' + new Date(k.until).toISOString().slice(5, 10).split('-').reverse().join('.') + '.';
      case 'running': return '';
      case 'tonight': return this.t.l('goes tonight', 'geht heute Nacht');
      case 'removed': return this.t.l('removed', 'entfernt');
      // Built, but nothing of it is in Igor
      case 'nothing': return this.t.l('not in Igor', 'nicht in Igor');
    }
  }
}
