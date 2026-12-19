import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { ReleaseStore, markdown } from '../admin/release-store';
import { TeamHere } from '../team/team-here';
import { FlowNav } from './flow-nav';
import { Confirmation, DEVICE_NAMES, FlowStore, Run, Stage, StageKind, ago } from './flow-store';

/** One release as a target: its stages, cutting the next one from a run, the gate before the final version, its runs. */
@Component({
  selector: 'app-flow-release',
  imports: [DatePipe, RouterLink, FlowNav],
  styleUrl: './flow.scss',
  template: `
    <main class="f-page">
      <app-flow-nav view="releases" />
      @if (target(); as x) {
        <section class="t-card f-head">
          <ol class="f-ladder f-big" [attr.aria-label]="t.l('Stages', 'Stufen')">
            <li class="on"><span>{{ t.l('Development', 'Entwicklung') }}</span></li>
            @for (s of stages(); track s.id) { <li [class]="'on f-s-' + s.state"><a [routerLink]="[]" [queryParams]="{ stage: s.id }">{{ short(s) }}</a></li> }
            @for (k of ahead(); track k) { <li class="f-ahead"><span>{{ k === 'rc' ? 'RC' : kindName(k) }}</span></li> }
          </ol>
          <p class="t-quiet">{{ x.fix ? t.l('Bugfix release', 'Bugfix-Release') : t.l('Release', 'Release') }} · {{ t.l('line', 'Linie') }} {{ x.line }} · {{ t.l('built from', 'gebaut aus') }} <span class="a-mono">{{ x.branch }}</span>
            @if (x.due) { · {{ t.l('planned for', 'geplant für') }} {{ x.due | date: 'dd.MM.yyyy' }} }
            @if (x.releasedAt) { · {{ t.l('released', 'veröffentlicht') }} {{ x.releasedAt | date: 'dd.MM.yyyy' }} }
            @if (x.problems; as p) { · <a class="t-textlink" routerLink="/test/team/problems">{{ p.open }} {{ t.l('problems open', 'Probleme offen') }}@if (p.blocking) { , {{ p.blocking }} {{ t.l('blocking', 'blockierend') }} }, {{ p.fixed }} {{ t.l('fixed', 'behoben') }}</a> }</p>
          @if (told()) { <p class="t-card f-told" role="status"><i class="bi bi-info-circle" aria-hidden="true"></i> {{ told() }}</p> }
          @if (f.error()) { <p class="t-card t-no" role="alert">{{ f.error() }}</p> }
          @if (x.state !== 'released' && !cutKind()) {
            <div class="a-buttons f-left">
              @for (k of kinds(); track k) { <a class="t-btn" [class.t-primary]="k === f.nextKind(x)" [class.t-second]="k !== f.nextKind(x)" [routerLink]="[]" [queryParams]="{ cut: k }">
                <i class="bi" [class]="k === 'final' ? 'bi-rocket-takeoff' : 'bi-scissors'" aria-hidden="true"></i> {{ cutLabel(k) }}</a> }
              @if (x.state === 'planned' && !stages().length) { <button type="button" class="t-btn t-second t-danger" (click)="remove()">{{ sure() === 'remove' ? t.l('Really drop the plan?', 'Plan wirklich verwerfen?') : t.l('Drop the plan', 'Plan verwerfen') }}</button> }
            </div>
          }
        </section>

        <div class="f-split"><div class="f-col">
        @if (cutKind(); as k) {
          <form class="t-card f-cut" (submit)="cut($event)">
            <h2><i class="bi" [class]="k === 'final' ? 'bi-rocket-takeoff' : 'bi-scissors'" aria-hidden="true"></i> {{ cutLabel(k) }}</h2>
            <div class="t-chips" role="group" [attr.aria-label]="t.l('Kind', 'Art')">
              @for (o of kinds(); track o) { <a class="t-pick" [routerLink]="[]" [queryParams]="{ cut: o, from: null }" queryParamsHandling="merge" [attr.aria-pressed]="o === k">{{ kindName(o) }}</a> }
            </div>
            @if (k !== 'final') {
              <fieldset class="f-pickrun"><legend>{{ t.l('From which run?', 'Aus welchem Lauf?') }}</legend>
                @for (r of candidates().slice(0, showAll() ? 99 : 5); track r.id) {
                  <label [class.f-chosen]="r.id === from()?.id"><input type="radio" name="from" [checked]="r.id === from()?.id" (change)="pickFrom(r.id)" />
                    <span><strong>@if (r.number) { #{{ r.number }} }{{ r.title }}</strong><small><span class="a-mono">{{ r.commit }}</span>@if (r.branch !== x.branch) { · <span class="a-mono">{{ r.branch }}</span> } · {{ ago(r.at) }} · {{ r.actor }}
                      @if (lastStage(); as ls) { @if (commitsSince(r) >= 0) { · {{ commitsSince(r) }} {{ t.l('commits since', 'Commits seit') }} {{ ls.version }} } }
                      @if (r.packages === false) { · <span class="f-amber" [title]="t.l('Igor has no package list of this run', 'Igor hat keine Stückliste dieses Laufs')"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ t.l('no package list', 'keine Stückliste') }}</span> }
                      @if (f.devRun().get(r.branch)?.id === r.id) { · <i class="bi bi-broadcast" aria-hidden="true"></i> {{ t.l('testers on development have it', 'Tester auf Entwicklung haben ihn') }} }</small></span></label>
                } @empty { <p class="t-quiet">{{ t.l('No successful run on', 'Kein erfolgreicher Lauf auf') }} <span class="a-mono">{{ x.branch }}</span>. <a class="t-textlink" routerLink="/test/team/releases/runs">{{ t.l('Start one', 'Einen starten') }}</a></p> }
                @if (candidates().length > 5 && !showAll()) { <button type="button" class="t-textlink" (click)="showAll.set(true)">{{ t.l('Older runs', 'Ältere Läufe') }} ({{ candidates().length - 5 }})</button> }
              </fieldset>
            } @else {
              @if (rc(); as last) {
                <p class="f-same"><i class="bi bi-shield-check" aria-hidden="true"></i> {{ t.l('Built from', 'Gebaut aus') }} <span class="a-mono">{{ last.commit }}</span>, {{ t.l('the commit of', 'dem Commit von') }} <strong>{{ last.version }}</strong>.
                  {{ t.l('Testers checked exactly these sources; only the version in the images changes.', 'Tester haben genau diese Quellen geprüft; nur die Version in den Images ändert sich.') }}
                  @if (newerCommits() > 0) { <br /><span class="f-amber"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ x.branch }} {{ t.l('is', 'ist') }} {{ newerCommits() }} {{ f.live ? t.l('runs further', 'Läufe weiter') : t.l('commits further', 'Commits weiter') }}. {{ t.l('They are not in it – for them, cut another release candidate.', 'Die kommen nicht mit – dafür noch einen Release-Kandidaten schneiden.') }}</span> }</p>
                <div class="f-gate">
                  <h3>{{ t.l('What testers say about', 'Was Tester sagen zu') }} {{ last.version }}</h3>
                  <table class="t-matrix"><tbody>
                    @for (c of f.confirmations(last); track c.device) {
                      <tr><td>{{ deviceName(c.device) }}</td><td [class]="tone(c)">
                        <i class="bi" [class]="toneIcon(c)" aria-hidden="true"></i>
                        {{ c.works }}× {{ t.l('works', 'läuft') }}@if (c.problems) { · {{ c.problems }} {{ t.l('problem', 'Problem') }} }</td></tr>
                    }
                  </tbody></table>
                </div>
              } @else { <p class="t-error">{{ t.l('A final version is built from a release candidate. Cut one first.', 'Eine finale Version wird aus einem Release-Kandidaten gebaut. Zuerst einen schneiden.') }}</p> }
            }
            @if (noPackages()) { <p class="f-amber"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ k === 'final'
              ? t.l('The release candidate was built without a package list, so the final version gets the newest OpenHD packages, not the tested ones.', 'Der Release-Kandidat wurde ohne Stückliste gebaut, die finale Version bekommt also die neuesten OpenHD-Pakete, nicht die getesteten.')
              : t.l('Igor has no package list of this run, so the images get the newest OpenHD packages, not the ones of the run.', 'Igor hat keine Stückliste dieses Laufs, die Images bekommen also die neuesten OpenHD-Pakete, nicht die des Laufs.') }}</p> }
            @if (needsReason()) { <label>{{ reasonLabel() }}<input [value]="reason()" (input)="reason.set($any($event.target).value)" required maxlength="500" /></label> }
            <label>{{ k === 'final' ? t.l('Release text (for everyone)', 'Release-Text (für alle)') : t.l('What is new in it (for testers)', 'Was ist neu (für Tester)') }}
              <textarea class="a-mono f-editor" rows="12" [value]="notes()" (input)="notes.set($any($event.target).value)"></textarea>
              <small>{{ k === 'final' ? t.l('From the text of the release, plus all stages.', 'Aus dem Text des Releases und allen Stufen.') : t.l('Suggested from the pull requests since the last stage.', 'Vorschlag aus den Pull Requests seit der letzten Stufe.') }}</small></label>
            <label class="f-github"><input type="checkbox" [checked]="github()" (change)="github.set($any($event.target).checked)" /> <span>{{ t.l('Publish on GitHub', 'Auf GitHub veröffentlichen') }}
              <small>{{ githubHint(k) }}</small></span></label>
            <p class="a-nobuild"><i class="bi bi-info-circle" aria-hidden="true"></i> {{ what(k) }}</p>
            <div class="a-buttons"><a class="t-btn t-second" [routerLink]="[]" [queryParams]="{ cut: null, from: null }">{{ t.l('Cancel', 'Abbrechen') }}</a>
              <button type="submit" class="t-btn t-primary" [disabled]="!ready()"><i class="bi bi-hammer" aria-hidden="true"></i> {{ t.l('Build', 'Bauen') }} {{ f.nextVersion(x, k) }}</button></div>
          </form>
        }

        <section class="t-card f-notes" id="text">
          <h2 class="f-h2"><i class="bi bi-journal-text" aria-hidden="true"></i> {{ t.l('Release text', 'Release-Text') }}
            <small>{{ x.state === 'released' ? t.l('visible to everyone', 'für alle sichtbar') : t.l('draft, goes out with the final version', 'Entwurf, erscheint mit der finalen Version') }}</small>
            <span class="t-tabs f-h2link" role="group" [attr.aria-label]="t.l('Release text', 'Release-Text')">
              <button type="button" [attr.aria-pressed]="editing()" (click)="editing.set(true)"><i class="bi bi-pencil" aria-hidden="true"></i> {{ t.l('Write', 'Schreiben') }}</button>
              <button type="button" [attr.aria-pressed]="!editing()" (click)="editing.set(false)"><i class="bi bi-eye" aria-hidden="true"></i> {{ t.l('Preview', 'Vorschau') }}</button></span></h2>
          @if (editing()) {
            <textarea class="a-mono f-editor" rows="16" [value]="draft()" (input)="draft.set($any($event.target).value)" [attr.aria-label]="t.l('Release text in Markdown', 'Release-Text in Markdown')" placeholder="## {{ x.version }}{{ x.title ? ' – ' + x.title : '' }}&#10;&#10;- …"></textarea>
            <small>Markdown · {{ t.l('the betas and release candidates add their own “what is new” when they are cut', 'Betas und Release-Kandidaten bekommen beim Schneiden ihr eigenes „Was ist neu“') }}</small>
          } @else if (draft().trim()) { <div class="a-md f-notesview" [innerHTML]="md(draft())"></div> }
          @else { <p class="t-quiet">{{ t.l('No text yet.', 'Noch kein Text.') }}</p> }
          <div class="a-buttons f-left">
            <button type="button" class="t-btn t-primary" [disabled]="draft() === x.notes" (click)="saveNotes()">{{ t.l('Save text', 'Text speichern') }}</button>
            <button type="button" class="t-btn t-second" [disabled]="drafting()" (click)="suggest()"><i class="bi bi-magic" aria-hidden="true"></i> {{ drafting() ? t.l('Collecting …', 'Sammle …') : t.l('Suggest a text', 'Text vorschlagen') }}</button>
            @if (draft() !== x.notes) { <span class="f-amber f-unsaved">{{ t.l('not saved', 'nicht gespeichert') }}</span> }
          </div>
          @if (sources()) { <p class="t-quiet">{{ sources() }}</p> }
        </section>

        <section class="a-group">
          <h2>{{ t.l('Stages', 'Stufen') }} <b class="t-count">{{ stages().length }}</b></h2>
          <ul class="f-stages">
            @for (s of stagesNewest(); track s.id) {
              <li [class]="'f-s-' + s.state" [class.f-focus]="focus() === s.id">
                <header><strong class="a-mono">{{ s.version }}</strong> <span class="f-badge" [class]="'f-b-' + s.state">{{ stateName(s) }}</span>
                  <small>{{ s.at | date: 'dd.MM.yyyy HH:mm' }} · {{ s.by }} · {{ t.l('commit', 'Commit') }} <span class="a-mono">{{ s.commit }}</span>
                    @if (s.from) { · {{ t.l('from run', 'aus Lauf') }} #{{ f.run(s.from)?.number || s.from }} }
                    @if (s.run && s.run !== s.from) { · {{ t.l('built by run', 'gebaut von Lauf') }} #{{ f.run(s.run)?.number || s.run }} }
                    @if (s.pinned) { · <span class="f-pinned" [title]="t.l('Same OpenHD packages as the run it was cut from', 'Dieselben OpenHD-Pakete wie im Lauf, aus dem sie geschnitten wurde')"><i class="bi bi-lock" aria-hidden="true"></i> {{ t.l('packages as tested', 'Pakete wie getestet') }}</span> }
                    @else if (s.from) { · <span class="f-amber">{{ t.l('newest packages', 'neueste Pakete') }}</span> }</small></header>
                @if (s.kind !== 'final' && s.state === 'testing') {
                  <p class="f-conf">@for (c of f.confirmations(s); track c.device) { <span [class]="tone(c)" [title]="deviceName(c.device)">
                    <i class="bi" [class]="toneIcon(c)" aria-hidden="true"></i> {{ deviceName(c.device) }}</span> }</p>
                }
                @if (s.overrideReason) { <p class="f-amber">{{ t.l('Released without every confirmation:', 'Ohne alle Bestätigungen veröffentlicht:') }} „{{ s.overrideReason }}“</p> }
                <details [open]="focus() === s.id"><summary>{{ t.l('Text and files', 'Text und Dateien') }}</summary>
                  <div class="a-md" [innerHTML]="md(s.notes)"></div>
                  <ul class="f-files">@for (x2 of f.run(s.run)?.files ?? []; track x2.file) { <li class="a-mono">{{ x2.file }}</li> } @empty { <li class="t-quiet">{{ t.l('Being built …', 'Wird gebaut …') }}</li> }</ul></details>
                @if (s.state !== 'withdrawn') {
                  <label class="f-github"><input type="checkbox" [checked]="!!s.github" (change)="setGithub(s, $any($event.target))" /> <span>{{ t.l('Publish on GitHub', 'Auf GitHub veröffentlichen') }}
                    @if (s.githubUrl) { · <a class="t-textlink" [href]="s.githubUrl" target="_blank" rel="noopener">{{ t.l('Open', 'Ansehen') }}</a> }
                    <small>{{ githubHint(s.kind) }}</small></span></label>
                  @if (s.githubError) { <p class="f-amber">GitHub: {{ s.githubError }}</p> }
                }
                @if (s.state === 'testing' || s.state === 'building') { <div class="a-buttons"><button type="button" class="t-btn t-danger" (click)="withdraw(s)">{{ sure() === s.id ? (s.state === 'building' ? t.l('Really? What is built is not taken', 'Wirklich? Der Build wird dann nicht angenommen') : t.l('Really? Testers stop getting it', 'Wirklich? Tester bekommen sie dann nicht mehr')) : t.l('Withdraw', 'Zurückziehen') }}</button></div> }
              </li>
            } @empty { <li class="t-quiet">{{ t.l('No stage yet. Runs of', 'Noch keine Stufe. Läufe von') }} <span class="a-mono">{{ x.branch }}</span> {{ t.l('count towards this release; testers on “development” get the newest.', 'zählen zu diesem Release; Tester auf „Entwicklung“ bekommen den neuesten.') }}</li> }
          </ul>
        </section>


        </div>
        <section class="a-group f-aside">
          <h2 class="f-h2">{{ t.l('Runs', 'Läufe') }} <b class="t-count">{{ runs().length }}</b> <a class="t-textlink f-h2link" routerLink="/test/team/releases/runs">{{ t.l('All runs', 'Alle Läufe') }} →</a></h2>
          @for (g of runGroups(); track g.key) {
            <h3 class="f-h3">{{ g.label }} <b class="t-count">{{ g.runs.length }}</b></h3>
            <ul class="a-list a-runs">
              @for (r of g.runs.slice(0, 4); track r.id) {
                <li [class]="'a-' + (r.status === 'queued' ? 'waiting' : r.status)"><span class="a-name"><i class="bi" [class]="r.status === 'ok' ? 'bi-check-circle' : r.status === 'failed' ? 'bi-x-octagon' : r.status === 'cancelled' ? 'bi-slash-circle' : 'bi-arrow-repeat'" aria-hidden="true"></i>
                  <span><strong>@if (r.number) { #{{ r.number }} }{{ r.title }}</strong><small><span class="a-mono">{{ r.branch }}</span> · {{ ago(r.at) }} · <span class="a-mono">{{ r.version }}</span></small></span></span></li>
              }
            </ul>
          } @empty { <p class="t-quiet">{{ t.l('No runs yet.', 'Noch keine Läufe.') }}</p> }
        </section>
        </div>
      } @else if (!f.loaded()) { <p class="t-quiet">{{ t.l('Loading …', 'Lädt …') }}</p>
      } @else { <p class="t-quiet">{{ t.l('No such release.', 'Dieses Release gibt es nicht.') }} <a class="t-textlink" routerLink="/test/team/releases">Releases</a></p> }
    </main>`,
})
export class FlowRelease {
  readonly t = inject(TesterStore); readonly f = inject(FlowStore); private readonly rs = inject(ReleaseStore);
  private readonly route = inject(ActivatedRoute); private readonly router = inject(Router); private readonly here = inject(TeamHere);
  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly target = computed(() => this.f.target(this.params().get('id') ?? ''));
  readonly stages = computed(() => { const x = this.target(); return x ? this.f.stages().filter(s => s.target === x.id).sort((a, b) => this.order(a, b)) : []; });
  readonly stagesNewest = computed(() => [...this.stages()].reverse());
  readonly focus = computed(() => this.query().get('stage'));
  readonly runs = computed(() => { const x = this.target(); return x ? this.f.runs().filter(r => this.f.targetOf(r).target?.id === x.id).sort((a, b) => b.at - a.at) : []; });
  /** Runs of the release: stage builds, runs of its branch, feature branches that go into it */
  readonly runGroups = computed(() => {
    const x = this.target(), rs = this.runs(); if (!x) return [];
    return [
      { key: 'stage', label: this.t.l('Stage builds', 'Stufen-Builds'), runs: rs.filter(r => r.stage) },
      { key: 'branch', label: this.t.l(`Runs of ${x.branch}`, `Läufe von ${x.branch}`), runs: rs.filter(r => !r.stage && r.branch === x.branch) },
      { key: 'feature', label: this.t.l('Feature branches', 'Feature-Branches'), runs: rs.filter(r => !r.stage && r.branch !== x.branch) },
    ].filter(g => g.runs.length);
  });
  readonly kinds = computed<StageKind[]>(() => this.target()?.fix ? ['rc', 'final'] : ['beta', 'rc', 'final']);
  readonly cutKind = computed(() => { const k = this.query().get('cut'); return this.target()?.state !== 'released' && (k === 'beta' || k === 'rc' || k === 'final') ? k as StageKind : null; });
  readonly candidates = computed(() => { const x = this.target(); return x ? this.f.candidates(x) : []; });
  /** The run chosen, by id: the list is loaded again every half minute */
  private readonly picked = linkedSignal(() => this.query().get('from'));
  readonly from = computed<Run | undefined>(() => this.candidates().find(r => r.id === this.picked()) ?? this.candidates()[0]);
  readonly showAll = signal(false);
  readonly lastStage = computed(() => this.stages().filter(s => s.state !== 'withdrawn').at(-1));
  readonly rc = computed(() => this.stages().filter(s => s.kind === 'rc' && s.state === 'testing').at(-1));
  /** Off for every stage anew: betas and release candidates are for testers */
  readonly github = linkedSignal(() => { this.cutKind(); return false; });
  readonly reason = signal(''); readonly sure = signal('');
  readonly gateOk = computed(() => { const rc = this.rc(); return !!rc && this.f.confirmations(rc).every(c => this.f.confirmed(c)); });
  /** How far the branch moved on since the release candidate: commits (demo), or newer runs with another commit (live) */
  readonly newerCommits = computed(() => {
    const rc = this.rc(), base = rc && this.f.run(rc.from), newest = this.candidates()[0];
    if (this.f.live) return rc ? this.candidates().filter(r => r.at > (base?.at ?? rc.at) && r.commit !== rc.commit).length : 0;
    return base && newest ? this.f.commitsBetween(base, newest) : 0;
  });
  /** What Igor answered on the last cut */
  readonly told = signal('');
  readonly notes = linkedSignal(() => this.suggestNotes(this.cutKind()));
  readonly draft = linkedSignal(() => this.target()?.notes ?? '');
  /** Writing when there is no text yet, else the text as it will look */
  readonly editing = linkedSignal(() => !(this.target()?.notes ?? '').trim());
  readonly drafting = signal(false); readonly sources = signal('');
  /** The stage would not get the tested packages: Igor has no package list of its run (the final version: the release candidate was built without one) */
  readonly noPackages = computed(() => this.cutKind() === 'final' ? this.rc()?.pinned === false && this.f.run(this.rc()!.run)?.packages !== true : this.from()?.packages === false);
  readonly needsReason = computed(() => this.noPackages() || (this.cutKind() === 'final' && !!this.rc() && !this.gateOk()));
  readonly reasonLabel = computed(() => {
    const gate = this.cutKind() === 'final' && !this.gateOk();
    if (gate && this.noPackages()) return this.t.l('Not every device is confirmed, and the packages are not the tested ones. Why release anyway?', 'Nicht jedes Gerät ist bestätigt, und die Pakete sind nicht die getesteten. Warum trotzdem veröffentlichen?');
    if (gate) return this.t.l('Not every device is confirmed. Why release anyway?', 'Nicht jedes Gerät ist bestätigt. Warum trotzdem veröffentlichen?');
    return this.t.l('Why build it with the newest packages anyway?', 'Warum trotzdem mit den neuesten Paketen bauen?');
  });
  readonly ready = computed(() => {
    const k = this.cutKind(); if (!k) return false;
    if (k === 'final' ? !this.rc() : !this.from()) return false;
    return !this.needsReason() || !!this.reason().trim();
  });

