import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { ReleaseStore, markdown } from '../admin/release-store';
import { TeamHere } from '../team/team-here';
import { FlowNav } from './flow-nav';
import { ladder } from './flow-releases';
import { Confirmation, DEVICE_NAMES, FlowStore, RANK, Run, Stage, StageKind, ago, canGoOut, compareStage, idle, notWhole } from './flow-store';

/** One release: where it stands and what comes next, its betas and candidates, the gate before the final version, its text and builds. */
@Component({
  selector: 'app-flow-release',
  imports: [DatePipe, NgTemplateOutlet, RouterLink, FlowNav],
  styleUrl: './flow.scss',
  template: `
    <main class="f-page">
      <app-flow-nav view="releases" />
      @if (target(); as x) {
        <section class="t-card f-head">
          <ol class="f-ladder f-big" [attr.aria-label]="t.l('Stages', 'Stufen')">
            <li class="on"><span>{{ t.l('Development', 'Entwicklung') }}</span></li>
            @for (s of rungs(); track s.key) { <li [class]="'on f-s-' + s.state" [title]="s.title"><a [routerLink]="[]" [queryParams]="{ stage: s.key }">{{ s.label }}</a></li> }
            @for (k of ahead(); track k) { <li class="f-ahead"><span>{{ k === 'rc' ? 'RC' : kindName(k) }}</span></li> }
          </ol>
          <p class="t-quiet">{{ x.fix ? t.l('Bugfix release', 'Bugfix-Release') : t.l('Release', 'Release') }} · {{ t.l('line', 'Linie') }} {{ x.line }} · {{ t.l('built from', 'gebaut aus') }} <span class="a-mono">{{ x.branch }}</span>
            @if (x.due) { · {{ t.l('planned for', 'geplant für') }} {{ x.due | date: 'dd.MM.yyyy' }} }
            @if (x.releasedAt) { · {{ t.l('released', 'veröffentlicht') }} {{ x.releasedAt | date: 'dd.MM.yyyy' }} }
            @if (x.problems; as p) { · <a class="t-textlink" routerLink="/test/team/problems">{{ p.open }} {{ t.l('problems open', 'Probleme offen') }}@if (p.blocking) { , {{ p.blocking }} {{ t.l('blocking', 'blockierend') }} }, {{ p.fixed }} {{ t.l('fixed', 'behoben') }}</a> }</p>
          @if (told()) { <p class="t-card f-told" role="status"><i class="bi bi-info-circle" aria-hidden="true"></i> {{ told() }}</p> }
          @if (f.error() && !cutKind()) { <p class="t-card t-no" role="alert">{{ f.error() }}</p> }
          @if (!cutKind()) { @if (f.nextStep(x); as n) {
            <p class="f-next" [class.f-warn]="n.warn" [class.f-wait]="n.wait"><i class="bi" [class]="n.wait ? 'bi-hourglass-split' : n.warn ? 'bi-exclamation-triangle' : 'bi-arrow-right-circle'" aria-hidden="true"></i> {{ n.text }}</p>
            <div class="a-buttons f-left">
              @if (n.label) { <a class="t-btn t-primary" [routerLink]="n.link ?? []" [queryParams]="n.link ? {} : n.query"><i class="bi {{ n.icon }}" aria-hidden="true"></i> {{ n.label }}</a> }
              @if (x.state === 'planned' && !stages().length) { <button type="button" class="t-btn t-second t-danger" (click)="remove()">{{ sure() === 'remove' ? t.l('Really drop the plan?', 'Plan wirklich verwerfen?') : t.l('Drop the plan', 'Plan verwerfen') }}</button> }
              @if (!n.wait && others().length) { <span class="f-others">{{ t.l('or', 'oder') }} @for (k of others(); track k; let last = $last) { <a class="t-textlink" [routerLink]="[]" [queryParams]="{ cut: k }">{{ cutLabel(k) }}</a>@if (!last) { <span aria-hidden="true"> · </span> } }</span> }
            </div>
          } }
        </section>

        <div class="f-split"><div class="f-col">
        @if (cutKind(); as k) {
          <form class="t-card f-cut" (submit)="cut($event)">
            <h2><i class="bi" [class]="k === 'final' ? 'bi-rocket-takeoff' : 'bi-people'" aria-hidden="true"></i> {{ cutLabel(k) }}</h2>
            <div class="t-chips" role="group" [attr.aria-label]="t.l('Kind', 'Art')">
              @for (o of kinds(); track o) { <a class="t-pick" [routerLink]="[]" [queryParams]="{ cut: o, from: null }" queryParamsHandling="merge" [attr.aria-pressed]="o === k">{{ kindName(o) }}</a> }
            </div>
            @if (k !== 'final') {
              <fieldset class="f-pickrun"><legend>{{ t.l('From which build?', 'Aus welchem Build?') }}</legend>
                @for (r of candidates().slice(0, showAll() ? 99 : 5); track r.id) {
                  <label [class.f-chosen]="r.id === from()?.id"><input type="radio" name="from" [checked]="r.id === from()?.id" (change)="pickFrom(r.id)" />
                    <span><strong>@if (r.number) { #{{ r.number }} }{{ r.title }}</strong><small><span class="a-mono">{{ r.commit }}</span>@if (r.branch !== x.branch) { · <span class="a-mono">{{ r.branch }}</span> } · {{ ago(r.at) }} · {{ r.actor }}
                      @if (lastStage(); as ls) { @if (commitsSince(r) >= 0) { · {{ commitsSince(r) }} {{ t.l('commits since', 'Commits seit') }} {{ ls.version }} } }
                      @if (r.packages === false) { · <span class="f-amber" [title]="t.l('Igor has no package list of this build', 'Igor hat keine Stückliste dieses Builds')"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ t.l('no package list', 'keine Stückliste') }}</span> }
                      @if (f.devRun().get(r.branch)?.id === r.id) { · <i class="bi bi-broadcast" aria-hidden="true"></i> {{ t.l('testers on development have it', 'Tester auf Entwicklung haben ihn') }} }</small></span></label>
                } @empty { <p class="t-quiet">{{ t.l('No successful build of', 'Kein erfolgreicher Build von') }} <span class="a-mono">{{ x.branch }}</span>. <a class="t-textlink" routerLink="/test/team/releases/runs">{{ t.l('Start one', 'Einen starten') }}</a></p> }
                @if (candidates().length > 5 && !showAll()) { <button type="button" class="t-textlink" (click)="showAll.set(true)">{{ t.l('Older builds', 'Ältere Builds') }} ({{ candidates().length - 5 }})</button> }
              </fieldset>
            } @else {
              @if (rc(); as last) {
                <p class="f-same"><i class="bi bi-shield-check" aria-hidden="true"></i> {{ t.l('Built from', 'Gebaut aus') }} <span class="a-mono">{{ last.commit }}</span>, {{ t.l('the commit of', 'dem Commit von') }} <strong>{{ last.version }}</strong>.
                  {{ t.l('Testers checked exactly these sources; only the version in the images changes.', 'Tester haben genau diese Quellen geprüft; nur die Version in den Images ändert sich.') }}
                  @if (newerCommits() > 0) { <br /><span class="f-amber"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ x.branch }} {{ t.l('is', 'ist') }} {{ newerCommits() }} {{ f.live ? t.l('builds further', 'Builds weiter') : t.l('commits further', 'Commits weiter') }}. {{ t.l('They are not in it – for them, build another release candidate.', 'Die kommen nicht mit – dafür noch einen Release-Kandidaten bauen.') }}</span> }</p>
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
              } @else { <p class="t-error">{{ t.l('A final version is built from a release candidate. Build one for testers first.', 'Eine finale Version wird aus einem Release-Kandidaten gebaut. Zuerst einen für Tester bauen.') }}</p> }
            }
            @if (noPackages()) { <p class="f-amber"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ k === 'final'
              ? t.l('The release candidate was built without a package list, so the final version gets the newest OpenHD packages, not the tested ones.', 'Der Release-Kandidat wurde ohne Stückliste gebaut, die finale Version bekommt also die neuesten OpenHD-Pakete, nicht die getesteten.')
              : t.l('Igor has no package list of this build, so the images get the newest OpenHD packages, not the ones of the build.', 'Igor hat keine Stückliste dieses Builds, die Images bekommen also die neuesten OpenHD-Pakete, nicht die des Builds.') }}</p> }
            @if (needsReason()) { <label>{{ reasonLabel() }}<input [value]="reason()" (input)="reason.set($any($event.target).value)" required maxlength="500" /></label> }
            <label>{{ k === 'final' ? t.l('Release text (for everyone)', 'Release-Text (für alle)') : t.l('What is new in it (for testers)', 'Was ist neu (für Tester)') }}
              <textarea class="a-mono f-editor" rows="12" [value]="notes()" (input)="notes.set($any($event.target).value)"></textarea>
              <small>{{ k === 'final' ? t.l('From the text of the release, plus all betas and release candidates.', 'Aus dem Text des Releases und allen Betas und Release-Kandidaten.') : t.l('Testers read this in the ImageWriter.', 'Das lesen die Tester im ImageWriter.') }}</small></label>
            <p class="a-nobuild"><i class="bi bi-info-circle" aria-hidden="true"></i> {{ what(k) }}</p>
            @if (f.error()) { <p class="t-card t-no" role="alert">{{ f.error() }}</p> }
            <div class="a-buttons"><a class="t-btn t-second" [routerLink]="[]" [queryParams]="{ cut: null, from: null }">{{ t.l('Cancel', 'Abbrechen') }}</a>
              <button type="submit" class="t-btn t-primary" [disabled]="!ready()"><i class="bi bi-hammer" aria-hidden="true"></i> {{ t.l('Build', 'Bauen:') }} {{ f.nextVersion(x, k, from()) }}</button></div>
          </form>
        }

        <section class="a-group">
          <h2>{{ t.l('Betas, release candidates, final', 'Betas, Release-Kandidaten, Final') }}</h2>
          <ul class="f-stages">
            @if (newestOutside(); as o) { <li class="f-s-outside" [class.f-focus]="focus() === o.kind + o.n"><ng-container [ngTemplateOutlet]="outsideRow" [ngTemplateOutletContext]="{ $implicit: o }" /></li> }
            @for (s of stagesNewest(); track s.id) {
              <li [class]="'f-s-' + s.state" [class.f-focus]="focus() === s.id">
                <header><strong class="a-mono">{{ s.version }}</strong> <span class="f-badge" [class]="'f-b-' + s.state">{{ stateName(s) }}</span>
                  <small>{{ s.at | date: 'dd.MM.yyyy HH:mm' }} · {{ s.by }}@if (s.commit) { · {{ t.l('commit', 'Commit') }} <span class="a-mono">{{ s.commit }}</span> }
                    @if (s.from) { · {{ t.l('from build', 'aus Build') }} #{{ f.run(s.from)?.number || s.from }} }
                    @if (s.run && s.run !== s.from) { · {{ t.l('built as', 'gebaut als') }} #{{ f.run(s.run)?.number || s.run }} }
                    @if (s.pinned) { · <span class="f-pinned" [title]="t.l('Same OpenHD packages as the build it was made from', 'Dieselben OpenHD-Pakete wie im Build, aus dem sie entstand')"><i class="bi bi-lock" aria-hidden="true"></i> {{ t.l('packages as tested', 'Pakete wie getestet') }}</span> }
                    @else if (s.from) { · <span class="f-amber">{{ t.l('newest packages', 'neueste Pakete') }}</span> }</small></header>
                @if (s.kind !== 'final' && s.state === 'testing') {
                  <p class="f-conf">@for (c of f.confirmations(s); track c.device) { <span [class]="tone(c)" [title]="deviceName(c.device)">
                    <i class="bi" [class]="toneIcon(c)" aria-hidden="true"></i> {{ deviceName(c.device) }}</span> }</p>
                }
                @if (canGoOut(s)) { <div class="f-gate">
                  @if (s.state === 'failed') { <p class="f-red">{{ t.l('Its build failed.', 'Der Build ist fehlgeschlagen.') }}@if (s.devices?.length) { {{ t.l('Files came for:', 'Dateien kamen für:') }} {{ deviceNames(s.devices) }}. }</p> }
                  @if (s.missing?.length) { <p class="f-amber f-missing"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ t.l('Nothing for', 'Nichts für') }} {{ deviceNames(s.missing) }}. {{ t.l('The version before it had it, or the upload broke off.', 'Die Version davor hatte es, oder der Upload brach ab.') }}</p> }
                  @else if (s.state === 'ready') { <p class="f-green"><i class="bi bi-check-circle-fill" aria-hidden="true"></i> {{ t.l('Built and checked, for every device of the version before.', 'Gebaut und geprüft, für alle Geräte der Version davor.') }}</p> }
                  @if (s.kind === 'final' || notWhole(s)) {
                    @if (notWhole(s)) { <label>{{ t.l('Why let it out anyway?', 'Warum trotzdem freigeben?') }}<input [value]="outReason()" (input)="outReason.set($any($event.target).value)" maxlength="500" /></label> }
                    <div class="a-buttons f-left"><button type="button" class="t-btn t-primary" [disabled]="letting() || (notWhole(s) && !outReason().trim())" (click)="letOut(s)"><i class="bi" [class]="s.kind === 'final' ? 'bi-rocket-takeoff' : 'bi-people'" aria-hidden="true"></i> {{ outLabel(s) }}</button></div>
                  } @else { <p class="t-quiet">{{ t.l('Goes to testers in a moment.', 'Geht gleich an die Tester.') }}</p> }
                </div> }
                @if (s.overrideReason) { <p class="f-amber">{{ t.l('Reason given:', 'Begründung:') }} „{{ s.overrideReason }}“</p> }
                @if (s.state === 'planned') { <p class="t-quiet">{{ t.l('Only its name exists: no build was ever started.', 'Es gibt nur den Namen: Ein Build wurde nie gestartet.') }}</p> }
                @else if (s.state === 'empty') { <p class="t-quiet">{{ t.l('Its build is through, but none of its files came to Igor. Its log on GitHub says why.', 'Ihr Build ist durch, aber keine Datei kam bei Igor an. Warum, steht im Protokoll auf GitHub.') }}</p> }
                @else { <details [open]="focus() === s.id"><summary>{{ t.l('Text and files', 'Text und Dateien') }}</summary>
                  <div class="a-md" [innerHTML]="md(s.notes)"></div>
                  <ul class="f-files">@for (x2 of f.run(s.run)?.files ?? []; track x2.file) { <li class="a-mono">{{ x2.file }}</li> } @empty { <li class="t-quiet">{{ s.state === 'building' ? t.l('Being built …', 'Wird gebaut …') : t.l('No files.', 'Keine Dateien.') }}</li> }</ul></details> }
                @if (s.state !== 'out' && s.state !== 'withdrawn') { <div class="a-buttons f-left"><button type="button" class="t-btn t-second t-danger" (click)="withdraw(s)">{{ sure() === s.id ? sureText(s) : s.state === 'planned' || s.state === 'empty' ? t.l('Drop it', 'Verwerfen') : t.l('Withdraw', 'Zurückziehen') }}</button></div> }
              </li>
            }
            @if (!stages().length && !outside().length) { <li class="t-quiet">{{ t.l('Nothing for testers yet.', 'Noch nichts für Tester.') }}</li> }
          </ul>
          @if (olderOutside().length) {
            <details class="f-folded" [open]="olderFocused()"><summary>{{ t.l('Earlier ones, only on GitHub', 'Frühere, nur auf GitHub') }}: {{ olderOutside().length }}</summary>
              <ul class="f-outs">@for (o of olderOutside(); track o.kind + o.n) { <li class="f-outrow" [class.f-focus]="focus() === o.kind + o.n"><ng-container [ngTemplateOutlet]="outsideRow" [ngTemplateOutletContext]="{ $implicit: o }" /></li> }</ul></details>
          }
        </section>

        <section class="t-card f-notes" id="text">
          <h2 class="f-h2"><i class="bi bi-journal-text" aria-hidden="true"></i> {{ t.l('Release text', 'Release-Text') }}
            <small>{{ x.state === 'released' ? t.l('visible to everyone', 'für alle sichtbar') : t.l('draft, goes out with the final version', 'Entwurf, erscheint mit der finalen Version') }}</small>
            <span class="t-tabs f-h2link" role="group" [attr.aria-label]="t.l('Release text', 'Release-Text')">
              <button type="button" [attr.aria-pressed]="editing()" (click)="editing.set(true)"><i class="bi bi-pencil" aria-hidden="true"></i> {{ t.l('Write', 'Schreiben') }}</button>
              <button type="button" [attr.aria-pressed]="!editing()" (click)="editing.set(false)"><i class="bi bi-eye" aria-hidden="true"></i> {{ t.l('Preview', 'Vorschau') }}</button></span></h2>
          @if (editing()) {
            <textarea class="a-mono f-editor" rows="16" [value]="draft()" (input)="draft.set($any($event.target).value)" [attr.aria-label]="t.l('Release text in Markdown', 'Release-Text in Markdown')" placeholder="## {{ x.version }}{{ x.title ? ' – ' + x.title : '' }}&#10;&#10;- …"></textarea>
            <small>Markdown · {{ t.l('the betas and release candidates add their own “what is new” when they are built', 'Betas und Release-Kandidaten bekommen beim Bauen ihr eigenes „Was ist neu“') }}</small>
          } @else if (draft().trim()) { <div class="a-md f-notesview" [innerHTML]="md(draft())"></div> }
          @else { <p class="t-quiet">{{ t.l('No text yet.', 'Noch kein Text.') }}</p> }
          <div class="a-buttons f-left">
            <button type="button" class="t-btn t-primary" [disabled]="draft() === x.notes" (click)="saveNotes()">{{ t.l('Save text', 'Text speichern') }}</button>
            <button type="button" class="t-btn t-second" [disabled]="drafting()" (click)="suggest()"><i class="bi bi-magic" aria-hidden="true"></i> {{ drafting() ? t.l('Collecting …', 'Sammle …') : t.l('Suggest a text', 'Text vorschlagen') }}</button>
            @if (draft() !== x.notes) { <span class="f-amber f-unsaved">{{ t.l('not saved', 'nicht gespeichert') }}</span> }
          </div>
          @if (sources()) { <p class="t-quiet">{{ sources() }}</p> }
        </section>

        </div>
        <section class="a-group f-aside">
          <h2 class="f-h2">Builds <b class="t-count">{{ runs().length }}</b> <a class="t-textlink f-h2link" routerLink="/test/team/releases/runs">{{ t.l('All builds', 'Alle Builds') }} →</a></h2>
          @for (g of runGroups(); track g.key) {
            <h3 class="f-h3">{{ g.label }} <b class="t-count">{{ g.runs.length }}</b></h3>
            <ul class="a-list a-runs">
              @for (r of g.runs.slice(0, 4); track r.id) {
                <li [class]="'a-' + (r.status === 'queued' ? 'waiting' : r.status)"><span class="a-name"><i class="bi" [class]="r.status === 'ok' ? 'bi-check-circle' : r.status === 'failed' ? 'bi-x-octagon' : r.status === 'cancelled' ? 'bi-slash-circle' : 'bi-arrow-repeat'" aria-hidden="true"></i>
                  <span><strong>@if (r.number) { #{{ r.number }} }{{ r.title }}</strong><small><span class="a-mono">{{ r.branch }}</span> · {{ ago(r.at) }} @if (r.version) { · <span class="a-mono">{{ r.version }}</span> }</small></span></span></li>
              }
            </ul>
          } @empty { <p class="t-quiet">{{ t.l('No builds yet.', 'Noch keine Builds.') }}</p> }
        </section>
        </div>
      } @else if (!f.loaded()) { <p class="t-quiet">{{ t.l('Loading …', 'Lädt …') }}</p>
      } @else { <p class="t-quiet">{{ t.l('No such release.', 'Dieses Release gibt es nicht.') }} <a class="t-textlink" routerLink="/test/team/releases">Releases</a></p> }

      <ng-template #outsideRow let-o>
        <header><strong class="a-mono">{{ o.label }}</strong> <span class="f-badge">{{ t.l('only on GitHub', 'nur auf GitHub') }}</span>
          <small>{{ t.l('built', 'gebaut') }} {{ ago(o.at) }}@if (o.runs.length > 1) { · {{ o.runs.length }} {{ t.l('builds', 'Builds') }} } · {{ o.runs[0].actor }}@if ((o.from ?? o.runs[0]).url; as url) { · <a class="t-textlink" [href]="url" target="_blank" rel="noopener">GitHub <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a> }@if (!o.from) { · <span class="f-red">{{ t.l('no build of it succeeded', 'kein Build davon war erfolgreich') }}</span> }</small></header>
      </ng-template>
    </main>`,
})
export class FlowRelease {
  readonly t = inject(TesterStore); readonly f = inject(FlowStore); private readonly rs = inject(ReleaseStore);
  private readonly route = inject(ActivatedRoute); private readonly router = inject(Router); private readonly here = inject(TeamHere);
  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly target = computed(() => this.f.target(this.params().get('id') ?? ''));
  readonly stages = computed(() => { const x = this.target(); return x ? this.f.stages().filter(s => s.target === x.id).sort(compareStage) : []; });
  readonly outside = computed(() => { const x = this.target(); return x ? this.f.outside(x) : []; });
  /** Newer than everything testers got: that is what matters now. The rest is history. */
  readonly newestOutside = computed(() => {
    const o = this.outside().at(-1), got = this.lastStage();
    return o && (!got || RANK[o.kind] > RANK[got.kind] || (o.kind === got.kind && o.n > got.n)) ? o : undefined;
  });
  readonly olderOutside = computed(() => [...this.outside()].reverse().filter(o => o !== this.newestOutside()));
  readonly olderFocused = computed(() => this.olderOutside().some(o => o.kind + o.n === this.focus()));
  readonly rungs = computed(() => ladder(this.stages(), this.outside(), this.t.l('built on GitHub, not in Igor', 'auf GitHub gebaut, nicht in Igor')));
  /** Nothing else can be built until the one under way is through */
  readonly waiting = computed(() => this.stages().some(s => s.state === 'building' || s.state === 'failed' || s.state === 'ready'));
  /** What else can be built next, apart from what the main button does: no beta after a release candidate, the final version only from one */
  readonly others = computed(() => {
    const x = this.target(); if (!x || this.waiting()) return [];
    const top = Math.max(-1, ...this.stages().filter(s => s.state === 'testing').map(s => RANK[s.kind]), ...this.outside().map(o => RANK[o.kind]));
    return this.kinds().filter(k => k !== this.f.nextKind(x) && RANK[k] >= top && (k !== 'final' || !!this.rc()));
  });
  readonly stagesNewest = computed(() => [...this.stages()].reverse());
  readonly focus = computed(() => this.query().get('stage'));
  readonly runs = computed(() => { const x = this.target(); return x ? this.f.runs().filter(r => !r.check && this.f.targetOf(r).target?.id === x.id).sort((a, b) => b.at - a.at) : []; });
  /** Runs of the release: stage builds, runs of its branch, feature branches that go into it */
  readonly runGroups = computed(() => {
    const x = this.target(), rs = this.runs(); if (!x) return [];
    return [
      { key: 'stage', label: this.t.l('Started by Igor', 'Von Igor gestartet'), runs: rs.filter(r => r.stage) },
      { key: 'branch', label: this.t.l(`From ${x.branch}`, `Aus ${x.branch}`), runs: rs.filter(r => !r.stage && r.branch === x.branch) },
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
  /** The last one testers could get */
  readonly lastStage = computed(() => this.stages().filter(s => s.state !== 'withdrawn' && !idle(s)).at(-1));
  readonly rc = computed(() => this.stages().filter(s => s.kind === 'rc' && s.state === 'testing').at(-1));
  readonly reason = signal(''); readonly sure = signal('');
  /** Why a stage goes out that is not whole; only one can be waiting at a time */
  readonly outReason = signal(''); readonly letting = signal(false);
  readonly canGoOut = canGoOut; readonly notWhole = notWhole;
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
    if (gate && this.noPackages()) return this.t.l('Not every device is confirmed, and the packages are not the tested ones. Why build it anyway?', 'Nicht jedes Gerät ist bestätigt, und die Pakete sind nicht die getesteten. Warum trotzdem bauen?');
    if (gate) return this.t.l('Not every device is confirmed. Why build it anyway?', 'Nicht jedes Gerät ist bestätigt. Warum trotzdem bauen?');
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

  kindName(k: StageKind): string { return { beta: 'Beta', rc: this.t.l('Release candidate', 'Release-Kandidat'), final: this.t.l('Final', 'Final') }[k]; }
  ahead(): StageKind[] {
    const top = Math.max(-1, ...this.stages().map(s => RANK[s.kind]), ...this.outside().map(s => RANK[s.kind]));
    return this.kinds().filter(k => RANK[k] > top);
  }
  cutLabel(k: StageKind): string {
    const x = this.target(); if (!x) return '';
    const v = this.f.nextVersion(x, k, k === this.cutKind() ? this.from() : undefined);
    return k === 'final' ? this.t.l(`Build the final ${v}`, `Finale ${v} bauen`) : this.t.l(`Build ${v} for testers`, `${v} für Tester bauen`);
  }
  stateName(s: Stage): string {
    return { planned: this.t.l('never built', 'nie gebaut'), failed: this.t.l('build failed', 'Build fehlgeschlagen'), empty: this.t.l('nothing arrived', 'nichts angekommen'), building: this.t.l('being built', 'wird gebaut'), ready: this.t.l('built, not out', 'gebaut, nicht freigegeben'), testing: this.t.l('with testers', 'bei Testern'), out: this.t.l('released', 'veröffentlicht'), withdrawn: this.t.l('withdrawn', 'zurückgezogen') }[s.state];
  }
  what(k: StageKind): string {
    const x = this.target(), wf = this.f.workflows().find(w => w.branches.includes(x?.branch ?? ''))?.name ?? this.t.l('the workflow of the build', 'den Workflow des Builds');
    const v = x ? this.f.nextVersion(x, k, this.from()) : '', commit = k === 'final' ? this.rc()?.commit : this.from()?.commit;
    return k === 'final'
      ? this.t.l(`Igor starts ${wf} on commit ${commit ?? '…'} with version ${v}. Nobody gets it yet: once all images are here, you release ${v} on this page.`,
        `Igor startet ${wf} auf Commit ${commit ?? '…'} mit Version ${v}. Das bekommt noch niemand: Sind alle Images da, gibst du ${v} auf dieser Seite frei.`)
      : this.t.l(`Igor starts ${wf} on commit ${commit ?? '…'} with version ${v} written into the images. Once all of them are here and checked, testers get it (channel “testing”). The build it comes from is kept.`,
        `Igor startet ${wf} auf Commit ${commit ?? '…'}, mit Version ${v} in den Images. Sobald alle da und geprüft sind, bekommen Tester sie (Kanal „Testing“). Der Build, aus dem sie entsteht, bleibt erhalten.`);
  }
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
  deviceNames(ds: string[] | undefined): string { return (ds ?? []).map(d => this.deviceName(d)).join(', '); }
  outLabel(s: Stage): string {
    if (this.sure() === 'out' + s.id) return s.kind === 'final' ? this.t.l('Really? This cannot be taken back', 'Wirklich? Das lässt sich nicht zurücknehmen') : this.t.l('Really hand it out?', 'Wirklich ausgeben?');
    return s.kind === 'final' ? this.t.l(`Release ${s.version} to everyone`, `${s.version} für alle freigeben`) : this.t.l(`Give ${s.version} to testers`, `${s.version} an Tester geben`);
  }
  async letOut(s: Stage): Promise<void> {
    if (this.sure() !== 'out' + s.id) { this.sure.set('out' + s.id); return; }
    this.sure.set(''); this.letting.set(true);
    const done = await this.f.letOut(s, notWhole(s) ? this.outReason().trim() : undefined);
    this.letting.set(false);
    if (done) { this.outReason.set(''); this.told.set(''); }
  }
  sureText(s: Stage): string {
    return idle(s) ? this.t.l('Really drop it?', 'Wirklich verwerfen?') : s.state === 'testing' ? this.t.l('Really? Testers stop getting it', 'Wirklich? Tester bekommen sie dann nicht mehr')
      : this.t.l('Really? What is built is not taken', 'Wirklich? Der Build wird dann nicht angenommen');
  }
  withdraw(s: Stage): void { if (this.sure() !== s.id) { this.sure.set(s.id); return; } this.sure.set(''); void this.f.withdraw(s); }
  /** Pull requests merged since the last version, from Igor (by the newest stage), under what is written already */
  async suggest(): Promise<void> {
    const x = this.target(); if (!x) return;
    const stage = this.lastStage();
    if (this.f.live && !stage) { this.sources.set(this.t.l('Suggestions come with the first beta or release candidate for testers.', 'Vorschläge gibt es ab der ersten Beta oder dem ersten Release-Kandidaten für Tester.')); return; }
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
    const s = await this.f.cut(x, k, src, this.notes(), this.needsReason() ? this.reason().trim() : undefined);
    if (!s) return;
    this.reason.set(''); this.told.set(s.message);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { stage: s.id } });
  }
}
