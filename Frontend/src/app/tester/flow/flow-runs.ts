import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { FlowNav } from './flow-nav';
import { DEVICE_NAMES, FlowStore, Keep, Run, WORKFLOWS, ago, gb } from './flow-store';

/** Every CI run, like the Actions tab on GitHub: not a release, kept by the retention rules, each with its target. */
@Component({
  selector: 'app-flow-runs',
  imports: [RouterLink, FlowNav],
  styleUrl: './flow.scss',
  template: `
    <main class="f-page">
      <app-flow-nav view="runs" />
      <header class="f-bar">
        <p class="t-quiet f-sum"><i class="bi bi-hourglass-split" aria-hidden="true"></i> {{ summary() }}
          <a class="t-textlink" routerLink="/test/team/next/retention">{{ t.l('Change', 'Ändern') }}</a></p>
        <button type="button" class="t-btn t-primary" (click)="starting.set(!starting())" [attr.aria-expanded]="starting()"><i class="bi bi-play-fill" aria-hidden="true"></i> {{ t.l('Run workflow', 'Workflow starten') }} <i class="bi bi-caret-down-fill" aria-hidden="true"></i></button>
      </header>
      @if (starting()) {
        <form class="t-card f-start" (submit)="start($event, wf.value, br.value)">
          <label>Workflow<select #wf (change)="pickWf($any($event.target).value)">@for (w of workflows; track w.id) { <option [value]="w.id">{{ w.name }} · {{ w.repo }}</option> }</select></label>
          <label>Branch<select #br>@for (b of startBranches(); track b) { <option [value]="b">{{ b }}</option> }</select></label>
          <p class="t-quiet a-wide">{{ t.l('An ordinary run: it gets a dev version and counts for retention. Betas, release candidates and final versions are cut on the page of their release.',
            'Ein normaler Lauf: Er bekommt eine Dev-Version und zählt für die Aufbewahrung. Betas, Release-Kandidaten und finale Versionen schneidet man auf der Seite ihres Releases.') }}</p>
          <div class="a-buttons a-wide"><button type="button" class="t-btn t-second" (click)="starting.set(false)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Run', 'Starten') }}</button></div>
        </form>
      }

      <div class="f-filters">
        <div class="t-chips" role="group" [attr.aria-label]="t.l('Workflow', 'Workflow')">
          <button type="button" class="t-pick" [attr.aria-pressed]="!wfFilter()" (click)="wfFilter.set('')">{{ t.l('All workflows', 'Alle Workflows') }}</button>
          @for (w of workflows; track w.id) { <button type="button" class="t-pick" [attr.aria-pressed]="wfFilter() === w.name" (click)="wfFilter.set(w.name)">{{ w.name }}</button> }
        </div>
        <label>{{ t.l('Release', 'Release') }}<select (change)="targetFilter.set($any($event.target).value)">
          <option value="">{{ t.l('all', 'alle') }}</option>@for (x of f.targets(); track x.id) { <option [value]="x.id">{{ x.version }}@if (x.title) { – {{ x.title }} }</option> }<option value="none">{{ t.l('without release', 'ohne Release') }}</option></select></label>
        <label>Branch<select (change)="branchFilter.set($any($event.target).value)"><option value="">{{ t.l('all', 'alle') }}</option>@for (b of branches(); track b) { <option [value]="b">{{ b }}</option> }</select></label>
        <label>Status<select (change)="statusFilter.set($any($event.target).value)"><option value="">{{ t.l('all', 'alle') }}</option>
          <option value="ok">{{ t.l('succeeded', 'erfolgreich') }}</option><option value="failed">{{ t.l('failed', 'fehlgeschlagen') }}</option><option value="running">{{ t.l('running', 'läuft') }}</option><option value="tonight">{{ t.l('deleted tonight', 'heute Nacht gelöscht') }}</option></select></label>
      </div>

      <p class="t-quiet f-count">{{ shown().length }} {{ t.l('runs', 'Läufe') }}</p>
      <ul class="f-runs">
        @for (r of shown(); track r.id) {
          <li [class]="'f-' + r.status" [class.f-gone]="keepOf(r).why === 'tonight'">
            <button type="button" class="f-row" (click)="toggle(r.id)" [attr.aria-expanded]="open() === r.id">
              <i class="bi f-state" [class]="icon(r)" aria-hidden="true"></i>
              <span class="f-main"><strong>{{ r.title }}</strong>
                <small>{{ r.workflow }} #{{ r.number }} · <span class="a-mono">{{ r.commit }}</span> · {{ trigger(r) }}</small></span>
              <span class="f-meta"><span class="f-target">@if (f.targetOf(r); as a) { @if (a.target) { <span class="f-chip" [class.f-chip-stage]="a.how === 'stage'" [title]="how(a.how, r)"><i class="bi" [class]="a.how === 'stage' ? 'bi-tag-fill' : 'bi-bullseye'" aria-hidden="true"></i> {{ r.stage ? r.version : a.target.version }}</span> } @else { <span class="f-chip f-none" [title]="how('none', r)">{{ t.l('no release', 'kein Release') }}</span> } }</span>
              <span class="a-mono f-branch">{{ r.branch }}</span>
              <span class="f-when"><span>{{ ago(r.at) }}</span><small>{{ r.status === 'running' || r.status === 'queued' ? t.l('running', 'läuft') : r.minutes + ' min' }}</small></span>
              <span class="f-keep" [class]="'f-k-' + keepOf(r).why">{{ keepLabel(keepOf(r)) }}</span></span>
            </button>
            @if (open() === r.id) {
              <div class="f-detail">
                <dl>
                  <div><dt>{{ t.l('Version in the images', 'Version in den Images') }}</dt><dd class="a-mono">{{ r.version }}</dd></div>
                  <div><dt>{{ t.l('Belongs to', 'Gehört zu') }}</dt><dd>@if (f.targetOf(r).target; as x) { <a class="t-textlink" [routerLink]="['/test/team/next/r', x.id]">{{ x.version }}@if (x.title) { – {{ x.title }} }</a> } @else { – } <small>{{ how(f.targetOf(r).how, r) }}</small></dd></div>
                  @if (f.devRun().get(r.branch)?.id === r.id) { <div><dt>{{ t.l('Testers', 'Tester') }}</dt><dd><i class="bi bi-broadcast" aria-hidden="true"></i> {{ t.l('Testers on “development” get this run', 'Tester auf „Entwicklung“ bekommen diesen Lauf') }}</dd></div> }
                  @if (r.failedJob) { <div><dt>{{ t.l('Failed', 'Fehlgeschlagen') }}</dt><dd class="f-red">{{ r.failedJob }}</dd></div> }
                </dl>
                @if (r.files.length) {
                  <ul class="f-files">@for (x of r.files; track x.file) { <li><i class="bi bi-file-earmark-zip" aria-hidden="true"></i> <span>{{ deviceName(x.device) }}</span> <small class="a-mono">{{ x.file }} · {{ gb(x.size) }}</small></li> }</ul>
                }
                <div class="a-buttons f-left">
                  @if (!r.stage && r.status === 'ok' && f.targetOf(r).target; as x) { @if (x.state !== 'released') { <a class="t-btn t-primary" [routerLink]="['/test/team/next/r', x.id]" [queryParams]="{ cut: f.nextKind(x), from: r.id }"><i class="bi bi-scissors" aria-hidden="true"></i> {{ t.l('Cut a stage from it', 'Daraus eine Stufe schneiden') }}</a> } }
                  @if (!r.stage) { <button type="button" class="t-btn t-second" (click)="f.pin(r)"><i class="bi" [class]="r.pinned ? 'bi-pin-angle-fill' : 'bi-pin-angle'" aria-hidden="true"></i> {{ r.pinned ? t.l('Unpin', 'Nicht mehr anheften') : t.l('Pin: keep it', 'Anheften: behalten') }}</button>
                    <label class="f-move">{{ t.l('Move to', 'Zuordnen zu') }}<select (change)="move(r, $any($event.target).value)">
                      <option value="" [selected]="!r.target">{{ t.l('automatic', 'automatisch') }}</option>
                      @for (x of f.targets(); track x.id) { @if (x.state !== 'released') { <option [value]="x.id" [selected]="r.target === x.id">{{ x.version }}</option> } }</select></label> }
                  <a class="t-btn t-second" href="https://github.com/OpenHD/OpenHD-ImageBuilder/actions" target="_blank" rel="noopener">GitHub <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>
                </div>
              </div>
            }
          </li>
        } @empty { <li class="t-quiet f-empty">{{ t.l('No run fits.', 'Kein Lauf passt.') }}</li> }
      </ul>
    </main>`,
})
export class FlowRuns {
  readonly t = inject(TesterStore); readonly f = inject(FlowStore);
  readonly workflows = WORKFLOWS; readonly gb = gb;
  readonly starting = signal(false); readonly startWf = signal(WORKFLOWS[0].id);
  readonly startBranches = computed(() => WORKFLOWS.find(w => w.id === this.startWf())?.branches ?? []);
  readonly wfFilter = signal(''); readonly branchFilter = signal(''); readonly statusFilter = signal(''); readonly targetFilter = signal('');
  readonly open = signal('');
  readonly branches = computed(() => [...new Set(this.f.runs().map(r => r.branch))].sort());
  readonly shown = computed(() => this.f.runs().filter(r =>
    (!this.wfFilter() || r.workflow === this.wfFilter()) && (!this.branchFilter() || r.branch === this.branchFilter()) &&
    (!this.statusFilter() || (this.statusFilter() === 'tonight' ? this.f.keep().get(r.id)?.why === 'tonight' : this.statusFilter() === 'running' ? r.status === 'running' || r.status === 'queued' : r.status === this.statusFilter())) &&
    (!this.targetFilter() || (this.targetFilter() === 'none' ? !this.f.targetOf(r).target : this.f.targetOf(r).target?.id === this.targetFilter()))
  ).sort((a, b) => b.at - a.at));
  readonly summary = computed(() => {
    const rules = this.f.rules().filter(r => r.enabled).map(r => `${r.branch === '*' ? this.t.l('other branches', 'andere Branches') : r.branch}: ${this.t.l('newest', 'neueste')} ${r.keepCount}${r.keepDays ? ` + ${r.keepDays} ${this.t.l('days', 'Tage')}` : ''}`);
    const gone = this.f.goingTonight().length;
    return `${this.t.l('Kept', 'Behalten')}: ${rules.join(' · ')} · ${this.t.l('stages and pinned ones always', 'Stufen und angeheftete immer')}${gone ? ` · ${gone} ${this.t.l('go tonight', 'gehen heute Nacht')}` : ''}.`;
  });