  constructor() {
    effect(() => {
      const x = this.target(); if (!x) return;
      untracked(() => this.here.set(`/test/team/targets/${x.id}`, [{ label: 'Releases', link: '/test/team/releases' }], `${x.version}${x.title ? ' – ' + x.title : ''}`));
    });
  }

  private order(a: Stage, b: Stage): number { const r = { beta: 0, rc: 1, final: 2 }; return r[a.kind] - r[b.kind] || a.n - b.n; }
  short(s: Stage): string { return s.kind === 'final' ? 'Final' : `${s.kind === 'rc' ? 'RC' : 'Beta'} ${s.n}`; }
  kindName(k: StageKind): string { return { beta: 'Beta', rc: this.t.l('Release candidate', 'Release-Kandidat'), final: this.t.l('Final', 'Final') }[k]; }
  ahead(): StageKind[] {
    const last = this.stages().at(-1);
    const rank = { beta: 0, rc: 1, final: 2 };
    return this.kinds().filter(k => !last || rank[k] > rank[last.kind]);
  }
  cutLabel(k: StageKind): string {
    const x = this.target(); if (!x) return '';
    const v = this.f.nextVersion(x, k);
    return k === 'final' ? this.t.l(`Release ${v}`, `${v} veröffentlichen`) : this.t.l(`Cut ${v}`, `${v} schneiden`);
  }
  stateName(s: Stage): string {
    return { building: this.t.l('being built', 'wird gebaut'), testing: this.t.l('with testers', 'bei Testern'), out: this.t.l('released', 'veröffentlicht'), withdrawn: this.t.l('withdrawn', 'zurückgezogen') }[s.state];
  }
  what(k: StageKind): string {
    const x = this.target(), wf = this.f.workflows().find(w => w.branches.includes(x?.branch ?? ''))?.name ?? this.t.l('the workflow of the run', 'den Workflow des Laufs');
    const v = x ? this.f.nextVersion(x, k) : '', commit = k === 'final' ? this.rc()?.commit : this.from()?.commit;
    return k === 'final'
      ? this.t.l(`Igor starts ${wf} on commit ${commit ?? '…'} with version ${v}. Once the images are checked, ${v} goes out to everyone and becomes “Latest”.`,
        `Igor startet ${wf} auf Commit ${commit ?? '…'} mit Version ${v}. Sobald die Images geprüft sind, geht ${v} an alle und wird „Latest“.`)
      : this.t.l(`Igor starts ${wf} on commit ${commit ?? '…'} with version ${v} written into the images. Once they are checked, testers get it (channel “testing”). The run it was cut from is kept.`,
        `Igor startet ${wf} auf Commit ${commit ?? '…'}, mit Version ${v} in den Images. Sobald sie geprüft sind, bekommen Tester sie (Kanal „Testing“). Der Lauf, aus dem geschnitten wurde, bleibt erhalten.`);
  }
  githubHint(k: StageKind): string {
    return k === 'final' ? this.t.l('As a release with the text and links to the downloads.', 'Als Release mit Text und Links zu den Downloads.')
      : this.t.l('Then everyone can see and download it, not only testers. Marked as a pre-release.', 'Dann können es alle sehen und herunterladen, nicht nur Tester. Als Vorabversion markiert.');
  }
  async setGithub(s: Stage, box: HTMLInputElement): Promise<void> { const on = box.checked; if (!await this.f.github(s, on)) box.checked = !on; }
  private suggestNotes(k: StageKind | null): string {
    const x = this.target(); if (!k || !x) return '';
    if (k === 'final') return [x.notes, ...this.stages().filter(s => s.state !== 'withdrawn').map(s => s.notes.replace(/^###.*\n+/, ''))].filter(Boolean).join('\n\n');
    const since = this.lastStage()?.version;
    const head = `### ${since ? this.t.l('What changed since', 'Was seit') + ' ' + since + this.t.l('', ' neu ist') : this.t.l('What is new', 'Was ist neu')}\n\n`;
    return head + (this.f.live ? '- ' : '- Pi 5: hardware encoder for 1080p60 (#1366, @raphael)\n- Mesh: second ground station joins (#1364, @consti)');
  }
  commitsSince(r: Run): number { const ls = this.lastStage(), base = ls && this.f.run(ls.from); return base ? this.f.commitsBetween(base, r) : 0; }
  pickFrom(id: string): void { this.picked.set(id); }
  deviceName(d: string): string { return DEVICE_NAMES[d] ?? d; }
  md(text: string): string { return markdown(text); }
  ago(at: number): string { return ago(at, Date.now(), this.t.s().lang === 'de'); }
  tone(c: Confirmation): string { return this.f.confirmed(c) ? 'f-green' : c.problems ? 'f-red' : 'f-amber'; }
  toneIcon(c: Confirmation): string { return this.f.confirmed(c) ? 'bi-check-circle-fill' : c.problems ? 'bi-x-circle-fill' : 'bi-hourglass'; }
  withdraw(s: Stage): void { if (this.sure() !== s.id) { this.sure.set(s.id); return; } this.sure.set(''); void this.f.withdraw(s); }
  /** Pull requests merged since the last version, from Igor (by the newest stage), under what is written already */
  async suggest(): Promise<void> {
    const x = this.target(); if (!x) return;
    const stage = this.lastStage();
    if (this.f.live && !stage) { this.sources.set(this.t.l('Suggestions come with the first stage: cut a beta or release candidate first.', 'Vorschläge gibt es ab der ersten Stufe: zuerst eine Beta oder einen Release-Kandidaten schneiden.')); return; }
    this.drafting.set(true);
    const from = await this.rs.notesDraft(stage?.id ?? x.id);
    this.drafting.set(false);
    if (!from) return;
    const head = this.draft().trim() || `## OpenHD ${x.version}${x.title ? ' – ' + x.title : ''}`;
    this.draft.set(`${head}\n\n### ${this.t.l('Changes', 'Änderungen')}\n\n${from.markdown.replace(/^### /gm, '#### ')}\n`);
    this.editing.set(true);
    this.sources.set(from.sources.length ? `${this.t.l('From', 'Aus')} ${from.sources.join(', ')}` : '');
  }
  saveNotes(): void { const x = this.target(); if (x) void this.f.saveNotes(x, this.draft()); }
  async remove(): Promise<void> {
    const x = this.target(); if (!x) return;
    if (this.sure() !== 'remove') { this.sure.set('remove'); return; }
    this.sure.set('');
    if (await this.f.remove(x)) void this.router.navigate(['/test/team/releases']);
  }
  async cut(e: Event): Promise<void> {
    e.preventDefault();
    const x = this.target(), k = this.cutKind(); if (!x || !k || !this.ready()) return;
    const src = k === 'final' ? this.f.run(this.rc()!.from) ?? this.from() : this.from();
    const s = await this.f.cut(x, k, src, this.notes(), this.needsReason() ? this.reason().trim() : undefined, this.github());
    if (!s) return;
    this.reason.set(''); this.told.set(s.message);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { stage: s.id } });
  }
}
