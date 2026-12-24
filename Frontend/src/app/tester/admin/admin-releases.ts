import { DatePipe } from '@angular/common';
import { ReleasesNav } from './releases-nav';
import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { IMAGES, LineStatus, Release, ReleaseLine, ReleaseStore, Run, compareVersions, productOf, runState } from './release-store';

interface Group { key: string; label: string; releases: Release[]; line?: ReleaseLine; more?: number; }
const NIGHTLIES = 5;

/** Every version in one place: what is being prepared, what testers have, what is out, and dev builds by branch. */
@Component({
  selector: 'app-admin-releases',
  imports: [DatePipe, RouterLink, ReleasesNav],
  template: `
    <main>
      <app-releases-nav view="versions" [product]="product()" />
      @if (app()) {
        <p class="t-quiet a-channels">{{ t.l('Update channels: the app offers released versions to everyone. Testers can choose “testing” or “development” in its settings and then also get those builds. A channel includes the more stable ones. Move a build up by its page.',
          'Update-Kanäle: Die App bietet allen die veröffentlichten Versionen an. Tester können in seinen Einstellungen „Testing“ oder „Entwicklung“ wählen und bekommen dann auch diese Builds. Ein Kanal enthält immer auch die stabileren. Einen Build hebt man auf seiner Seite eine Stufe höher.') }}</p>
      }
      @if (!planning()) {
        <header class="t-head">@if (app()) { <span></span> } @else { <p class="t-quiet">{{ t.l('Every single version, nightly builds included. Releases are planned and built under', 'Jede einzelne Version, auch Nightly-Builds. Releases plant und baut man unter') }} <a class="t-textlink" routerLink="/test/team/releases">Releases</a>.</p> }
          @if (app()) { <button type="button" class="t-btn t-primary" (click)="openPlan()"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ app() ? t.l('Plan the next version', 'Nächste Version planen') : t.l('Plan the next release', 'Nächstes Release planen') }}</button> }</header>
      } @else {
        <form class="t-card a-edit a-plan" (submit)="plan($event)">
          <h2>{{ app() ? t.l('Plan a version', 'Version planen') : t.l('Plan a release', 'Release planen') }}</h2>
          @if (lines().length) {
            <label>{{ t.l('Release line', 'Release-Linie') }}<select [value]="planLine()" (change)="pickLine($any($event.target).value)">
              @for (l of lines(); track l.id) { <option [value]="l.slug" [selected]="l.slug === planLine()">{{ l.name }} · {{ statusName(l.status) }}</option> }
              <option value="" [selected]="!planLine()">{{ t.l('no line', 'keine Linie') }}</option>
            </select><small><a class="t-textlink" routerLink="/test/admin/lines" [queryParams]="{ product: product(), new: '1' }">{{ t.l('New line …', 'Neue Linie …') }}</a></small></label>
          } @else {
            <p class="a-wide t-quiet">{{ t.l('No release lines yet: versions are sorted by channel only.', 'Noch keine Release-Linien: Versionen stehen nur nach Kanal sortiert.') }} <a class="t-textlink" routerLink="/test/admin/lines" [queryParams]="{ product: product(), new: '1' }">{{ t.l('Create the first line', 'Erste Linie anlegen') }}</a></p>
          }
          <label>{{ t.l('Version', 'Version') }}<input class="a-mono" [value]="planVersion()" (input)="planVersion.set($any($event.target).value)" pattern="[A-Za-z0-9][A-Za-z0-9._\\-]*" required />
            @if (fitting(); as f) { <small class="a-warnline">{{ t.l('Does not start with', 'Beginnt nicht mit') }} {{ f }}{{ t.l(', but stays in the chosen line.', ', bleibt aber in der gewählten Linie.') }}</small> }</label>
          <label>{{ t.l('Title (optional)', 'Titel (freiwillig)') }}<input [value]="planTitle()" (input)="planTitle.set($any($event.target).value)" placeholder="Albatros" maxlength="255" /></label>
          <label>{{ t.l('Branch (optional)', 'Branch (freiwillig)') }}<input class="a-mono" [value]="planBranch()" (input)="planBranch.set($any($event.target).value)" [placeholder]="chosenLine()?.branch || 'dev-release'" />
            @if (chosenLine()?.branch && !planBranch()) { <small>{{ t.l('empty: the branch of the line', 'leer: der Branch der Linie') }}</small> }</label>
          <p class="a-wide a-nobuild"><i class="bi bi-info-circle" aria-hidden="true"></i> {{ t.l('Planning builds nothing. The release waits as “planned”: write its text, then start a build on its page when you are ready.',
            'Planen baut nichts. Das Release wartet als „geplant“: Text schreiben, dann auf seiner Seite einen Build starten, wenn es so weit ist.') }}
            @if (!app()) { {{ t.l('The version is written into the images; test builds differ only by build number, so what testers checked is exactly what goes out.', 'Die Version wird in die Images geschrieben; Test-Builds unterscheiden sich nur in der Build-Nummer, so geht genau das raus, was Tester geprüft haben.') }} }</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="closePlan()">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary" [disabled]="!planVersion().trim()">{{ t.l('Plan', 'Planen') }}</button></div>
        </form>
      }
      @if (r.error()) { <p class="t-error" role="alert">{{ r.error() }}</p> }

      @for (g of groups(); track g.key) {
        <section class="a-group">
          <h2>@if (g.line; as l) { <a [routerLink]="['/test/admin/lines', l.id]">{{ g.label }}</a> <span class="t-tag a-line-{{ l.status.toLowerCase() }}">{{ statusName(l.status) }}</span>@if (l.branch) { <small class="a-mono">{{ l.branch }}</small> } } @else { {{ g.label }} }</h2>
          <ul class="a-list a-releases">
            @for (x of g.releases; track x.id) {
              <li>
                <a class="a-name" [routerLink]="['/test/team/releases', x.id]"><i class="bi" [class]="icon(x)" aria-hidden="true"></i><span>
                  <strong>{{ x.version }}@if (x.title) { – {{ x.title }} }@if (x.status === 'DRAFT') { <ng-container>&ngsp;</ng-container><span class="t-tag a-draft">{{ x.files.length ? t.l('not published', 'nicht veröffentlicht') : t.l('planned', 'geplant') }}</span> }</strong>
                  <small>{{ (x.publishedAt ?? x.createdAt) | date: 'yyyy-MM-dd' }}@if (x.branch) { · <span class="a-mono">{{ x.branch }}</span> } · {{ live(x) }} {{ live(x) === 1 ? t.l('file', 'Datei') : t.l('files', 'Dateien') }}@if (builds(x); as b) { · {{ t.l('build', 'Build') }} {{ b }} }</small></span></a>
                @if (lastRun(x); as run) { <a class="a-run" [class]="'a-' + state(run)" [href]="run.url" target="_blank" rel="noopener"><i class="bi" [class]="runIcon(run)" aria-hidden="true"></i> {{ stateLabel(run) }}</a> }
              </li>
            }
          </ul>
          @if (g.line && g.line.supported && !g.releases.length) { <p class="t-quiet">{{ t.l('Nothing planned in this line yet.', 'In dieser Linie ist noch nichts geplant.') }} @if (app()) { <button type="button" class="t-textlink" (click)="openPlan(g.line.slug)">{{ t.l('Plan', 'Planen') }} {{ r.nextVersion(g.line) }}</button> } @else { <a class="t-textlink" routerLink="/test/team/releases" [queryParams]="{ plan: '1', line: g.line.slug }">{{ t.l('Plan', 'Planen') }} {{ r.nextVersion(g.line) }}</a> }</p> }
          @if (g.more) { <a class="t-textlink" [routerLink]="['/test/admin/lines', g.line!.id]">{{ g.more }} {{ t.l('older dev builds', 'ältere Dev-Builds') }} →</a> }
        </section>
      } @empty { <p class="t-quiet">{{ t.l('No releases yet.', 'Noch keine Releases.') }}</p> }
    </main>`,
})
export class AdminReleases {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly product = computed(() => this.query().get('product') || IMAGES);
  readonly app = computed(() => this.product() !== IMAGES);
  private readonly mine = computed(() => this.r.releases().filter(x => productOf(x) === this.product()));
  readonly lines = computed(() => this.r.linesOf(this.product()).filter(l => l.supported));
  constructor() { void this.r.load(); }

