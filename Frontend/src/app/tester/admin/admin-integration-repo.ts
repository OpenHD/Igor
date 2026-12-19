import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { TesterStore } from '../tester-store';
import { Channel } from './catalog-store';
import { IntegrationsStore, PublishRule, Repo, RepoWorkflow, snippet } from './integrations-store';
import { Job, ReleaseStore, Run, runState } from './release-store';

type Tab = 'overview' | 'workflows' | 'runs' | 'publish' | 'settings';

/** One repository: its workflows (found, not typed in), its runs by branch, what it may publish, its settings. */
@Component({
  selector: 'app-admin-integration-repo',
  imports: [DatePipe, RouterLink],
  template: `
    <main class="i-page">
      @if (!s.live) { <p class="i-preview" role="note"><i class="bi bi-eye" aria-hidden="true"></i> {{ t.l('Preview with invented data. Nothing is sent.', 'Vorschau mit erfundenen Daten. Nichts wird gesendet.') }}</p> }
      @if (s.error()) { <p class="t-error" role="alert">{{ s.error() }}</p> }
      @if (repo(); as r) {
        <header class="i-repohead">
          <h2><i class="bi bi-journal-code" aria-hidden="true"></i> {{ r.owner }}/<strong>{{ r.name }}</strong>@if (r.archived) { <span class="t-tag">{{ t.l('archived', 'archiviert') }}</span> }</h2>
          <a class="t-btn t-second" [href]="'https://github.com/' + r.fullName" target="_blank" rel="noopener">GitHub <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>
        </header>
        @if (!r.connected) {
          <section class="t-card i-connect"><p>{{ t.l('Not connected. Connecting reads its workflows; nothing changes in the repository.', 'Nicht verbunden. Verbinden liest die Workflows; im Repository ändert sich nichts.') }}</p>
            <button type="button" class="t-btn t-primary" [disabled]="s.busy()" (click)="s.connect(r.name)"><i class="bi bi-plug" aria-hidden="true"></i> {{ t.l('Connect', 'Verbinden') }}</button></section>
        } @else {
        <nav class="w-subtabs" [attr.aria-label]="r.name">
          @for (x of tabs(); track x.id) { <a [routerLink]="[]" [queryParams]="{ tab: x.id === 'overview' ? null : x.id }" [attr.aria-current]="tab() === x.id ? 'page' : null"><i class="bi {{ x.icon }}" aria-hidden="true"></i> {{ x.label }}@if (x.count) { <b class="t-count">{{ x.count }}</b> }</a> }
        </nav>

        @if (tab() === 'overview') {
          <div class="i-facts">
            <a [routerLink]="[]" [queryParams]="{ tab: 'runs' }" [class]="'i-' + s.health(r)"><small>{{ t.l('Default branch', 'Standard-Branch') }} <span class="a-mono">{{ r.defaultBranch }}</span></small><strong>{{ healthLabel(r) }}</strong></a>
            <a [routerLink]="[]" [queryParams]="{ tab: 'workflows' }"><small>Workflows</small><strong>{{ r.workflows }}</strong><small>{{ r.startable }} {{ t.l('startable from Igor', 'aus Igor startbar') }}</small></a>
            <a [routerLink]="[]" [queryParams]="{ tab: 'publish' }"><small>{{ t.l('Delivers', 'Liefert') }}</small><strong>{{ product(r) }}</strong>@if (uploads()[0]; as u) { <small>{{ t.l('last', 'zuletzt') }} {{ u.at | date: 'dd.MM. HH:mm' }}</small> }</a>
            <a [routerLink]="[]" [queryParams]="{ tab: 'settings' }"><small>{{ t.l('Release texts', 'Release-Texte') }}</small><strong>{{ r.notes ? t.l('included', 'aufgenommen') : t.l('not included', 'nicht aufgenommen') }}</strong></a>
          </div>
          <section class="a-group">
            <h2>{{ t.l('Latest runs', 'Letzte Läufe') }} <a class="t-textlink" [routerLink]="[]" [queryParams]="{ tab: 'runs' }">{{ t.l('all', 'alle') }} →</a></h2>
            <ul class="a-list i-runs">@for (run of runs().slice(0, 5); track run.id) {
              <li [class]="'i-' + state(run)"><a class="a-name" [href]="run.url" target="_blank" rel="noopener"><i class="bi" [class]="icon(run)" aria-hidden="true"></i><span><strong>{{ run.title }}</strong>
                <small>{{ run.workflow }} · <span class="a-mono">{{ run.branch }}</span> · {{ run.actor }} · {{ run.createdAt | date: 'dd.MM. HH:mm' }}</small></span></a>
                @if (run.releaseId; as rid) { <a class="t-btn t-second" [routerLink]="['/test/team/releases', rid]">{{ version(rid) }}</a> }</li>
            } @empty { <li class="t-quiet">{{ t.l('No runs yet. They arrive by webhook as soon as a watched workflow runs.', 'Noch keine Läufe. Sie kommen per Webhook, sobald ein beobachteter Workflow läuft.') }}</li> }</ul>
          </section>
        }

        @if (tab() === 'workflows') {
          <p class="t-quiet">{{ t.l('Igor read these from .github/workflows on', 'Igor hat sie aus .github/workflows gelesen, auf') }} <span class="a-mono">{{ r.defaultBranch }}</span>@if (r.scannedAt) { , {{ r.scannedAt | date: 'dd.MM. HH:mm' }} }.
            {{ t.l('Changed workflow files are read again by themselves.', 'Geänderte Workflow-Dateien werden von selbst neu gelesen.') }}
            <button type="button" class="t-textlink i-link" [disabled]="s.busy()" (click)="s.rescan(r.name)">{{ t.l('Read again now', 'Jetzt neu lesen') }}</button></p>
          @if (r.scanProblem) { <p class="t-error" role="alert">{{ r.scanProblem }}</p> }
          <ul class="i-wfs">
            @for (w of workflows(); track w.file) {
              <li [class.i-off]="!w.watched">
                <div class="i-wfhead"><i class="bi" [class]="roleIcon(w)" aria-hidden="true"></i>
                  <span><strong>{{ w.name }}</strong> <span class="t-tag">{{ roleLabel(w) }}</span><small class="a-mono">{{ w.file }}</small></span></div>
                @if (w.reason) { <small class="t-quiet"><i class="bi bi-info-circle" aria-hidden="true"></i> {{ t.l('Recognised by:', 'Erkannt an:') }} {{ w.reason }}</small> }
                @if (w.filled.length) { <small class="t-quiet">{{ t.l('Igor fills in:', 'Igor füllt selbst:') }} @for (f of w.filled; track f) { <code>{{ f }}</code> } </small> }
                <div class="i-switches">
                  <label class="a-switch"><input type="checkbox" role="switch" [checked]="w.watched" [disabled]="s.busy()" (change)="s.setWorkflow(r.name, w.file, { watched: $any($event.target).checked })" /> {{ t.l('Show runs in Igor', 'Läufe in Igor zeigen') }}</label>
                  @if (w.role !== 'WATCHED') { <label class="a-switch"><input type="checkbox" role="switch" [checked]="w.dispatchable" [disabled]="s.busy()" (change)="s.setWorkflow(r.name, w.file, { startable: $any($event.target).checked })" /> {{ t.l('Admins may start it from a release', 'Admins dürfen ihn aus einem Release starten') }}</label> }
                </div>
              </li>
            } @empty { <li class="t-quiet">{{ t.l('No workflows found.', 'Keine Workflows gefunden.') }}</li> }
          </ul>
          <p class="t-quiet"><i class="bi bi-robot" aria-hidden="true"></i> {{ t.l('Started by the app: on GitHub it shows the app as actor, Igor keeps who pressed the button.', 'Gestartet wird von der App: Auf GitHub steht die App als Auslöser, Igor merkt sich, wer gedrückt hat.') }}</p>
        }

        @if (tab() === 'runs') {
          <div class="t-chips">
            <button type="button" class="t-pick" [attr.aria-pressed]="!wf()" (click)="wf.set('')">{{ t.l('All workflows', 'Alle Workflows') }}</button>
            @for (w of runWorkflows(); track w) { <button type="button" class="t-pick" [attr.aria-pressed]="wf() === w" (click)="wf.set(w)">{{ w }}</button> }
            <label class="a-switch i-redonly"><input type="checkbox" role="switch" [checked]="redOnly()" (change)="redOnly.set($any($event.target).checked)" /> {{ t.l('Only failed', 'Nur rote') }}</label>
          </div>
          @for (g of byBranch(); track g.branch) {
            <section class="a-group">
              <h2><i class="bi bi-git" aria-hidden="true"></i><span class="a-mono">{{ g.branch }}</span>@if (g.branch === r.defaultBranch) { <span class="t-tag">{{ t.l('default', 'Standard') }}</span> }</h2>
              <ul class="a-list i-runs">
                @for (run of g.runs; track run.id) {
                  <li [class]="'i-' + state(run)"><a class="a-name" [href]="run.url" target="_blank" rel="noopener"><i class="bi" [class]="icon(run)" aria-hidden="true"></i><span><strong>{{ run.title }}</strong>
                    <small>{{ run.workflow }} · {{ run.event }} · {{ run.actor }} · {{ run.createdAt | date: 'dd.MM. HH:mm' }}</small></span></a>
                    @if (run.releaseId; as rid) { <a class="t-btn t-second" [routerLink]="['/test/team/releases', rid]">{{ version(rid) }}</a> }
                    @if (state(run) === 'failed') { <button type="button" class="t-btn t-second" (click)="why(run)" [attr.aria-expanded]="!!jobs()[run.id]">{{ t.l('Why?', 'Warum?') }}</button> }
                    @if (jobs()[run.id]; as js) { <ul class="a-jobs">@for (j of js; track j.name) { @if (j.conclusion !== 'success' && j.conclusion !== 'skipped') { <li><i class="bi bi-x-octagon t-no" aria-hidden="true"></i> <a [href]="j.url" target="_blank" rel="noopener">{{ j.name }}</a>: {{ j.failedSteps.join(', ') || j.conclusion || j.status }}</li> } }</ul> }
                  </li>
                }
              </ul>
            </section>
          } @empty { <p class="t-quiet">{{ t.l('No runs match.', 'Keine passenden Läufe.') }}</p> }
        }

        @if (tab() === 'publish') {
          <section class="t-card i-block">
            <h2>{{ t.l('What it delivers', 'Was es liefert') }}</h2>
            <div class="t-chips">
              <button type="button" class="t-pick" [attr.aria-pressed]="!r.product" [disabled]="s.busy()" (click)="s.setProduct(r.name, null)">{{ t.l('Nothing, only watched', 'Nichts, nur beobachtet') }}</button>
              <button type="button" class="t-pick" [attr.aria-pressed]="r.product === 'openhd'" [disabled]="s.busy()" (click)="s.setProduct(r.name, 'openhd')"><i class="bi bi-hammer" aria-hidden="true"></i> {{ t.l('OpenHD images', 'OpenHD-Images') }}</button>
              @for (a of r2.apps(); track a.slug) { <button type="button" class="t-pick" [attr.aria-pressed]="r.product === a.slug" [disabled]="s.busy()" (click)="s.setProduct(r.name, a.slug)"><i class="bi bi-app-indicator" aria-hidden="true"></i> {{ a.name }}</button> }
            </div>
            <small class="t-quiet">{{ t.l('A repository can only upload what it delivers: QOpenHD cannot publish images by mistake.', 'Ein Repository kann nur hochladen, was es liefert: QOpenHD kann nicht versehentlich Images veröffentlichen.') }}</small>
          </section>
          @if (r.product) {
            @if (r.usesToken) {
              <section class="t-card i-warn"><h2><i class="bi bi-key" aria-hidden="true"></i> {{ t.l('Still uses a copied token', 'Nutzt noch einen kopierten Schlüssel') }}</h2>
                <p>{{ t.l('A workflow sends IGOR_TOKEN. With OIDC it needs no secret: add "id-token: write" as below and leave the token out. Igor then accepts it by repository and branch.', 'Ein Workflow schickt IGOR_TOKEN. Mit OIDC braucht er kein Secret: „id-token: write“ wie unten ergänzen und den Schlüssel weglassen. Igor erkennt ihn dann an Repository und Branch.') }}</p></section>
            }
            <section class="t-card i-block">
              <h2>{{ t.l('Who may publish where', 'Wer wohin veröffentlichen darf') }}</h2>
              <p class="t-quiet">{{ t.l('A release is never uploaded directly: testers confirm a testing version, then it is promoted on its release page. Branches without a rule may publish nothing; builds started from a release may always deliver that release.', 'Ein Release wird nie direkt hochgeladen: Tester bestätigen eine Testversion, dann wird sie auf ihrer Release-Seite befördert. Branches ohne Regel dürfen nichts veröffentlichen; aus einem Release gestartete Builds dürfen immer dieses Release liefern.') }}</p>
              <table class="i-rules">
                <thead><tr><th>{{ t.l('Branch or pattern', 'Branch oder Muster') }}</th>@for (c of channels; track c) { <th>{{ label(c) }}</th> }<th><span class="visually-hidden">{{ t.l('Remove', 'Entfernen') }}</span></th></tr></thead>
                <tbody>
                  @for (rule of r.rules; track rule.branch; let i = $index) {
                    <tr><td class="a-mono">{{ rule.branch }}</td>
                      @for (c of channels; track c) { <td><input type="checkbox" [checked]="rule.channels.includes(c)" [disabled]="s.busy()" (change)="toggle(r, i, c)" [attr.aria-label]="rule.branch + ': ' + label(c)" /></td> }
                      <td><button type="button" class="t-icon" [disabled]="s.busy()" (click)="removeRule(r, i)" [attr.aria-label]="t.l('Remove', 'Entfernen') + ': ' + rule.branch"><i class="bi bi-x-lg" aria-hidden="true"></i></button></td></tr>
                  }
                  <tr><td class="a-mono">Release</td><td colspan="3" class="t-quiet"><i class="bi bi-lock" aria-hidden="true"></i> {{ t.l('only by promoting in Igor', 'nur durch Befördern in Igor') }}</td></tr>
                </tbody>
              </table>
              <form class="i-addrule" (submit)="addRule($event, r, branch)"><input #branch class="a-mono" placeholder="release/** · feature/* · tags/v*" [attr.aria-label]="t.l('Branch or pattern', 'Branch oder Muster')" /><button type="submit" class="t-btn t-second" [disabled]="s.busy()">{{ t.l('Add rule', 'Regel hinzufügen') }}</button></form>
            </section>
            <section class="t-card i-block">
              <h2>{{ t.l('In the workflow', 'Im Workflow') }}</h2>
              <p class="t-quiet">{{ t.l('Builds may push into Igor by themselves (on push, nightly, on a tag) or be started from a release page; both end in this step. No secret needed.', 'Builds dürfen selbst nach Igor schieben (bei Push, nachts, bei einem Tag) oder von einer Release-Seite gestartet werden; beides endet in diesem Schritt. Kein Secret nötig.') }}</p>
              <pre class="i-code"><code>{{ code(r) }}</code></pre>
              <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="copy(r)"><i class="bi" [class]="copied() ? 'bi-check2' : 'bi-clipboard'" aria-hidden="true"></i> {{ copied() ? t.l('Copied', 'Kopiert') : t.l('Copy', 'Kopieren') }}</button></div>
            </section>
            <section class="a-group">
              <h2>Uploads</h2>
              <ul class="a-list i-runs">
                @for (u of uploads(); track u.id) {
                  <li [class]="u.kind === 'rejected' ? 'i-failed' : 'i-ok'"><span class="a-name"><i class="bi" [class]="u.kind === 'rejected' ? 'bi-shield-x' : 'bi-box-arrow-up'" aria-hidden="true"></i><span><strong class="a-mono">{{ u.version }}</strong>
                    <small>{{ label($any(u.channel)) }} · <span class="a-mono">{{ u.branch }}</span>@if (u.files) { · {{ u.files }} {{ t.l('files', 'Dateien') }} } · {{ u.how === 'oidc' ? 'OIDC' : t.l('token', 'Schlüssel') }} · {{ u.at | date: 'dd.MM. HH:mm' }}</small>
                    @if (u.detail) { <small class="t-no">{{ u.detail }}</small> }</span></span>
                    @if (u.releaseId; as rid) { <a class="t-btn t-second" [routerLink]="['/test/team/releases', rid]">{{ version(rid) }}</a> }</li>
                } @empty { <li class="t-quiet">{{ t.l('Nothing uploaded with OIDC yet.', 'Noch nichts per OIDC hochgeladen.') }}</li> }
              </ul>
            </section>
          }
        }

        @if (tab() === 'settings') {
          <section class="t-card i-block">
            <h2>{{ t.l('Release texts', 'Release-Texte') }}</h2>
            <label class="a-switch"><input type="checkbox" role="switch" [checked]="r.notes" [disabled]="s.busy()" (change)="s.setNotes(r.name, $any($event.target).checked)" /> {{ t.l('Suggest its merged pull requests in release texts', 'Gemergte Pull Requests in Release-Texten vorschlagen') }}</label>
            @if (r.notes) { <label>Branch<input class="a-mono" [value]="r.notesBranch ?? ''" [placeholder]="t.l('the branch of the release', 'der Branch des Releases')" (change)="s.setNotes(r.name, true, $any($event.target).value.trim())" /></label> }
          </section>
          <section class="t-card i-block i-danger">
            <h2>{{ t.l('Disconnect', 'Trennen') }}</h2>
            <p class="t-quiet">{{ t.l('Igor no longer shows its runs, does not start its workflows and refuses its uploads. Releases and files stay.', 'Igor zeigt seine Läufe nicht mehr, startet seine Workflows nicht und lehnt seine Uploads ab. Releases und Dateien bleiben.') }}</p>
            <button type="button" class="t-btn t-danger" [disabled]="s.busy()" (click)="disconnect(r)">{{ sure() ? t.l('Really disconnect?', 'Wirklich trennen?') : t.l('Disconnect', 'Trennen') }}</button>
          </section>
        }
        }
      } @else if (s.loaded() && !s.busy()) { <p class="t-error" role="alert">{{ t.l('No such repository.', 'Dieses Repository gibt es nicht.') }}</p> }
    </main>`,
  styleUrl: './integrations.scss',
})
export class AdminIntegrationRepo {
  readonly t = inject(TesterStore); readonly s = inject(IntegrationsStore); readonly r2 = inject(ReleaseStore);
  private readonly route = inject(ActivatedRoute); private readonly router = inject(Router);
  private readonly name = toSignal(this.route.paramMap.pipe(map(p => p.get('repo') ?? '')), { initialValue: '' });
  readonly tab = toSignal(this.route.queryParamMap.pipe(map(p => (p.get('tab') ?? 'overview') as Tab)), { initialValue: 'overview' as Tab });
  readonly wf = signal(''); readonly redOnly = signal(false); readonly sure = signal(false); readonly copied = signal(false);
  readonly jobs = signal<Record<string, Job[]>>({});
  readonly channels: Channel[] = ['NIGHTLY', 'TESTING'];
  constructor() { effect(() => { const n = this.name(); if (n) untracked(() => void this.s.open(n)); }); }

