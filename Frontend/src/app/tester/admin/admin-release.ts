import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { WORKS_NEEDED, buildStamp } from '../tester-data';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { Form, FormInput, Job, IMAGES, markdown, osIcon, productOf, Release, ReleaseFile, ReleaseStore, Run, runState } from './release-store';

/** One release from plan to publication: text, builds, files, what testers say, and going out. */
@Component({
  selector: 'app-admin-release',
  imports: [AdminMe, DatePipe, RouterLink],
  template: `
    <main>
      <header class="t-head"><app-admin-me /><a class="t-btn t-second" routerLink="/test/admin/releases" [queryParams]="{ product: info().slug }"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ t.l('All releases', 'Alle Releases') }}</a></header>
      @if (r.error()) { <p class="t-error" role="alert">{{ r.error() }}</p> }
      @if (release(); as x) {
        <section class="t-card a-relhead">
          <h1>@if (lineInfo(); as l) { <a class="a-linelink" [routerLink]="['/test/admin/lines', l.id]">{{ l.name }}</a> }@if (app()) { <small>{{ info().name }}</small> }<span class="a-mono">{{ x.version }}</span>@if (x.title) { <small> – {{ x.title }}</small> }</h1>
          <p class="a-steps" [attr.aria-label]="t.l('Stage', 'Stand')">@for (s of steps(); track s.id) { <span [class.on]="s.on" [class.now]="s.now">{{ s.label }}</span> }</p>
          <p class="t-quiet">@if (x.branch) { Branch <span class="a-mono">{{ x.branch }}</span> · }@if (x.commit) { Commit <span class="a-mono">{{ x.commit.slice(0, 8) }}</span> · }{{ t.l('created by', 'angelegt von') }} {{ x.createdBy }}, {{ x.createdAt | date: 'yyyy-MM-dd HH:mm' }}@if (x.publishedAt) { · {{ t.l('published', 'veröffentlicht') }} {{ x.publishedAt | date: 'yyyy-MM-dd' }} }
            @if (x.overrideReason) { <br />{{ t.l('Released without every confirmation:', 'Ohne alle Bestätigungen freigegeben:') }} „{{ x.overrideReason }}“ }</p>
          <form class="a-relform" (submit)="saveHead($event, x, version.value, title.value, branch.value, line.value)">
            <label>{{ t.l('Version', 'Version') }}<input #version class="a-mono" [value]="x.version" [disabled]="x.status !== 'DRAFT'" /></label>
            <label>{{ t.l('Title', 'Titel') }}<input #title [value]="x.title" maxlength="255" /></label>
            <label>Branch<input #branch class="a-mono" [value]="x.branch ?? ''" [placeholder]="lineInfo()?.branch ?? 'dev-release'" /></label>
            <label>{{ t.l('Release line', 'Release-Linie') }}<select #line>
              <option value="" [selected]="!x.line">{{ t.l('none', 'keine') }}</option>
              @for (l of lines(); track l.id) { <option [value]="l.slug" [selected]="l.slug === x.line">{{ l.name }}</option> }
            </select></label>
            <button type="submit" class="t-btn t-second">{{ t.l('Save', 'Speichern') }}</button>
          </form>
          @if (x.status !== 'DRAFT') { <p class="t-quiet">{{ t.l('A published version keeps its name: testers refer to it.', 'Eine veröffentlichte Version behält ihren Namen: Tester beziehen sich darauf.') }}</p> }
        </section>

        <section class="t-card a-notes">
          <h2>{{ t.l('What is new', 'Was ist neu') }} <small class="t-quiet">{{ x.channel === 'RELEASE' ? t.l('visible to everyone', 'für alle sichtbar') : x.status === 'PUBLISHED' ? t.l('visible to testers', 'für Tester sichtbar') : t.l('draft, visible only here', 'Entwurf, nur hier sichtbar') }}</small></h2>
          <div class="t-tabs" role="group"><button type="button" [attr.aria-pressed]="!preview()" (click)="preview.set(false)">{{ t.l('Write', 'Schreiben') }}</button><button type="button" [attr.aria-pressed]="preview()" (click)="preview.set(true)">{{ t.l('Preview', 'Vorschau') }}</button></div>
          @if (preview()) { <div class="a-md" [innerHTML]="html()"></div> }
          @else { <textarea class="a-mono" rows="14" [value]="notes()" (input)="notes.set($any($event.target).value)" [attr.aria-label]="t.l('Release notes in Markdown', 'Release-Text in Markdown')" placeholder="## …"></textarea> }
          <div class="a-buttons">
            <button type="button" class="t-btn t-second" [disabled]="drafting()" (click)="draft(x)"><i class="bi bi-magic" aria-hidden="true"></i> {{ drafting() ? t.l('Collecting …', 'Sammle …') : t.l('Suggest a text', 'Text vorschlagen') }}</button>
            <button type="button" class="t-btn t-primary" [disabled]="notes() === saved()" (click)="saveNotes(x)">{{ t.l('Save text', 'Text speichern') }}</button></div>
          @if (sources()) { <p class="t-quiet">{{ sources() }}</p> }
        </section>

        @if (x.channel !== 'RELEASE') {
          <section class="t-card a-build">
            <h2>{{ t.l('Build', 'Bauen') }}</h2>
            @if (builders().length) {
              <div class="a-relform">
                <label>Workflow<select (change)="pick($any($event.target).value)">@for (w of builders(); track w.id) { <option [value]="w.id" [selected]="w.id === workflow()">{{ w.name }} · {{ w.repo }}</option> }</select></label>
                @if (form(); as f) {
                  <label>Branch<select (change)="chosen.set(true); ref.set($any($event.target).value); loadForm()">@for (b of branches(); track b) { <option [value]="b" [selected]="b === ref()">{{ b }}</option> }</select></label>
                  @for (i of f.inputs; track i.name) {
                    @if (i.filledByIgor) { <label>{{ i.name }}<input class="a-mono" disabled [value]="igorValue(i.name, x)" /><small class="t-quiet">{{ t.l('filled in by Igor', 'füllt Igor aus') }}</small></label> }
                    @else if (i.options.length) { <label [title]="i.description">{{ i.description || i.name }}<select (change)="set(i.name, $any($event.target).value)">@for (o of i.options; track o) { <option [value]="o" [selected]="o === shown(i)">{{ o }}</option> }</select></label> }
                    @else if (i.type === 'boolean') { <label class="a-switch"><input type="checkbox" [checked]="shown(i) === 'true'" (change)="set(i.name, $any($event.target).checked ? 'true' : 'false')" /> {{ i.description || i.name }}</label> }
                    @else { <label [title]="i.description">{{ i.description || i.name }}<input [value]="shown(i)" (input)="set(i.name, $any($event.target).value)" [required]="i.required" /></label> }
                  }
                }
              </div>
              <div class="a-buttons"><button type="button" class="t-btn t-primary" [disabled]="!formReady() || starting()" (click)="start(x)"><i class="bi bi-hammer" aria-hidden="true"></i> {{ t.l('Start build', 'Build starten') }}</button></div>
              <p class="t-quiet">{{ t.l('Started with your GitHub sign-in, so GitHub shows who started it. Images of this build replace those of older builds once they are checked.', 'Gestartet mit deinem GitHub-Login, GitHub zeigt also, wer es war. Die Images dieses Builds ersetzen die älterer Builds, sobald sie geprüft sind.') }}</p>
            } @else if (app()) { <p class="t-quiet">{{ t.l('No workflow of', 'Noch kein Workflow aus') }} {{ info().repo }} {{ t.l('may be started yet.', 'darf gestartet werden.') }}</p>
            } @else { <p class="t-quiet">{{ t.l('No workflow may build images yet.', 'Noch darf kein Workflow Images bauen.') }} <a class="t-textlink" routerLink="/test/admin/ci">{{ t.l('Set one up', 'Einrichten') }}</a></p> }
            <ul class="a-list a-runs">
              @for (run of runs(); track run.id) {
                <li [class]="'a-' + state(run)">
                  <a class="a-name" [href]="run.url" target="_blank" rel="noopener"><i class="bi" [class]="runIcon(run)" aria-hidden="true"></i><span><strong>{{ run.title }}</strong>
                    <small>{{ run.createdAt | date: 'yyyy-MM-dd HH:mm' }} · <span class="a-mono">{{ run.branch }}</span> · {{ run.actor }} · {{ t.l('build', 'Build') }} {{ run.runId }}@if (run.attempt > 1) { ({{ t.l('attempt', 'Versuch') }} {{ run.attempt }}) }</small></span></a>
                  @if (state(run) === 'failed') { <button type="button" class="t-btn t-second" (click)="why(run)">{{ t.l('Why?', 'Warum?') }}</button> }
                  @if (jobs()[run.id]; as js) { <ul class="a-jobs">@for (j of js; track j.name) { @if (j.conclusion !== 'success' && j.conclusion !== 'skipped') { <li><a [href]="j.url" target="_blank" rel="noopener">{{ j.name }}</a>: {{ j.failedSteps.join(', ') || j.conclusion || j.status }}</li> } }</ul> }
                </li>
              } @empty { <li class="t-quiet">{{ t.l('No builds yet.', 'Noch keine Builds.') }}</li> }
            </ul>
            <button type="button" class="t-btn t-second" (click)="refresh()"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> {{ t.l('Ask GitHub now', 'Jetzt bei GitHub nachsehen') }}</button>
          </section>
        }

        <section class="t-card">
          <h2>{{ t.l('Files', 'Dateien') }}</h2>
          <ul class="a-list">
            @for (f of files(); track f.id) {
              <li [class.off]="f.trashed"><span class="a-name"><i class="bi {{ platform(f)?.icon ?? 'bi-file-earmark-zip' }}" aria-hidden="true"></i><span><strong>{{ f.filename }}</strong>
                <small>{{ platform(f)?.label ?? f.device ?? '' }}@if (f.build) { · {{ t.l('build', 'Build') }} {{ f.build }} } · {{ size(f.size) }}@if (f.trashed) { · {{ t.l('replaced', 'ersetzt') }} }@if (f.state && f.state !== 'READY') { · {{ f.state }} }</small></span></span></li>
            } @empty { <li class="t-quiet">{{ t.l('No files yet: start a build.', 'Noch keine Dateien: Build starten.') }}</li> }
          </ul>
        </section>

        @if (app() && x.status === 'PUBLISHED' && x.channel !== 'RELEASE') {
          <section class="t-card a-gate">
            <h2>{{ t.l('Update channel', 'Update-Kanal') }}</h2>
            <p>{{ x.channel === 'NIGHTLY' ? t.l('Now: development. ImageWriters of testers who chose “development” offer it as an update.', 'Jetzt: Entwicklung. ImageWriter von Testern, die „Entwicklung“ gewählt haben, bieten es als Update an.')
              : t.l('Now: testing. ImageWriters of testers who chose “testing” or “development” offer it as an update.', 'Jetzt: Testing. ImageWriter von Testern, die „Testing“ oder „Entwicklung“ gewählt haben, bieten es als Update an.') }}</p>
            <div class="a-buttons">
              @if (x.channel === 'NIGHTLY') { <button type="button" class="t-btn t-second" [disabled]="waiting(x)" (click)="move(x, 'TESTING')"><i class="bi bi-clipboard-check" aria-hidden="true"></i> {{ t.l('Move to testing', 'Nach Testing') }}</button> }
              <button type="button" class="t-btn t-primary" [disabled]="!x.notes.trim() || waiting(x)" (click)="publish(x)">
                <i class="bi bi-rocket-takeoff" aria-hidden="true"></i> {{ sure() ? t.l('Really offer it to everyone?', 'Wirklich allen anbieten?') : t.l('Release to everyone', 'Für alle freigeben') }}</button></div>
            @if (!x.notes.trim()) { <p class="t-quiet">{{ t.l('Save a text first: the ImageWriter shows it with the update.', 'Zuerst einen Text speichern: der ImageWriter zeigt ihn beim Update.') }}</p> }
            <p class="t-quiet">{{ t.l('The same files move; nothing is built again.', 'Es wandern genau diese Dateien, nichts wird neu gebaut.') }}</p>
          </section>
        }
        @if (x.channel === 'TESTING' && !app()) {
          <section class="t-card t-gate a-gate" [class.ready]="ready() === rows().length">
            <h2>{{ t.l('Release', 'Freigabe') }}</h2>
            <div><strong>{{ ready() }}<small>/{{ rows().length }}</small></strong><span>{{ t.l('devices confirmed by testers', 'Geräte von Testern bestätigt') }} ({{ needed }}× {{ t.l('“works”', '„Läuft“') }})</span></div>
            <div class="t-tablewrap"><table class="t-matrix">
              <thead><tr><th>{{ t.l('Device', 'Gerät') }}</th><th>{{ t.l('Works', 'Läuft') }}</th><th>{{ t.l('Open', 'Offen') }}</th><th>{{ t.l('State', 'Stand') }}</th></tr></thead>
              <tbody>@for (row of rows(); track row.device) {
                <tr><th scope="row">{{ row.device }}</th><td>{{ row.works }}</td><td>{{ row.open }}</td>
                  <td>@if (row.blockers.length) { <span class="t-no">{{ t.l('blocked', 'blockiert') }}: @for (b of row.blockers; track b.id) { <a class="t-textlink" [routerLink]="['/test/team/problems', b.id]">{{ t.t(b.text) }}</a> }</span> }
                    @else if (row.ready) { <span class="t-yes">{{ t.l('Ready', 'Bereit') }}</span> } @else { <span class="t-wait">{{ row.missing }}× {{ t.l('“works” missing', '„Läuft“ fehlt') }}</span> }</td></tr>
              }</tbody></table></div>
            @if (x.status === 'PUBLISHED') {
              @if (ready() < rows().length) {
                <label>{{ t.l('Not everything is confirmed. Why release anyway? (saved with the release)', 'Nicht alles ist bestätigt. Warum trotzdem freigeben? (wird beim Release gespeichert)') }}
                  <input [value]="reason()" (input)="reason.set($any($event.target).value)" maxlength="500" /></label>
              }
              <div class="a-buttons">
                <button type="button" class="t-btn t-primary" [disabled]="(ready() < rows().length && reason().trim().length < 10) || !x.notes.trim() || waiting(x)" (click)="publish(x)">
                  <i class="bi bi-rocket-takeoff" aria-hidden="true"></i> {{ sure() ? t.l('Really release to everyone?', 'Wirklich für alle freigeben?') : t.l('Release to everyone', 'Für alle freigeben') }}</button></div>
              @if (!x.notes.trim()) { <p class="t-quiet">{{ t.l('Save a text first: people want to know what is new.', 'Zuerst einen Text speichern: man will wissen, was neu ist.') }}</p> }
              @if (waiting(x)) { <p class="t-quiet">{{ t.l('A build is still arriving.', 'Ein Build kommt gerade noch an.') }}</p> }
              <p class="t-quiet">{{ t.l('The same, tested files go out; nothing is built again.', 'Es gehen genau die getesteten Dateien raus, nichts wird neu gebaut.') }}</p>
            } @else { <p class="t-quiet">{{ t.l('Testers see it once a build has published its files.', 'Tester sehen es, sobald ein Build seine Dateien veröffentlicht hat.') }}</p> }
          </section>
        }

        <div class="a-buttons"><button type="button" class="t-btn t-danger" (click)="remove(x)">{{ sureDelete() ? t.l('Really delete?', 'Wirklich löschen?') : t.l('Delete release', 'Release löschen') }}</button></div>
      } @else { <p class="t-quiet">{{ t.l('Loading …', 'Lädt …') }}</p> }
    </main>`,
})
export class AdminRelease {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore);
  private readonly router = inject(Router);
  readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map(p => p.get('id') ?? '')), { initialValue: '' });
  readonly release = computed(() => this.r.release(this.id()));
  readonly notes = signal(''); readonly saved = signal(''); readonly preview = signal(false); readonly drafting = signal(false); readonly sources = signal('');
  readonly workflow = signal(''); readonly ref = signal(''); readonly form = signal<Form | null>(null); readonly inputs = signal<Record<string, string>>({});
  readonly starting = signal(false); readonly jobs = signal<Record<string, Job[]>>({});
  readonly reason = signal(''); readonly sure = signal(false); readonly sureDelete = signal(false);
  readonly needed = WORKS_NEEDED;

  constructor() {
    void this.r.load();
    // The text follows the release, but never over what someone typed meanwhile (e.g. while a save was on its way)
    let shownId = '';
    effect(() => {
      const x = this.release(); if (!x) return;
      untracked(() => {
        if (x.id !== shownId || this.notes() === this.saved()) this.notes.set(x.notes);
        shownId = x.id; this.saved.set(x.notes);
      });
    });
    // The workflow that builds from the branch of the release or its line, e.g. the old build on master for 2.6
    effect(() => {
      const branch = this.release()?.branch || this.lineInfo()?.branch, all = this.builders();
      const w = all.find(x => !!branch && x.defaultRef === branch) ?? all[0];
      if (w && !this.workflow()) { this.workflow.set(w.id); void this.loadForm(); }
    });
  }

  readonly info = computed(() => this.r.product(productOf(this.release() ?? {})));
  readonly app = computed(() => this.info().slug !== IMAGES);
  readonly lines = computed(() => this.r.linesOf(this.info().slug));
  readonly lineInfo = computed(() => this.r.line(this.info().slug, this.release()?.line));
  /** Images: workflows that build images; apps: those of the app's own repository */
  readonly builders = computed(() => this.r.workflows().filter(w => w.dispatchable && (this.app() ? w.repo === this.info().repo : w.buildsImages)));
  platform(f: ReleaseFile) { const p = this.r.platform(f.device); return p && { label: p.label, icon: osIcon(p.os) }; }
  readonly runs = computed(() => this.r.runsOf(this.id()));
  readonly html = computed(() => markdown(this.notes()));
  readonly files = computed(() => [...(this.release()?.files ?? [])].sort((a, b) => Number(a.trashed) - Number(b.trashed) || (a.device ?? '').localeCompare(b.device ?? '')));
  /** Confirmed for the builds offered now: a replacement build needs new confirmations */
  readonly rows = computed(() => this.t.readiness(this.release()?.version ?? '', buildStamp(this.release()?.files ?? [])));
  readonly ready = computed(() => this.rows().filter(x => x.ready).length);
  readonly steps = computed(() => {
    const x = this.release(); if (!x) return [];
    const n = x.channel === 'RELEASE' ? 3 : x.status === 'PUBLISHED' ? 2 : x.files.length || this.runs().length ? 1 : 0;
    return [this.t.l('Planned', 'Geplant'), this.t.l('Building', 'Wird gebaut'), this.t.l('With testers', 'Bei Testern'), this.t.l('Released', 'Veröffentlicht')]
      .map((label, i) => ({ id: i, label, on: i <= n, now: i === n }));
  });

  size(bytes: number): string { return bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} kB` : `${Math.round(bytes / 1e6)} MB`; }
  state(run: Run) { return runState(run); }
  runIcon(run: Run): string { return { running: 'bi-arrow-repeat', waiting: 'bi-hourglass', ok: 'bi-check-circle', failed: 'bi-x-octagon', cancelled: 'bi-slash-circle' }[runState(run)]; }
  waiting(x: Release): boolean { return x.files.some((f: ReleaseFile) => !f.trashed && f.state && f.state !== 'READY'); }
  igorValue(name: string, x: Release): string {
    return ({ version: x.version, channel: x.channel.toLowerCase(), igor_release: x.id, branch: this.ref(), igor_request: this.t.l('(new for each build)', '(neu für jeden Build)') } as Record<string, string>)[name] ?? '';
  }
  value(name: string, fallback?: string | null): string { return this.inputs()[name] ?? fallback ?? ''; }
  /** What the control shows is what is sent: a choice without a default shows (and sends) its first option, a switch "false" */
  shown(i: FormInput): string { return this.value(i.name, i.default) || (i.options.length ? i.options[0] : i.type === 'boolean' ? 'false' : ''); }
  set(name: string, value: string): void { this.inputs.update(i => ({ ...i, [name]: value })); }

  /** Which workflow and branch the loaded form belongs to; only that one may start a build */
  private readonly formFor = signal('');
  private formRequest = 0;
  readonly formReady = computed(() => !!this.form() && this.formFor() === `${this.workflow()}@${this.ref()}`);
  /** GitHub lists the first 100 branches; the chosen one stays even if it is not among them */
  readonly branches = computed(() => { const f = this.form(), b = this.ref(); return !f ? [] : b && !f.branches.includes(b) ? [b, ...f.branches] : f.branches; });

  /** Workflow or branch picked by hand: kept when the line changes */
  readonly chosen = signal(false);
  pick(id: string): void { this.chosen.set(true); this.workflow.set(id); this.ref.set(''); this.inputs.set({}); this.form.set(null); void this.loadForm(); }
  async loadForm(): Promise<void> {
    const id = this.workflow(); if (!id) return;
    const ref = this.ref() || this.release()?.branch || this.lineInfo()?.branch || this.builders().find(w => w.id === id)?.defaultRef || '';
    const request = ++this.formRequest;
    this.formFor.set('');
    const f = await this.r.form(id, ref);
    // A later choice was made meanwhile: its own answer counts
    if (request !== this.formRequest) return;
    this.form.set(f);
    // The form was loaded for this branch, so the build runs on it
    if (f) { this.ref.set(ref); this.formFor.set(`${id}@${ref}`); }
  }
  async start(x: Release): Promise<void> {
    const f = this.form(); if (!f) return;
    this.starting.set(true);
    const inputs: Record<string, string> = {};
    for (const i of f.inputs.filter(y => !y.filledByIgor)) { const v = this.shown(i); if (v !== '') inputs[i.name] = v; }
    await this.r.dispatch(this.workflow(), this.ref(), inputs, x.id);
    this.starting.set(false);
    // GitHub needs a moment to list the run
    setTimeout(() => void this.refresh(), 8000);
  }
  async refresh(): Promise<void> { await this.r.refresh(); setTimeout(() => void this.r.load(), 3000); }
  async why(run: Run): Promise<void> { const js = await this.r.jobs(run); this.jobs.update(j => ({ ...j, [run.id]: js })); }

  async saveHead(event: Event, x: Release, version: string, title: string, branch: string, line: string): Promise<void> {
    event.preventDefault();
    const moved = line !== (x.line ?? '') || branch.trim() !== (x.branch ?? '');
    const ok = await this.r.edit(x.id, { ...(x.status === 'DRAFT' ? { version: version.trim() } : {}), title: title.trim(), branch: branch.trim(), ...(line !== (x.line ?? '') ? { line } : {}) });
    // Another line or branch: build with its workflow and branch, unless they were picked by hand
    if (ok && moved && !this.chosen()) { this.form.set(null); this.formFor.set(''); this.inputs.set({}); this.ref.set(''); this.workflow.set(''); }
  }
  async saveNotes(x: Release): Promise<void> { await this.r.edit(x.id, { notes: this.notes() }); }

  /** Igor's own knowledge first (problems testers confirmed fixed, known problems, devices), then what was merged */
  async draft(x: Release): Promise<void> {
    this.drafting.set(true);
    const from = await this.r.notesDraft(x.id);
    this.drafting.set(false);
    const app = this.app();
    const done = app ? [] : this.t.all().filter(p => p.fixIn === x.version && this.t.queue(p) === 'done');
    const known = app ? [] : this.t.all().filter(p => this.t.queue(p) !== 'done' && this.t.queue(p) !== 'later' && (p.block || p.flight || p.harm === 'unusable' || p.harm === 'flight'));
    const devices = [...new Set(x.files.filter(f => !f.trashed && f.device).map(f => f.device!))];
    const parts = [`## ${this.info().name} ${x.version}${x.title ? ' – ' + x.title : ''}`, ''];
    if (done.length) parts.push(`### ${this.t.l('Fixed, confirmed by testers', 'Behoben, von Testern bestätigt')}`, '', ...done.map(p => `- ${this.t.t(p.text)}`), '');
    if (known.length) parts.push(`### ${this.t.l('Known problems', 'Bekannte Probleme')}`, '', ...known.map(p => `- ${this.t.t(p.text)} (${p.devices.join(', ')})`), '');
    if (devices.length && !app) parts.push(`### ${this.t.l('Images for', 'Images für')}`, '', devices.join(', '), '');
    if (from?.markdown) parts.push(`### ${this.t.l('Changes', 'Änderungen')}`, '', from.markdown.replace(/^### /gm, '#### '), '');
    const text = parts.join('\n').trim() + '\n';
    this.notes.set(this.notes().trim() ? `${this.notes().trimEnd()}\n\n${text}` : text);
    this.preview.set(false);
    if (from) this.sources.set(`${this.t.l('Merged since', 'Gemergt seit')} ${from.since.slice(0, 10)}: ${from.sources.join(', ')}${from.problems.length ? ' · ' + this.t.l('not reachable', 'nicht erreichbar') + ': ' + from.problems.join('; ') : ''}. ${this.t.l('Not saved yet.', 'Noch nicht gespeichert.')}`);
  }

  async publish(x: Release): Promise<void> {
    if (!this.sure()) { this.sure.set(true); return; }
    this.sure.set(false);
    await this.r.promote(x.id, 'RELEASE', !this.app() && this.ready() < this.rows().length ? this.reason().trim() : undefined);
  }
  async move(x: Release, channel: 'TESTING'): Promise<void> { await this.r.promote(x.id, channel); }
  async remove(x: Release): Promise<void> {
    if (!this.sureDelete()) { this.sureDelete.set(true); return; }
    if (await this.r.remove(x.id)) void this.router.navigate(['/test/admin/releases']);
  }
}