  // Planning: open by the button, by "+ New" (?plan=1) or from a line (?plan=1&line=3.0); the address says what is open
  readonly planning = computed(() => this.query().get('plan') === '1');
  readonly planLine = linkedSignal(() => {
    const asked = this.query().get('line'), all = this.lines();
    if (asked !== null && (asked === '' || all.some(l => l.slug === asked))) return asked;
    // Most plans are for the next big release, otherwise the stable line
    return (all.find(l => l.status === 'DEVELOPMENT') ?? all.find(l => l.status === 'STABLE') ?? all[0])?.slug ?? '';
  });
  readonly chosenLine = computed(() => this.lines().find(l => l.slug === this.planLine()));
  readonly planVersion = linkedSignal(() => { const l = this.chosenLine(); return l ? this.r.nextVersion(l) : this.suggestion(); });
  readonly planTitle = signal(''); readonly planBranch = signal('');
  /** A typed version that does not fit the chosen line: said, as it stays in that line all the same */
  readonly fitting = computed(() => {
    const v = this.planVersion().trim(), l = this.chosenLine();
    return v && l && !v.startsWith(l.prefix) ? l.prefix : '';
  });
  openPlan(line?: string): void { void this.router.navigate([], { relativeTo: this.route, queryParams: { plan: '1', ...(line !== undefined ? { line } : {}) }, queryParamsHandling: 'merge' }); }
  closePlan(): void { this.planTitle.set(''); this.planBranch.set(''); void this.router.navigate([], { relativeTo: this.route, queryParams: { plan: null, line: null }, queryParamsHandling: 'merge' }); }
  pickLine(slug: string): void { this.planLine.set(slug); }