  pickWf(id: string): void { this.startWf.set(id); }
  start(e: Event, wf: string, branch: string): void { e.preventDefault(); const r = this.f.start(wf, branch); this.starting.set(false); this.open.set(r.id); }
  toggle(id: string): void { this.open.set(this.open() === id ? '' : id); }
  move(r: Run, id: string): void { this.f.move(r, id || null); }
  keepOf(r: Run): Keep { return this.f.keep().get(r.id) ?? { why: 'newest', n: Infinity }; }
  ago(at: number): string { return ago(at, Date.now(), this.t.s().lang === 'de'); }
  deviceName(d: string): string { return DEVICE_NAMES[d] ?? d; }
  icon(r: Run): string { return { ok: 'bi-check-circle-fill', failed: 'bi-x-circle-fill', running: 'bi-arrow-repeat', queued: 'bi-hourglass', cancelled: 'bi-slash-circle' }[r.status]; }
  trigger(r: Run): string {
    return { push: this.t.l('pushed by', 'Push von'), manual: this.t.l('started by', 'gestartet von'), igor: this.t.l('started in Igor by', 'in Igor gestartet von'), pr: this.t.l('pull request by', 'Pull Request von') }[r.trigger] + ' ' + r.actor;
  }
  how(how: string, r: Run): string {
    return {
      stage: this.t.l('Built by Igor for this stage: the run title carries its number, so it is known for sure.', 'Von Igor für diese Stufe gebaut: Der Lauf-Titel trägt ihre Nummer, die Zuordnung ist also sicher.'),
      hand: this.t.l('Moved here by hand.', 'Von Hand hierher verschoben.'),
      branch: this.t.l(`Branch ${r.branch}: the release worked on from it at that time.`, `Branch ${r.branch}: das Release, an dem dort zu der Zeit gearbeitet wurde.`),
      base: this.t.l(`Feature branch: its pull request goes into ${r.base}.`, `Feature-Branch: sein Pull Request geht nach ${r.base}.`),
      none: this.t.l('No release is worked on from this branch. It stays a run; retention decides.', 'Von diesem Branch wird an keinem Release gearbeitet. Er bleibt ein Lauf; die Aufbewahrung entscheidet.'),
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
    }
  }
}
