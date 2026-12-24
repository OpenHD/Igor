import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IMAGES } from '../admin/release-store';
import { TesterStore } from '../tester-store';
import { markdown } from '../admin/release-store';
import { FlowNav } from './flow-nav';
import { FlowStore, Line, idle, LineStatus, Outside, RANK, Stage, StageKind, Target, firstVersion } from './flow-store';

/** Stages in Igor and candidates that only exist on GitHub, in order; a plan nobody built is left out once there are later ones */
export function ladder(stages: Stage[], outside: Outside[], hint: string): { key: string; label: string; state: string; title: string }[] {
  const name = (k: StageKind, n: number) => k === 'final' ? 'Final' : `${k === 'rc' ? 'RC' : 'Beta'} ${n}`;
  return [...stages.map(s => ({ key: s.id, label: name(s.kind, s.n), state: s.state as string, idle: idle(s), title: s.version, at: RANK[s.kind] * 1e6 + s.n })),
    ...outside.map(o => ({ key: o.kind + o.n, label: name(o.kind, o.n), state: 'outside', idle: false, title: `${o.label}: ${hint}`, at: RANK[o.kind] * 1e6 + o.n }))]
    .sort((a, b) => a.at - b.at).filter((x, i, all) => !x.idle || i === all.length - 1);
}

interface LineGroup { line: Line; open: Target[]; released: Target[]; latest?: Stage; testing?: Stage; }

/**
 * Grouped as the work is: line → release → stages. Each line shows its releases being worked on as cards,
 * the ones that are out as short rows with their stages folded in; lines that ended are folded away.
 */