  /** The next minor version after the newest release */
  readonly suggestion = computed(() => {
    if (this.app()) {
      // Apps count their builds: the next number after the newest one
      const top = this.mine().map(x => x.version.split('.').map(Number)).filter(v => v.length === 3 && v.every(n => !isNaN(n)))
        .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
      return top ? `${top[0]}.${top[1]}.${top[2] + 1}` : '';
    }
    const out = this.mine().filter(x => x.channel === 'RELEASE').map(x => x.version.split(/[.-]/).map(Number)).filter(v => v.length >= 2 && v.every(n => !isNaN(n)));
    const top = out.sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
    return top ? `${top[0]}.${top[1] + 1}.0` : '';
  });

  /** With release lines: one section per line, stable first; what belongs to none below, by channel */
  readonly groups = computed(() => {
    const lines = this.r.linesOf(this.product());
    if (!lines.length) return this.byChannel(this.mine());
    const when = (x: Release) => x.publishedAt ?? x.createdAt;
    // What is being prepared, then what testers have, then what is out, then dev builds
    const rank = (x: Release) => x.status === 'DRAFT' ? 0 : { TESTING: 1, RELEASE: 2, NIGHTLY: 3 }[x.channel];
    const out: Group[] = lines.map(l => {
      const own = this.mine().filter(x => x.line === l.slug)
        .sort((a, b) => rank(a) - rank(b) || when(b).localeCompare(when(a)) || compareVersions(b.version, a.version));
      // Dev builds pile up: the newest few here, all on the page of the line
      const nightlies = own.filter(x => x.channel === 'NIGHTLY'), shown = new Set(nightlies.slice(0, NIGHTLIES).map(x => x.id));
      return { key: 'l-' + l.id, label: l.name, line: l, releases: own.filter(x => x.channel !== 'NIGHTLY' || shown.has(x.id)), more: Math.max(0, nightlies.length - NIGHTLIES) };
    }).filter(g => g.releases.length || g.line!.supported);
    const rest = this.byChannel(this.mine().filter(x => !x.line || !lines.some(l => l.slug === x.line)));
    return [...out, ...rest.map(g => ({ ...g, label: `${g.label} · ${this.t.l('no line', 'ohne Linie')}` }))];
  });
  statusName(s: LineStatus): string {
    return { DEVELOPMENT: this.t.l('in development', 'in Entwicklung'), STABLE: this.t.l('stable', 'stabil'), MAINTENANCE: this.t.l('fixes only', 'nur Fixes'), ENDED: this.t.l('ended', 'beendet') }[s];
  }

