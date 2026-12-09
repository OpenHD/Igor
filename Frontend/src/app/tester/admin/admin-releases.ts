import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { Release, ReleaseStore, Run, runState } from './release-store';

/** Every version in one place: what is being prepared, what testers have, what is out, and dev builds by branch. */
@Component({
  selector: 'app-admin-releases',
  imports: [AdminMe, DatePipe, RouterLink],
  template: `
    <main>
      <header class="t-head"><app-admin-me />
        <button type="button" class="t-btn t-primary" (click)="planning.set(!planning())"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('Plan the next release', 'Nächstes Release planen') }}</button></header>
      @if (planning()) {
        <form class="t-card a-edit" (submit)="plan($event, version.value, title.value, branch.value)">
          <label>{{ t.l('Version', 'Version') }}<input #version class="a-mono" [placeholder]="suggestion()" [value]="suggestion()" pattern="[A-Za-z0-9][A-Za-z0-9._\\-]*" required /></label>
          <label>{{ t.l('Title (optional)', 'Titel (freiwillig)') }}<input #title placeholder="Albatros" maxlength="255" /></label>
          <label>{{ t.l('Branch (optional)', 'Branch (freiwillig)') }}<input #branch class="a-mono" placeholder="dev-release" /></label>
          <p class="t-quiet">{{ t.l('The version is written into the images when they are built. Test builds of this release all carry it; they differ by build number. So what testers checked is exactly what goes out.',
            'Die Version wird beim Bauen in die Images geschrieben. Alle Test-Builds dieses Releases tragen sie und unterscheiden sich nur in der Build-Nummer. So geht genau das raus, was die Tester geprüft haben.') }}</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="planning.set(false)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Plan', 'Planen') }}</button></div>
        </form>
      }
      @if (r.error()) { <p class="t-error" role="alert">{{ r.error() }}</p> }

      @for (g of groups(); track g.key) {
        <section class="a-group">
          <h2>{{ g.label }}</h2>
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
        </section>
      } @empty { <p class="t-quiet">{{ t.l('No releases yet.', 'Noch keine Releases.') }}</p> }
    </main>`,
})
export class AdminReleases {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore);
  private readonly router = inject(Router);
  readonly planning = signal(false);
  constructor() { void this.r.load(); }

  /** The next minor version after the newest release */
  readonly suggestion = computed(() => {
    const out = this.r.releases().filter(x => x.channel === 'RELEASE').map(x => x.version.split(/[.-]/).map(Number)).filter(v => v.length >= 2 && v.every(n => !isNaN(n)));
    const top = out.sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
    return top ? `${top[0]}.${top[1] + 1}.0` : '';
  });

  readonly groups = computed(() => {
    const all = this.r.releases();
    const g: { key: string; label: string; releases: Release[] }[] = [
      { key: 'work', label: this.t.l('Being prepared and tested', 'In Vorbereitung und im Test'), releases: all.filter(x => x.channel === 'TESTING') },
      { key: 'out', label: this.t.l('Released', 'Veröffentlicht'), releases: all.filter(x => x.channel === 'RELEASE') },
    ];
    const branches = new Map<string, Release[]>();
    for (const x of all.filter(y => y.channel === 'NIGHTLY')) branches.set(x.branch ?? '', [...(branches.get(x.branch ?? '') ?? []), x]);
    for (const [b, list] of [...branches].sort((a, c) => (a[0] === 'dev-release' ? -1 : c[0] === 'dev-release' ? 1 : a[0].localeCompare(c[0]))))
      g.push({ key: 'n-' + b, label: `${this.t.l('Dev builds', 'Dev-Builds')} · ${b || this.t.l('branch unknown', 'Branch unbekannt')}`, releases: list });
    return g.filter(x => x.releases.length);
  });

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
    const made = await this.r.plan({ version: version.trim(), title: title.trim(), branch: branch.trim() || undefined, channel: 'TESTING' });
    if (made) { this.planning.set(false); void this.router.navigate(['/test/admin/releases', made.id]); }
  }
}