@Component({
  selector: 'app-flow-releases',
  imports: [DatePipe, RouterLink, FlowNav],
  styleUrl: './flow.scss',
  template: `
    <main class="f-page">
      <app-flow-nav view="releases" />
      @if (f.error()) { <p class="t-card t-no" role="alert">{{ f.error() }}</p> }
      <header class="f-bar"><span></span>
        <button type="button" class="t-btn t-primary" (click)="openPlan('')" [attr.aria-expanded]="planning() !== null"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('Plan a release', 'Release planen') }}</button></header>
      @if (planning() !== null) {
        <form class="t-card f-start" (submit)="plan($event, v.value, ti.value, br.value, due.value)">
          <label>{{ t.l('Version', 'Version') }}<input #v class="a-mono" [value]="suggest(planning()!)" required pattern="\\d+\\.\\d+\\.\\d+" />
            <small>{{ t.l('x.y.0: a new release with betas · x.y.z: a bugfix release', 'x.y.0: neues Release mit Betas · x.y.z: Bugfix-Release') }}</small></label>
          <label>{{ t.l('Name (optional)', 'Name (freiwillig)') }}<input #ti placeholder="Condor" /></label>
          <label>{{ t.l('Built from branch', 'Gebaut aus Branch') }}<select #br>@for (b of allBranches(); track b) { <option [value]="b" [selected]="b === planBranch()">{{ b }}</option> }</select></label>
          <label>{{ t.l('Planned for (optional)', 'Geplant für (freiwillig)') }}<input #due type="date" /></label>
          <p class="t-quiet a-wide">{{ t.l('Planning builds nothing. From now on builds of the branch count towards this release; betas and release candidates for testers come later, from its page.',
            'Planen baut nichts. Ab jetzt zählen Builds des Branches zu diesem Release; Betas und Release-Kandidaten für Tester kommen später, auf seiner Seite.') }}</p>
          <div class="a-buttons a-wide"><button type="button" class="t-btn t-second" (click)="planning.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Plan', 'Planen') }}</button></div>
        </form>
      }

      <div class="f-lines">
      @for (g of active(); track g.line.slug) {
        <section class="f-line" [class]="'f-line f-line-' + g.line.status">
          <header class="f-linehead">
            <h2>{{ g.line.name }}</h2>
            <span class="t-tag" [class]="'t-tag a-line-' + tagClass(g.line.status)">{{ statusName(g.line.status) }}</span>
            <small class="a-mono">{{ g.line.branch }}</small>
            <span class="f-lineinfo">
              @if (g.latest) { <span><i class="bi bi-rocket-takeoff" aria-hidden="true"></i> {{ t.l('out', 'draußen') }}: <b class="a-mono">{{ g.latest.version }}</b></span> }
              @if (g.testing) { <span><i class="bi bi-clipboard-check" aria-hidden="true"></i> {{ t.l('testers have', 'Tester haben') }} <b class="a-mono">{{ g.testing.version }}</b></span> }
            </span>
            @if (g.released.length) { <button type="button" class="t-textlink f-lineadd" (click)="openPlan(g.line.slug)"><i class="bi bi-plus" aria-hidden="true"></i> {{ suggest(g.line.slug) }}</button> }
          </header>

            <ul class="f-targets">
              @for (x of g.open; track x.id) {
                <li [class.f-planned]="x.state === 'planned'">
                  <header>
                    <a [routerLink]="['/test/team/targets', x.id]"><strong>{{ x.version }}@if (x.title) { <span> {{ x.title }}</span> }</strong></a>
                    @if (x.fix) { <span class="t-tag">{{ t.l('bugfix', 'Bugfix') }}</span> }
                    @if (x.state === 'planned') { <span class="t-tag a-draft">{{ t.l('planned', 'geplant') }}</span> }
                    @if (x.branch !== g.line.branch) { <small class="a-mono">{{ x.branch }}</small> }
                    @if (x.due) { <small class="f-due"><i class="bi bi-calendar-event" aria-hidden="true"></i> {{ x.due | date: 'dd.MM.yyyy' }}</small> }
                  </header>
                  <ol class="f-ladder" [attr.aria-label]="t.l('Stages', 'Stufen')">
                    <li class="on"><span>{{ t.l('Development', 'Entwicklung') }}</span></li>
                    @for (s of rungs(x); track s.key) { <li [class]="'on f-s-' + s.state" [title]="s.title"><a [routerLink]="['/test/team/targets', x.id]" [queryParams]="{ stage: s.key }">{{ s.label }}</a></li> }
                    @for (k of ahead(x); track k) { <li class="f-ahead"><span>{{ kindName(k) }}</span></li> }
                  </ol>
                  @if (f.nextStep(x); as n) {
                    <p class="f-next" [class.f-warn]="n.warn" [class.f-wait]="n.wait"><i class="bi" [class]="n.wait ? 'bi-hourglass-split' : n.warn ? 'bi-exclamation-triangle' : 'bi-arrow-right-circle'" aria-hidden="true"></i> {{ n.text }}
                      @if (x.problems; as p) { @if (p.open) { <a class="t-textlink" routerLink="/test/team/problems">{{ p.open }} {{ p.open === 1 ? t.l('problem open', 'Problem offen') : t.l('problems open', 'Probleme offen') }}@if (p.blocking) {<ng-container>, </ng-container><b class="f-red">{{ p.blocking }} {{ t.l('blocking', 'blockierend') }}</b> }</a> } }</p>
                    <div class="a-buttons f-left">
                      @if (n.label) { <a class="t-btn t-primary" [routerLink]="n.link ?? ['/test/team/targets', x.id]" [queryParams]="n.link ? {} : n.query"><i class="bi {{ n.icon }}" aria-hidden="true"></i> {{ n.label }}</a> }
                      <a class="t-btn t-second" [routerLink]="['/test/team/targets', x.id]">{{ t.l('Open', 'Öffnen') }}</a>
                    </div>
                  }
                </li>
              }
            </ul>
            @if (g.released.length) {
              <ul class="f-outs">
                @for (x of g.released.slice(0, all().has(g.line.slug) ? 99 : 2); track x.id) {
                  <li>
                    <details>
                      <summary>
                        <i class="bi bi-rocket-takeoff" aria-hidden="true"></i>
                        <strong class="a-mono">{{ x.version }}</strong>@if (x.title) { <span>{{ x.title }}</span> }
                        @if (finalOf(x)?.id === latestAll()?.id) { <span class="f-badge f-latest">Latest</span> }
                        <small>{{ x.releasedAt | date: 'dd.MM.yyyy' }} · {{ path(x) }}</small>
                      </summary>
                      <div class="f-outbody">
                        @if (finalOf(x); as s) { <div class="a-md f-notes" [innerHTML]="md(s.notes)"></div> }
                        <ol class="f-stagelist">
                          @for (s of f.stagesOf(x.id); track s.id) {
                            <li><a class="a-mono" [routerLink]="['/test/team/targets', x.id]" [queryParams]="{ stage: s.id }">{{ s.version }}</a>
                              <small>{{ s.at | date: 'dd.MM.yyyy' }} · {{ t.l('commit', 'Commit') }} <span class="a-mono">{{ s.commit }}</span> · {{ files(s) }} {{ files(s) === 1 ? t.l('file', 'Datei') : t.l('files', 'Dateien') }}</small></li>
                          }
                        </ol>
                      </div>
                    </details>
                  </li>
                }
              </ul>
              @if (g.released.length > 2 && !all().has(g.line.slug)) { <button type="button" class="t-textlink f-more" (click)="showAll(g.line.slug)">{{ g.released.length - 2 }} {{ t.l('older releases of', 'ältere Releases von') }} {{ g.line.name }}</button> }
            }
            @if (!g.open.length && !g.released.length) { <p class="t-quiet">{{ t.l('Nothing in this line yet.', 'In dieser Linie gibt es noch nichts.') }}</p> }
        </section>
      }
      </div>
      @if (ended().length) {
        <details class="f-folded f-ended"><summary>{{ t.l('Older lines without fixes', 'Ältere Linien ohne Fixes') }}: {{ endedNames() }}</summary>
          <ul class="f-outs">@for (g of ended(); track g.line.slug) { @for (x of g.released; track x.id) { <li class="f-outrow"><a [routerLink]="['/test/team/targets', x.id]" class="a-mono">{{ x.version }}</a> <small>{{ x.releasedAt | date: 'dd.MM.yyyy' }}</small></li> } }</ul>
        </details>
      }
    </main>`,
})
export class FlowReleases {
  readonly t = inject(TesterStore); readonly f = inject(FlowStore);
  private readonly router = inject(Router);
  /** null: closed; '': no line chosen; else the line to plan in */
  readonly planning = signal<string | null>(null);
  constructor() {
    const q = inject(ActivatedRoute).snapshot.queryParamMap, product = q.get('product');
    // Apps have versions only; old links to their releases
    if (product && product !== IMAGES) void this.router.navigate(['/test/team/versions'], { queryParamsHandling: 'preserve', replaceUrl: true });
    else if (q.get('plan') === '1') this.planning.set(q.get('line') ?? '');
  }
  readonly allBranches = computed(() => [...new Set([...this.f.lines().map(l => l.branch), ...this.f.workflows().flatMap(w => w.branches)].filter(Boolean))]);
  readonly all = signal(new Set<string>());
  readonly planBranch = computed(() => { const p = this.planning(); return p ? this.f.line(p).branch : 'dev-release'; });