  private byChannel(all: Release[]): Group[] {
    const g: Group[] = [
      { key: 'work', label: this.t.l('Being prepared and tested', 'In Vorbereitung und im Test'), releases: all.filter(x => x.channel === 'TESTING') },
      { key: 'out', label: this.t.l('Released', 'Veröffentlicht'), releases: all.filter(x => x.channel === 'RELEASE') },
    ];
    const branches = new Map<string, Release[]>();
    if (this.app()) { g.push({ key: 'dev', label: this.t.l('Development builds', 'Entwicklungs-Builds'), releases: all.filter(x => x.channel === 'NIGHTLY') }); return g.filter(x => x.releases.length); }
    for (const x of all.filter(y => y.channel === 'NIGHTLY')) branches.set(x.branch ?? '', [...(branches.get(x.branch ?? '') ?? []), x]);
    for (const [b, list] of [...branches].sort((a, c) => (a[0] === 'dev-release' ? -1 : c[0] === 'dev-release' ? 1 : a[0].localeCompare(c[0]))))
      g.push({ key: 'n-' + b, label: `${this.t.l('Dev builds', 'Dev-Builds')} · ${b || this.t.l('branch unknown', 'Branch unbekannt')}`, releases: list });
    return g.filter(x => x.releases.length);
  }

  live(x: Release): number { return x.files.filter(f => !f.trashed).length; }
  builds(x: Release): string { return [...new Set(x.files.filter(f => !f.trashed && f.build).map(f => f.build!.split('-')[0]))].join(', '); }
  icon(x: Release): string { return x.channel === 'RELEASE' ? 'bi-rocket-takeoff' : x.channel === 'TESTING' ? 'bi-clipboard-check' : 'bi-moon-stars'; }
  lastRun(x: Release): Run | undefined { return this.r.runsOf(x.id)[0]; }
  state(run: Run) { return runState(run); }
  runIcon(run: Run): string { return { running: 'bi-arrow-repeat', waiting: 'bi-hourglass', ok: 'bi-check-circle', failed: 'bi-x-octagon', cancelled: 'bi-slash-circle' }[runState(run)]; }
  stateLabel(run: Run): string {
    const s = runState(run);
    return { running: this.t.l('building', 'baut'), waiting: this.t.l('waiting', 'wartet'), ok: this.t.l('built', 'gebaut'), failed: this.t.l('build failed', 'Build fehlgeschlagen'), cancelled: this.t.l('cancelled', 'abgebrochen') }[s];
  }

  async plan(event: Event): Promise<void> {
    event.preventDefault();
    const made = await this.r.plan({ version: this.planVersion().trim(), title: this.planTitle().trim(), branch: this.planBranch().trim() || undefined, channel: 'TESTING', product: this.product(), line: this.planLine() });
    if (made) { this.planTitle.set(''); this.planBranch.set(''); void this.router.navigate(['/test/team/releases', made.id]); }
  }
}
