import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { IMAGES, LineStatus, Release, ReleaseLine, ReleaseStore, Run, compareVersions, productOf, runState } from './release-store';

interface Group { key: string; label: string; releases: Release[]; line?: ReleaseLine; more?: number; }
const NIGHTLIES = 5;

/** Every version in one place: what is being prepared, what testers have, what is out, and dev builds by branch. */
@Component({
  selector: 'app-admin-releases',
  imports: [AdminMe, DatePipe, RouterLink],
  template: `
    <main>
      <nav class="t-views" [attr.aria-label]="t.l('Product', 'Produkt')">
        @for (p of r.products(); track p.slug) { <a [routerLink]="[]" [queryParams]="{ product: p.slug }" [attr.aria-current]="product() === p.slug ? 'page' : null"><i class="bi {{ p.icon }}" aria-hidden="true"></i>&nbsp;{{ p.name }}</a> }
        <a routerLink="/test/admin/apps" class="a-addapp" [attr.aria-label]="t.l('Apps', 'Apps')"><i class="bi bi-plus-square" aria-hidden="true"></i></a>
      </nav>
      @if (app()) {
        <p class="t-quiet a-channels">{{ t.l('Update channels: the app offers released versions to everyone. Testers can choose “testing” or “development” in its settings and then also get those builds. A channel includes the more stable ones. Move a build up by its page.',
          'Update-Kanäle: Die App bietet allen die veröffentlichten Versionen an. Tester können in seinen Einstellungen „Testing“ oder „Entwicklung“ wählen und bekommen dann auch diese Builds. Ein Kanal enthält immer auch die stabileren. Einen Build hebt man auf seiner Seite eine Stufe höher.') }}</p>
      }
      <header class="t-head"><app-admin-me />
        <button type="button" class="t-btn t-primary" (click)="planning.set(!planning())"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ app() ? t.l('Plan the next version', 'Nächste Version planen') : t.l('Plan the next release', 'Nächstes Release planen') }}</button></header>
      @if (planning()) {
        <form class="t-card a-edit" (submit)="plan($event, version.value, title.value, branch.value)">
          <label>{{ t.l('Version', 'Version') }}<input #version class="a-mono" [placeholder]="suggestion()" [value]="suggestion()" pattern="[A-Za-z0-9][A-Za-z0-9._\\-]*" required /></label>
          <label>{{ t.l('Title (optional)', 'Titel (freiwillig)') }}<input #title placeholder="Albatros" maxlength="255" /></label>
          <label>{{ t.l('Branch (optional)', 'Branch (freiwillig)') }}<input #branch class="a-mono" placeholder="dev-release" /></label>
          @if (!app()) { <p class="t-quiet">{{ t.l('The version is written into the images when they are built. Test builds of this release all carry it; they differ by build number. So what testers checked is exactly what goes out.',
            'Die Version wird beim Bauen in die Images geschrieben. Alle Test-Builds dieses Releases tragen sie und unterscheiden sich nur in der Build-Nummer. So geht genau das raus, was die Tester geprüft haben.') }}</p> }
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="planning.set(false)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Plan', 'Planen') }}</button></div>
        </form>
      }
      @if (r.error()) { <p class="t-error" role="alert">{{ r.error() }}</p> }

      @for (g of groups(); track g.key) {
        <section class="a-group">
          <h2>@if (g.line; as l) { <a [routerLink]="['/test/admin/lines', l.id]">{{ g.label }}</a> <span class="t-tag a-line-{{ l.status.toLowerCase() }}">{{ statusName(l.status) }}</span>@if (l.branch) { <small class="a-mono">{{ l.branch }}</small> } } @else { {{ g.label }} }</h2>
          <ul class="a-list a-releases">
            @for (x of g.releases; track x.id) {
              <li>
                <a class="a-name" [routerLink]="['/test/admin/releases', x.id]"><i class="bi" [class]="icon(x)" aria-hidden="true"></i><span>
                  <strong>{{ x.version }}@if (x.title) { – {{ x.title }} }@if (x.status === 'DRAFT') { <span class="t-tag a-draft">{{ x.files.length ? t.l('not published', 'nicht veröffentlicht') : t.l('planned', 'geplant') }}</span> }</strong>
                  <small>{{ (x.publishedAt ?? x.createdAt) | date: 'yyyy-MM-dd' }}@if (x.branch) { · <span class="a-mono">{{ x.branch }}</span> } · {{ live(x) }} {{ t.l('files', 'Dateien') }}@if (builds(x); as b) { · {{ t.l('build', 'Build') }} {{ b }} }</small></span></a>
                @if (lastRun(x); as run) { <a class="a-run" [class]="'a-' + state(run)" [href]="run.url" target="_blank" rel="noopener"><i class="bi" [class]="runIcon(run)" aria-hidden="true"></i> {{ stateLabel(run) }}</a> }
              </li>
            }
          </ul>
          @if (g.more) { <a class="t-textlink" [routerLink]="['/test/admin/lines', g.line!.id]">{{ g.more }} {{ t.l('older dev builds', 'ältere Dev-Builds') }} →</a> }
        </section>
      } @empty { <p class="t-quiet">{{ t.l('No releases yet.', 'Noch keine Releases.') }}</p> }
    </main>`,
})
export class AdminReleases {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly planning = signal(false);
  readonly product = toSignal(this.route.queryParamMap.pipe(map(q => q.get('product') || IMAGES)), { initialValue: IMAGES });
  readonly app = computed(() => this.product() !== IMAGES);
  private readonly mine = computed(() => this.r.releases().filter(x => productOf(x) === this.product()));
  constructor() { void this.r.load(); }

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

  async plan(event: Event, version: string, title: string, branch: string): Promise<void> {
    event.preventDefault();
    const made = await this.r.plan({ version: version.trim(), title: title.trim(), branch: branch.trim() || undefined, channel: 'TESTING', product: this.product() });
    if (made) { this.planning.set(false); void this.router.navigate(['/test/admin/releases', made.id]); }
  }
}