  private readonly rank: Record<LineStatus, number> = { development: 0, stable: 1, maintenance: 2, ended: 3 };
  readonly groups = computed<LineGroup[]>(() => {
    const targets = this.f.targets(), stages = this.f.stages();
    const vs = (a: Target, b: Target) => b.version.localeCompare(a.version, undefined, { numeric: true });
    const busy = (g: { open: Target[] }) => g.open.some(x => x.state === 'development') ? 0 : 1;
    // Releases of a line Igor does not know yet still show, under their own heading
    const known = new Set(this.f.lines().map(l => l.slug));
    const other = [...new Set(targets.map(x => x.line).filter(l => !known.has(l)))].map(slug => {
      const own = targets.filter(x => x.line === slug);
      return { slug, name: slug, status: (own.every(x => x.state === 'released') ? 'stable' : 'development') as LineStatus, branch: own.find(x => x.branch)?.branch ?? '' };
    });
    return [...this.f.lines(), ...other].map(line => {
      const own = targets.filter(x => x.line === line.slug), ownStages = stages.filter(s => own.some(x => x.id === s.target));
      return {
        line,
        open: own.filter(x => x.state !== 'released').sort((a, b) => (a.state === 'planned' ? 1 : 0) - (b.state === 'planned' ? 1 : 0) || -vs(a, b)),
        released: own.filter(x => x.state === 'released').sort(vs),
        latest: ownStages.filter(s => s.kind === 'final' && s.state === 'out').sort((a, b) => b.at - a.at)[0],
        testing: ownStages.filter(s => s.state === 'testing').sort((a, b) => b.at - a.at)[0],
      };
    })
      // Lines with work going on first (the next big one, then the stable one), then those only planned, then those that ended
      .sort((a, b) => (a.line.status === 'ended' ? 1 : 0) - (b.line.status === 'ended' ? 1 : 0) || busy(a) - busy(b)
        || this.rank[a.line.status] - this.rank[b.line.status] || b.line.slug.localeCompare(a.line.slug, undefined, { numeric: true }));
  });
  readonly latestAll = computed(() => this.f.stages().filter(s => s.kind === 'final' && s.state === 'out').sort((a, b) => b.at - a.at)[0]);

