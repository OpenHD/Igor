import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { TesterStore } from '../tester-store';
import { ModuleStore } from '../modules';
import { FlowStore, firstVersion } from '../flow/flow-store';
import { TeamHere } from '../team/team-here';
import { ReleasesNav } from './releases-nav';
import { IMAGES, LineInput, LineStatus, Release, ReleaseLine, ReleaseStore, compareVersions, productOf } from './release-store';

/**
 * Release lines: the stable one, the next big release and older ones still kept up, each with all its versions.
 * Versions find their line by its prefix; "becomes stable" hands the stable role and the branch to the next line.
 */
@Component({
  selector: 'app-admin-lines',
  imports: [DatePipe, RouterLink, ReleasesNav],
  template: `
    <main>
      <app-releases-nav view="lines" [product]="product()" />
      <header class="t-head"><span></span>
        @if (!line()) { <button type="button" class="t-btn t-primary" (click)="edit.set(blank())"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New line', 'Neue Linie') }}</button> }</header>
      @if (r.error()) { <p class="t-error" role="alert">{{ r.error() }}</p> }

      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Name', 'Name') }}<input [value]="e.name" (input)="patch({ name: $any($event.target).value })" placeholder="3.0 Albatros" required /></label>
          <label>{{ t.l('Short name', 'Kurzname') }}<input class="a-mono" [value]="e.slug" (input)="patch({ slug: $any($event.target).value.trim() })" [readOnly]="!!e.id" [title]="e.id ? t.l('Stays as it is: backports and links use it', 'Bleibt fest: Backports und Links nutzen ihn') : ''" placeholder="3.0" pattern="[A-Za-z0-9][A-Za-z0-9._\\-]*" required /></label>
          <label>{{ t.l('Versions starting with', 'Versionen, die beginnen mit') }}<input class="a-mono" [value]="e.prefix" (input)="patch({ prefix: $any($event.target).value.trim() })" [placeholder]="e.slug || '3.0'" /></label>
          <label>{{ t.l('Builds come from branch', 'Builds kommen von Branch') }}<input class="a-mono" [value]="e.branch ?? ''" (input)="patch({ branch: $any($event.target).value.trim() })" placeholder="dev-release" /></label>
          <label>{{ t.l('Status', 'Status') }}<select (change)="patch({ status: $any($event.target).value })">@for (s of statuses; track s) { <option [value]="s" [selected]="s === e.status">{{ statusName(s) }}</option> }</select></label>
          @if (e.status === 'DEVELOPMENT') { <label>{{ t.l('Planned release (optional)', 'Geplantes Release (freiwillig)') }}<input type="date" [value]="e.targetDate ?? ''" (input)="patch({ targetDate: $any($event.target).value || null })" /></label> }
          @if (e.status === 'MAINTENANCE' || e.status === 'STABLE') { <label>{{ t.l('Fixes until (optional)', 'Fixes bis (freiwillig)') }}<input type="date" [value]="e.supportUntil ?? ''" (input)="patch({ supportUntil: $any($event.target).value || null })" /></label> }
          <label>{{ t.l('Description', 'Beschreibung') }}<input [value]="e.description" (input)="patch({ description: $any($event.target).value })" maxlength="2000" /></label>
          <p class="t-quiet">{{ t.l('A version belongs to the line whose prefix it starts with: 3.0 takes 3.0-beta4, 3.0.1 and 3.0, but not 3.01. Versions without a fitting prefix go to the line that builds from their branch. Lines that ended take no more builds from CI.',
            'Eine Version gehört zu der Linie, mit deren Präfix sie beginnt: 3.0 nimmt 3.0-beta4, 3.0.1 und 3.0, aber nicht 3.01. Versionen ohne passendes Präfix kommen in die Linie, die von ihrem Branch baut. Beendete Linien nehmen keine Builds der CI mehr an.') }}</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }

      @if (switching(); as s) {
        <form class="t-card a-edit a-switch-line" (submit)="makeStable($event, s)">
          <h2>{{ s.line.name }} {{ t.l('becomes stable', 'wird stabil') }}</h2>
          @if (stable(); as old) {
            <label>{{ t.l('Then', 'Danach') }} {{ old.name }}<select (change)="patchSwitch({ previous: $any($event.target).value })"><option value="MAINTENANCE" [selected]="s.previous === 'MAINTENANCE'">{{ t.l('gets fixes only', 'bekommt nur noch Fixes') }}</option><option value="ENDED" [selected]="s.previous === 'ENDED'">{{ t.l('has ended', 'ist beendet') }}</option></select></label>
            @if (s.previous === 'MAINTENANCE') { <label>{{ t.l('Branch for the fixes of', 'Branch für die Fixes von') }} {{ old.name }}<input class="a-mono" [value]="s.previousBranch" (input)="patchSwitch({ previousBranch: $any($event.target).value.trim() })" [placeholder]="'release/' + old.slug" /></label> }
          }
          <label>{{ s.line.name }} {{ t.l('builds from', 'baut von') }}<input class="a-mono" [value]="s.branch" (input)="patchSwitch({ branch: $any($event.target).value.trim() })" placeholder="master" /></label>
          <label class="a-switch"><input type="checkbox" [checked]="s.withNext" (change)="patchSwitch({ withNext: $any($event.target).checked })" /> {{ t.l('Start the line for the release after it', 'Linie für das Release danach anlegen') }}</label>
          @if (s.withNext) {
            <label>{{ t.l('Name', 'Name') }}<input [value]="s.nextName" (input)="patchSwitch({ nextName: $any($event.target).value })" required /></label>
            <label>{{ t.l('Short name and prefix', 'Kurzname und Präfix') }}<input class="a-mono" [value]="s.nextSlug" (input)="patchSwitch({ nextSlug: $any($event.target).value.trim() })" required /></label>
            <label>{{ t.l('Builds from', 'Baut von') }}<input class="a-mono" [value]="s.nextBranch" (input)="patchSwitch({ nextBranch: $any($event.target).value.trim() })" placeholder="dev-release" /></label>
          }
          <p class="t-quiet">{{ t.l('Branches only change in Igor: merge the code in GitHub first, e.g. dev-release into master, and create the branch for the fixes of the old line.',
            'Branches ändern sich nur in Igor: Den Code vorher in GitHub zusammenführen, z. B. dev-release in master, und den Branch für die Fixes der alten Linie anlegen.') }}</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="switching.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Make stable', 'Stabil machen') }}</button></div>
        </form>
      }

      @if (line(); as l) {
        <section class="t-card a-relhead">
          <h1>{{ l.name }} <span class="t-tag a-line-{{ l.status.toLowerCase() }}">{{ statusName(l.status) }}</span></h1>
          <p class="t-quiet">{{ t.l('Versions starting with', 'Versionen, die beginnen mit') }} <span class="a-mono">{{ l.prefix }}</span>@if (l.branch) { · Branch <span class="a-mono">{{ l.branch }}</span> }
            @if (l.targetDate) { · {{ t.l('planned for', 'geplant für') }} {{ l.targetDate | date: 'yyyy-MM-dd' }} }@if (l.supportUntil) { · {{ t.l('fixes until', 'Fixes bis') }} {{ l.supportUntil | date: 'yyyy-MM-dd' }} }</p>
          @if (l.description) { <p>{{ l.description }}</p> }
          <div class="a-buttons a-left">
            <button type="button" class="t-btn t-second" (click)="edit.set(copy(l))"><i class="bi bi-pencil" aria-hidden="true"></i> {{ t.l('Edit', 'Bearbeiten') }}</button>
            @if (l.status === 'DEVELOPMENT' || l.status === 'MAINTENANCE') { <button type="button" class="t-btn t-second" (click)="startSwitch(l)"><i class="bi bi-rocket-takeoff" aria-hidden="true"></i> {{ t.l('Becomes stable', 'Wird stabil') }}</button> }
            @if (l.supported) { <button type="button" class="t-btn t-primary" (click)="planNext(l)"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('Plan the next version', 'Nächste Version planen') }} <span class="a-mono">{{ next(l) }}</span></button> }
          </div>
        </section>
        <section class="a-group">
          <h2>{{ t.l('State', 'Stand') }}</h2>
          <dl class="a-facts">
            <div><dt>{{ t.l('Released', 'Veröffentlicht') }}</dt><dd class="a-mono">{{ l.latest.RELEASE ?? '–' }}</dd></div>
            <div><dt>{{ t.l('In testing', 'Im Test') }}</dt><dd class="a-mono">{{ l.latest.TESTING ?? '–' }}</dd></div>
            <div><dt>{{ t.l('Newest dev build', 'Neuester Dev-Build') }}</dt><dd class="a-mono">{{ l.latest.NIGHTLY ?? '–' }}</dd></div>
            @if (m.tester()) { <div><dt>{{ t.l('Open problems', 'Offene Probleme') }}</dt><dd>@if (product() === images) { {{ open().length }}@if (blocking()) { · <b class="a-block">{{ blocking() }} {{ t.l('block the release', 'blockieren die Freigabe') }}</b> } } @else { – }</dd></div> }
          </dl>
        </section>
        @if (backports().length) {
          <section class="a-group">
            <h2>{{ t.l('Fixes still to bring here', 'Fixes, die noch hierher müssen') }} <small class="t-quiet">{{ backports().length }}</small></h2>
            <ul class="a-list">@for (p of backports(); track p.id) {
              <li><a class="a-name" [routerLink]="['/test/team/problems', p.id]"><i class="bi bi-arrow-return-left" aria-hidden="true"></i><span><strong>{{ t.t(p.text) }}</strong><small>{{ p.devices.join(', ') }}@if (t.lineOf(t.fixIn(p)); as own) { · {{ t.l('fixed in', 'behoben in') }} {{ own }} }</small></span></a></li>
            }</ul>
          </section>
        }
        <section class="a-group">
          <h2>{{ t.l('Timeline', 'Zeitachse') }} <small class="t-quiet">{{ timeline().length }} {{ t.l('versions', 'Versionen') }}</small></h2>
          <ol class="a-list a-timeline">
            @for (x of timeline(); track x.id) {
              <li [class]="'a-ch-' + x.channel.toLowerCase()">
                <a class="a-name" [routerLink]="['/test/team/releases', x.id]"><i class="bi" [class]="icon(x)" aria-hidden="true"></i><span>
                  <strong><span class="a-mono">{{ x.version }}</span>@if (x.title) { – {{ x.title }} }@if (x.status === 'DRAFT') { <ng-container>&ngsp;</ng-container><span class="t-tag a-draft">{{ x.files.length ? t.l('not published', 'nicht veröffentlicht') : t.l('planned', 'geplant') }}</span> }</strong>
                  <small>{{ channelName(x) }} · {{ (x.publishedAt ?? x.createdAt) | date: 'yyyy-MM-dd' }}@if (x.branch) { · <span class="a-mono">{{ x.branch }}</span> } · {{ x.files.length }} {{ x.files.length === 1 ? t.l('file', 'Datei') : t.l('files', 'Dateien') }}</small></span></a>
              </li>
            } @empty { <li class="t-quiet">{{ t.l('No versions in this line yet.', 'Noch keine Versionen in dieser Linie.') }}</li> }
          </ol>
        </section>
      } @else {
        @if (supported().length < 2) {
          <p class="t-card a-hint">{{ t.l('Usually two lines run side by side: the stable one, which gets fixes, and the next big release. Create the line for the next release here.',
            'Meist laufen zwei Linien nebeneinander: die stabile, die Fixes bekommt, und das nächste große Release. Lege hier die Linie für das nächste Release an.') }}</p>
        }
        <ul class="a-list a-lines">
          @for (l of lines(); track l.id) {
            <li [class.off]="!l.supported">
              <a class="a-name" [routerLink]="['/test/admin/lines', l.id]"><i class="bi" [class]="lineIcon(l.status)" aria-hidden="true"></i><span>
                <strong>{{ l.name }} <span class="t-tag a-line-{{ l.status.toLowerCase() }}">{{ statusName(l.status) }}</span></strong>
                <small>@if (l.branch) { <span class="a-mono">{{ l.branch }}</span> · }{{ l.releases }} {{ l.releases === 1 ? t.l('version', 'Version') : t.l('versions', 'Versionen') }}@if (l.latest.RELEASE) { · {{ t.l('released', 'veröffentlicht') }} <span class="a-mono">{{ l.latest.RELEASE }}</span> }@if (l.latest.TESTING) { · {{ t.l('testing', 'im Test') }} <span class="a-mono">{{ l.latest.TESTING }}</span> }@if (l.latest.NIGHTLY) { · dev <span class="a-mono">{{ l.latest.NIGHTLY }}</span> }</small></span></a>
              <span class="a-row">
                @if (l.supported) { <button type="button" class="t-btn t-second" (click)="planNext(l)" [title]="t.l('Plan the next version', 'Nächste Version planen')"><i class="bi bi-plus-lg" aria-hidden="true"></i> <span class="a-mono">{{ next(l) }}</span></button> }
                @if (l.status === 'DEVELOPMENT' || l.status === 'MAINTENANCE') { <button type="button" class="t-btn t-second" (click)="startSwitch(l)">{{ t.l('Becomes stable', 'Wird stabil') }}</button> }
                <button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + l.name" (click)="edit.set(copy(l))"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                <button type="button" class="t-btn t-danger" [disabled]="l.releases > 0" [attr.aria-label]="(sure() === l.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + l.name" (click)="remove(l)">@if (sure() === l.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button>
              </span>
            </li>
          } @empty { <li class="t-quiet">{{ t.l('No lines yet. Versions are then listed by channel only.', 'Noch keine Linien. Versionen stehen dann nur nach Kanal sortiert.') }}</li> }
        </ul>
        @if (loose().length) { <p class="t-quiet">{{ loose().length }} {{ t.l('versions belong to no line:', 'Versionen gehören zu keiner Linie:') }} <span class="a-mono">{{ looseText() }}</span></p> }
      }
    </main>`,
  styles: [`
    .a-left { justify-content: flex-start; flex-wrap: wrap; }
    .a-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: .6rem; margin: 0; div { display: block; background: #0c1d29; border: 1px solid var(--line); border-radius: 8px; padding: .5rem .7rem; } dt { color: var(--soft); font-size: .85em; font-weight: 400; } dd { margin: .2rem 0 0; font-size: 1.05rem; overflow-wrap: anywhere; } }
    .a-block { color: var(--amber); font-weight: 600; }
    .a-hint { border-left: 4px solid var(--amber); }
    .a-switch-line h2 { grid-column: 1 / -1; margin: 0; }
    .a-timeline li.a-ch-release { border-left: 4px solid var(--cy); }
    .a-timeline li.a-ch-testing { border-left: 4px solid var(--amber); }
  `],
})
export class AdminLines {
  private readonly flow = inject(FlowStore);
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore); readonly m = inject(ModuleStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly images = IMAGES;
  readonly statuses: LineStatus[] = ['DEVELOPMENT', 'STABLE', 'MAINTENANCE', 'ENDED'];
  private readonly id = toSignal(this.route.paramMap.pipe(map(p => p.get('id') ?? '')), { initialValue: '' });
  private readonly wanted = toSignal(this.route.queryParamMap.pipe(map(q => q.get('product') || IMAGES)), { initialValue: IMAGES });
  readonly line = computed(() => this.id() ? this.r.lineById(this.id()) : undefined);
  readonly product = computed(() => this.line()?.product ?? this.wanted());
  readonly lines = computed(() => this.r.linesOf(this.product()));
  readonly supported = computed(() => this.lines().filter(l => l.supported));
  readonly stable = computed(() => this.lines().find(l => l.status === 'STABLE'));
  readonly edit = signal<(LineInput & { id?: string }) | null>(null);
  readonly switching = signal<{ line: ReleaseLine; previous: 'MAINTENANCE' | 'ENDED'; previousBranch: string; branch: string; withNext: boolean; nextName: string; nextSlug: string; nextBranch: string } | null>(null);
  readonly sure = signal('');
  private readonly here = inject(TeamHere);
  constructor() {
    void this.r.load();
    // "+ New" → release line: the form is open at once
    // (also when the page is already open), then the command leaves the address so it can be given again
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(q => {
      if (q.get('new') !== '1') return;
      this.edit.set(this.blank());
      void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { new: null }, queryParamsHandling: 'merge' });
    });
    effect(() => {
      const l = this.line(); if (!l) return;
      const name = this.r.product(l.product).name;
      untracked(() => this.here.set(`/test/admin/lines/${l.id}`, [{ label: 'Admin', link: '/test/admin' },
        { label: this.t.l('Release lines', 'Release-Linien'), link: '/test/admin/lines', query: { product: l.product } }], l.product === IMAGES ? l.name : `${name} ${l.name}`));
    });
  }

  private readonly mine = computed(() => this.r.releases().filter(x => productOf(x) === this.product()));
  readonly timeline = computed(() => {
    const l = this.line();
    return !l ? [] : this.mine().filter(x => x.line === l.slug)
      .sort((a, b) => (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt) || compareVersions(b.version, a.version));
  });
  readonly loose = computed(() => this.mine().filter(x => !x.line));
  readonly looseText = computed(() => this.loose().slice(0, 6).map(x => x.version).join(', ') + (this.loose().length > 6 ? ' …' : ''));
  /** Problems of testers: open ones in this line's devices, and fixes made elsewhere that still have to come here */
  readonly open = computed(() => !this.m.tester() ? [] : this.t.all().filter(p => this.needsHere(p) || this.t.queue(p) !== 'done' && this.t.queue(p) !== 'later' && this.belongs(p)));
  readonly blocking = computed(() => this.open().filter(p => p.block).length);
  readonly backports = computed(() => { const l = this.line(); return l && this.m.tester() ? this.t.all().filter(p => p.lines?.[l.slug]?.state === 'needed') : []; });
  /** A problem is about the line its fix is in; one without a fix about the line in development */
  private belongs(p: { fixIn?: string; lines?: Record<string, { state: string }> }): boolean {
    const l = this.line();
    if (!l) return false;
    const own = p.fixIn ? this.t.lineOf(p.fixIn) : undefined;
    return own ? own === l.slug : l.status === 'DEVELOPMENT';
  }
  /** A fix that still has to come here counts, even when the first fix is done elsewhere */
  private needsHere(p: { lines?: Record<string, { state: string }> }): boolean {
    const l = this.line();
    return !!l && p.lines?.[l.slug]?.state === 'needed';
  }

  statusName(s: LineStatus): string {
    return { DEVELOPMENT: this.t.l('in development', 'in Entwicklung'), STABLE: this.t.l('stable', 'stabil'), MAINTENANCE: this.t.l('fixes only', 'nur Fixes'), ENDED: this.t.l('ended', 'beendet') }[s];
  }
  lineIcon(s: LineStatus): string { return { DEVELOPMENT: 'bi-cone-striped', STABLE: 'bi-rocket-takeoff', MAINTENANCE: 'bi-wrench-adjustable', ENDED: 'bi-archive' }[s]; }
  icon(x: Release): string { return x.channel === 'RELEASE' ? 'bi-rocket-takeoff' : x.channel === 'TESTING' ? 'bi-clipboard-check' : 'bi-moon-stars'; }
  channelName(x: Release): string { return { RELEASE: this.t.l('released', 'veröffentlicht'), TESTING: this.t.l('test version', 'Testversion'), NIGHTLY: this.t.l('dev build', 'Dev-Build') }[x.channel]; }

  /** Images: the next release of the line (x.y.z, its betas come later); apps: the next version */
  next(l: ReleaseLine): string {
    if (l.product !== IMAGES) return this.r.nextVersion(l);
    const top = this.flow.targets().filter(x => x.line === l.slug).map(x => x.version.split('.').map(Number)).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
    return top ? `${top[0]}.${top[1]}.${top[2] + 1}` : firstVersion(l.prefix);
  }
  /** Opens the form on the releases page, filled in for this line: nothing is made before it is sent */
  planNext(l: ReleaseLine): void { void this.router.navigate(['/test/team/releases'], { queryParams: { product: l.product, plan: '1', line: l.slug } }); }

  blank(): LineInput { return { product: this.product(), slug: '', name: '', prefix: '', branch: '', status: 'DEVELOPMENT', description: '', targetDate: null, supportUntil: null }; }
  copy(l: ReleaseLine): LineInput & { id: string } {
    return { id: l.id, product: l.product, slug: l.slug, name: l.name, prefix: l.prefix, branch: l.branch ?? '', status: l.status, description: l.description, targetDate: l.targetDate ?? null, supportUntil: l.supportUntil ?? null };
  }
  patch(p: Partial<LineInput>): void { this.edit.update(e => e && { ...e, ...p }); }
  async save(event: Event): Promise<void> {
    event.preventDefault();
    const e = this.edit();
    if (!e) return;
    const { id, ...input } = e;
    if (await this.r.saveLine(id ?? null, { ...input, branch: input.branch || null, prefix: input.prefix || input.slug })) this.edit.set(null);
  }
  async remove(l: ReleaseLine): Promise<void> {
    if (this.sure() !== l.id) { this.sure.set(l.id); return; }
    this.sure.set('');
    await this.r.removeLine(l.id);
  }

  startSwitch(l: ReleaseLine): void {
    const old = this.stable(), parts = l.prefix.split('.').map(Number);
    const nextSlug = parts.length >= 2 && parts.every(n => !isNaN(n)) ? `${parts[0]}.${parts[1] + 1}` : '';
    this.switching.set({ line: l, previous: 'MAINTENANCE', previousBranch: old ? `release/${old.slug}` : '', branch: old?.branch ?? 'master',
      withNext: l.status === 'DEVELOPMENT', nextName: nextSlug, nextSlug, nextBranch: l.branch ?? 'dev-release' });
    this.edit.set(null);
  }
  patchSwitch(p: Partial<NonNullable<ReturnType<typeof this.switching>>>): void { this.switching.update(s => s && { ...s, ...p }); }
  async makeStable(event: Event, s: NonNullable<ReturnType<typeof this.switching>>): Promise<void> {
    event.preventDefault();
    const ok = await this.r.makeStable(s.line.id, {
      previous: s.previous, previousBranch: s.previous === 'MAINTENANCE' ? s.previousBranch : undefined, branch: s.branch,
      next: s.withNext ? { product: s.line.product, slug: s.nextSlug, name: s.nextName || s.nextSlug, prefix: s.nextSlug, branch: s.nextBranch || null, status: 'DEVELOPMENT', description: '' } : undefined,
    });
    if (ok) this.switching.set(null);
  }
}