  /** The repository of this page, as last read */
  readonly repo = computed(() => { const d = this.s.detail(); return d && d.repo.name === this.name() ? d.repo : undefined; });
  readonly workflows = computed(() => this.s.detail()?.workflows ?? []);
  readonly uploads = computed(() => this.s.detail()?.uploads ?? []);
  readonly runs = computed(() => { const r = this.repo(); return r ? this.s.runsOf(r) : []; });
  readonly runWorkflows = computed(() => [...new Set(this.runs().map(x => x.workflow))]);
  readonly tabs = computed(() => {
    const r = this.repo(); if (!r) return [];
    const red = this.runs().filter(x => runState(x) === 'failed' && x.branch === r.defaultBranch).length;
    return [
      { id: 'overview' as Tab, icon: 'bi-grid-1x2', label: this.t.l('Overview', 'Übersicht'), count: 0 },
      { id: 'workflows' as Tab, icon: 'bi-diagram-3', label: 'Workflows', count: r.workflows },
      { id: 'runs' as Tab, icon: 'bi-play-circle', label: this.t.l('Runs', 'Läufe'), count: red },
      { id: 'publish' as Tab, icon: 'bi-box-arrow-up', label: this.t.l('Publishing', 'Veröffentlichen'), count: 0 },
      { id: 'settings' as Tab, icon: 'bi-sliders', label: this.t.l('Settings', 'Einstellungen'), count: 0 },
    ];
  });
  readonly byBranch = computed(() => {
    const r = this.repo(); if (!r) return [];
    const list = this.runs().filter(x => (!this.wf() || x.workflow === this.wf()) && (!this.redOnly() || runState(x) === 'failed'));
    const groups = new Map<string, Run[]>();
    for (const x of list) groups.set(x.branch ?? '?', [...(groups.get(x.branch ?? '?') ?? []), x]);
    return [...groups.entries()].map(([branch, runs]) => ({ branch, runs })).sort((a, b) => +(b.branch === r.defaultBranch) - +(a.branch === r.defaultBranch));
  });