  statusName(s: LineStatus): string {
    return { development: this.t.l('in development', 'in Entwicklung'), stable: this.t.l('stable', 'stabil'), maintenance: this.t.l('fixes only', 'nur Fixes'), ended: this.t.l('ended', 'beendet') }[s];
  }
  tagClass(s: LineStatus): string { return s === 'maintenance' ? 'stable' : s; }
  /** The next free version in a line: a bugfix for a line that has releases, else its first release */
  suggest(slug: string): string {
    const vs = this.f.targets().filter(x => !slug || x.line === slug).map(x => x.version.split('.').map(Number)).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
    const top = vs[0];
    if (!slug) return top ? `${top[0]}.${top[1] + 1}.0` : '1.0.0';
    return top ? `${top[0]}.${top[1]}.${top[2] + 1}` : firstVersion(this.f.line(slug).prefix ?? slug);
  }
  openPlan(slug: string): void { this.planning.set(this.planning() === slug ? null : slug); }
  showAll(slug: string): void { this.all.update(s => new Set([...s, slug])); }

  short(s: Stage): string { return s.kind === 'final' ? 'Final' : `${s.kind === 'rc' ? 'RC' : 'Beta'} ${s.n}`; }
  kindName(k: StageKind): string { return { beta: 'Beta', rc: 'RC', final: 'Final' }[k]; }
  ahead(x: Target): StageKind[] {
    const top = Math.max(-1, ...this.f.stagesOf(x.id).map(s => RANK[s.kind]), ...this.f.outside(x).map(s => RANK[s.kind]));
    const all: StageKind[] = x.fix ? ['rc', 'final'] : ['beta', 'rc', 'final'];
    return all.filter(k => RANK[k] > top);
  }
  readonly active = computed(() => this.groups().filter(g => g.line.status !== 'ended'));
  readonly ended = computed(() => this.groups().filter(g => g.line.status === 'ended' && g.released.length));
  readonly endedNames = computed(() => this.ended().map(g => g.line.name).join(', '));
  finalOf(x: Target): Stage | undefined { return this.f.stagesOf(x.id).find(s => s.kind === 'final'); }
  /** The stages in Igor and those only on GitHub, in one ladder */
  rungs(x: Target): { key: string; label: string; state: string; title: string }[] {
    return ladder(this.f.stagesOf(x.id), this.f.outside(x), this.t.l('built on GitHub, not in Igor', 'auf GitHub gebaut, nicht in Igor'));
  }
  /** e.g. "RC 1 → Final" */
  path(x: Target): string { return this.f.stagesOf(x.id).map(s => this.short(s)).join(' → '); }
  files(s: Stage): number { return this.f.run(s.run)?.files.length ?? 0; }
  md(text: string): string { return markdown(text); }
  async plan(e: Event, version: string, title: string, branch: string, due: string): Promise<void> {
    e.preventDefault(); const id = await this.f.plan(version.trim(), title.trim(), branch, due);
    if (!id) return;
    this.planning.set(null);
    void this.router.navigate(['/test/team/targets', id]);
  }
}