  state(run: Run) { return runState(run); }
  icon(run: Run): string { return { running: 'bi-arrow-repeat', waiting: 'bi-hourglass', ok: 'bi-check-circle', failed: 'bi-x-octagon', cancelled: 'bi-slash-circle' }[runState(run)]; }
  healthLabel(r: Repo): string { return { ok: this.t.l('green', 'grün'), failed: this.t.l('red', 'rot'), running: this.t.l('building', 'baut gerade'), none: this.t.l('no runs yet', 'noch keine Läufe') }[this.s.health(r)]; }
  product(r: Repo): string { return !r.product ? this.t.l('nothing', 'nichts') : r.product === 'openhd' ? 'Images' : this.r2.apps().find(a => a.slug === r.product)?.name ?? r.product; }
  roleIcon(w: RepoWorkflow): string { return { BUILDS: 'bi-hammer', PUBLISHES: 'bi-box-arrow-up', WATCHED: 'bi-eye' }[w.role]; }
  roleLabel(w: RepoWorkflow): string { return { BUILDS: this.t.l('builds releases', 'baut Releases'), PUBLISHES: this.t.l('publishes to Igor', 'veröffentlicht in Igor'), WATCHED: this.t.l('only watched', 'nur beobachtet') }[w.role]; }
  label(c: Channel): string { return { NIGHTLY: 'Nightly', TESTING: this.t.l('Testing', 'Test'), RELEASE: 'Release' }[c] ?? c; }
  version(id: string): string { return this.r2.release(id)?.version ?? 'Release'; }
  code(r: Repo): string { return snippet(r.product, this.s.app()?.oidcAudience ?? 'https://igor.openhdfpv.org'); }

  async why(run: Run): Promise<void> {
    if (this.jobs()[run.id]) { this.jobs.update(j => { const { [run.id]: _, ...rest } = j; return rest; }); return; }
    const js = this.s.live ? await this.r2.jobs(run) : [{ name: 'build (x86)', status: 'completed', conclusion: 'failure', url: run.url, failedSteps: ['Compile', 'Run unit tests'] }];
    this.jobs.update(j => ({ ...j, [run.id]: js }));
  }
  toggle(r: Repo, i: number, c: Channel): void {
    const rules: PublishRule[] = r.rules.map((x, k) => k !== i ? x : { ...x, channels: x.channels.includes(c) ? x.channels.filter(y => y !== c) : [...x.channels, c] });
    void this.s.setRules(r.name, rules);
  }
  removeRule(r: Repo, i: number): void { void this.s.setRules(r.name, r.rules.filter((_, k) => k !== i)); }
  async addRule(event: Event, r: Repo, input: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const branch = input.value.trim(); if (!branch || r.rules.some(x => x.branch === branch)) return;
    if (await this.s.setRules(r.name, [...r.rules, { branch, channels: ['NIGHTLY'] }])) input.value = '';
  }
  copy(r: Repo): void { void navigator.clipboard?.writeText(this.code(r)).then(() => { this.copied.set(true); setTimeout(() => this.copied.set(false), 2000); }); }
  async disconnect(r: Repo): Promise<void> {
    if (!this.sure()) { this.sure.set(true); return; }
    this.sure.set(false);
    if (await this.s.connect(r.name, false)) void this.router.navigate(['/test/admin/integrations']);
  }
}
