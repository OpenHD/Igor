import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { DiagChange, DiagReport, DiagState, LIVE, TesterLive } from '../tester-live';
import { TesterStore } from '../tester-store';
import { ModuleStore } from '../modules';

/** Invented, for ng serve without a backend */
const EXAMPLES: DiagReport[] = [
  { id: 'd1', code: 'K7M3QX9PRT', source: 'qopenhd', version: '2.6.4', board: 'rpi4', side: 'ground', crash: true, signature: 'openhd: SIGSEGV in WBStreamTx::loop', fingerprint: 'a1', state: 'NEW', problem: '', fixedIn: '', note: '',
    tester: null, bundleName: 'openhd-report.tar.gz', bundleSize: 812_000, bundleAt: '2026-12-10T09:58:00Z', createdAt: '2026-12-10T09:57:00Z', similar: 2,
    manifest: { text: 'Picture froze after 3 minutes, then OpenHD restarted.', app: { name: 'QOpenHD', version: '2.6.4' }, platform: { board: 'rpi4', os: 'OpenHD 2.6.4', kernel: '6.1.21' },
      hardware: { wifi: ['rtl8812au'], camera: [] }, files: [{ name: 'journal-ground.txt', size: 300_000, what: 'log' }, { name: 'journal-air.txt', size: 200_000, what: 'log' }, { name: 'settings.json', size: 4000, what: 'settings' }] } },
  { id: 'd2', code: 'P2W9HN4XKE', source: 'qopenhd', version: '2.6.4', board: 'x86', side: 'ground', crash: true, signature: 'openhd: SIGSEGV in WBStreamTx::loop', fingerprint: 'a1', state: 'NEW', problem: '', fixedIn: '', note: '',
    tester: 't1', bundleName: 'openhd-report.tar.gz', bundleSize: 640_000, bundleAt: '2026-12-09T18:10:00Z', createdAt: '2026-12-09T18:09:00Z', similar: 2, manifest: { text: '', app: { name: 'QOpenHD', version: '2.6.4' } } },
  { id: 'd3', code: 'TT7Q3MZ8AB', source: 'imagewriter', version: '2.0.4', board: '', side: '', crash: false, signature: 'verify failed: sha256 mismatch', fingerprint: 'b2', state: 'LINKED', problem: 'p2', fixedIn: '', note: 'Bad SD card?',
    tester: null, bundleName: 'imagewriter-report.zip', bundleSize: 12_000, bundleAt: '2026-12-08T12:00:00Z', createdAt: '2026-12-08T12:00:00Z', similar: 0, manifest: { text: 'Verifying fails at 87 %', platform: { os: 'Windows 11' } } },
  { id: 'd4', code: 'ZX4N8M2QWE', source: 'web', version: '', board: '', side: '', crash: false, signature: '', fingerprint: '', state: 'NEW', problem: '', fixedIn: '', note: '',
    tester: null, bundleName: '', bundleSize: 0, bundleAt: null, createdAt: '2026-12-07T20:00:00Z', similar: 0, manifest: { text: 'No video on my Android phone with the X20.', contact: 'pilot42 on Discord' } },
];

interface Group { key: string; title: string; source: string; reports: DiagReport[]; newest: DiagReport; }

/** Diagnostic reports from QOpenHD, the ImageWriter, devices and the web form: the same fault is one row. */
@Component({
  selector: 'app-team-reports',
  imports: [RouterLink, DecimalPipe],
  template: `
    <main class="t-desk" [class.open]="group()">
      <section class="t-inbox">
        <div class="t-views" role="group" [attr.aria-label]="store.l('State', 'Stand')">
          @for (q of queues(); track q.id) { <button type="button" [attr.aria-pressed]="queue() === q.id" (click)="queue.set(q.id)">{{ q.label }} <b class="t-count">{{ q.count }}</b></button> }
        </div>
        <div class="t-filter">
          <input type="search" [attr.aria-label]="store.l('Search', 'Suchen')" [placeholder]="store.l('Search: code, text, board …', 'Suchen: Code, Text, Board …')" [value]="search()" (input)="search.set($any($event.target).value)" />
          <select [attr.aria-label]="store.l('Sent by', 'Gesendet von')" (change)="source.set($any($event.target).value)"><option value="">{{ store.l('All sources', 'Alle Quellen') }}</option>@for (s of sources(); track s) { <option [value]="s" [selected]="s === source()">{{ s }}</option> }</select>
        </div>
        <p class="t-error" role="alert">@if (failed() && !group()) { {{ store.l('That did not work. Please try again.', 'Das hat nicht geklappt. Bitte versuche es noch einmal.') }} }</p>
        <ul class="t-rows">
          @for (g of list(); track g.key) {
            <li class="g-{{ tone(g.newest.state) }}"><a [class.on]="g.key === group()?.key" [routerLink]="['/test/team/reports', g.newest.id]">
              <span>{{ g.title }}<small>{{ g.source }} · {{ versions(g) }}@if (boards(g); as b) { · {{ b }} } · {{ ago(g.newest.createdAt) }}</small></span>
              @if (g.newest.crash) { <em class="t-flag"><i class="bi bi-lightning" aria-hidden="true"></i> {{ store.l('Crash', 'Absturz') }}</em> }
              <b [title]="store.l('reports', 'Berichte')"><i class="bi bi-file-earmark-text" aria-hidden="true"></i>{{ g.reports.length }}</b>
            </a></li>
          } @empty { <li class="t-quiet">{{ loaded() ? store.l('Nothing here.', 'Hier ist nichts.') : '…' }}</li> }
        </ul>
        <p class="t-quiet">{{ store.l('People without an account can send reports too, from QOpenHD, the ImageWriter or', 'Berichte können auch Leute ohne Konto senden, aus QOpenHD, dem ImageWriter oder über') }} <a href="/report">/report</a>.</p>
      </section>

      @if (group(); as g) {
        <article class="t-case">
          <a class="t-back" routerLink="/test/team/reports"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('All reports', 'Alle Berichte') }}</a>
          <!-- On a phone the list is hidden here, so errors of actions show here too -->
          @if (failed()) { <p class="t-error" role="alert">{{ store.l('That did not work. Please try again.', 'Das hat nicht geklappt. Bitte versuche es noch einmal.') }}</p> }
          <header class="t-card t-casehead">
            <div><small class="t-label">{{ g.source }} · {{ versions(g) }}@if (g.reports.length > 1) { · {{ g.reports.length }} {{ store.l('reports', 'Berichte') }} }</small><h2>{{ g.title }}</h2>
              @if (g.newest.signature && g.newest.signature !== g.title) { <p class="t-quiet"><code>{{ g.newest.signature }}</code></p> }</div>
          </header>

          <section class="t-card t-decide">
            <h3>{{ store.l('State', 'Stand') }}</h3>
            <div class="t-chips">@for (s of states; track s.id) { <button type="button" class="t-pick" [attr.aria-pressed]="g.newest.state === s.id" (click)="change(g, { state: s.id })">{{ store.t(s.label) }}</button> }</div>
            @if (modules.tester()) {
            <label>{{ store.l('Problem', 'Problem') }}
              <select (change)="change(g, { problem: $any($event.target).value })"><option value="">{{ store.l('– none –', '– keins –') }}</option>
                @for (p of store.all(); track p.id) { <option [value]="p.id" [selected]="p.id === g.newest.problem">{{ store.t(p.text) }}</option> }</select></label>
            @if (g.newest.problem) { <p><a class="w-chip" [routerLink]="['/test/team/problems', g.newest.problem]"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ store.l('Open problem', 'Problem öffnen') }}</a></p> }
            }
            <label>{{ store.l('Fixed in version', 'Behoben in Version') }}<input maxlength="60" [placeholder]="store.l('e.g. 2.6.5', 'z. B. 2.6.5')" [value]="g.newest.fixedIn" (change)="change(g, { fixedIn: $any($event.target).value })" /></label>
            @if (g.reports.length > 1) { <div class="t-chips"><button type="button" class="t-pick" [attr.aria-pressed]="whole()" (click)="whole.set(!whole())">{{ whole() ? store.l('Changes apply to all ' + g.reports.length + ' reports of this fault', 'Änderungen gelten für alle ' + g.reports.length + ' Berichte dieses Fehlers') : store.l('Changes apply to the newest report only', 'Änderungen gelten nur für den neuesten Bericht') }}</button></div> }
            <p class="t-quiet">{{ store.l('Whoever sent it sees the state, the problem and the version with their code, nothing else.', 'Wer ihn geschickt hat, sieht mit seinem Code den Stand, das Problem und die Version, sonst nichts.') }}</p>
          </section>

          @for (r of g.reports; track r.id) {
            <section class="t-card">
              <h3><span class="t-code">{{ r.code }}</span> <small>{{ when(r.createdAt) }} · {{ r.board || '?' }}@if (r.side) { · {{ r.side }} } · {{ r.version || '?' }}@if (r.tester) { · {{ store.l('tester', 'Tester') }} }</small></h3>
              @if (r.manifest.text) { <p class="t-said">{{ r.manifest.text }}</p> }
              @if (r.manifest.contact) { <p class="t-quiet"><i class="bi bi-chat" aria-hidden="true"></i> {{ r.manifest.contact }}</p> }
              @if (facts(r).length) { <dl class="t-facts">@for (f of facts(r); track f[0]) { <dt>{{ f[0] }}</dt><dd>{{ f[1] }}</dd> }</dl> }
              @if (r.manifest.files?.length) { <ul class="t-files">@for (f of r.manifest.files; track f.name) { <li><i class="bi bi-file-earmark" aria-hidden="true"></i> {{ f.name }} <small>{{ f.size / 1000 | number: '1.0-0' }} kB@if (f.what) { · {{ f.what }} }</small></li> }</ul> }
              <label>{{ store.l('Note for the team', 'Notiz fürs Team') }}<input maxlength="2000" [value]="r.note" (change)="note(r, $any($event.target).value)" /></label>
              <div class="t-chips">
                @if (r.bundleAt) { <button type="button" class="t-btn t-second" (click)="download(r)"><i class="bi bi-download" aria-hidden="true"></i> {{ store.l('Logs', 'Protokolle') }} ({{ r.bundleSize / 1e6 | number: '1.1-1' }} MB)</button> }
                @else { <span class="t-quiet">{{ store.l('No logs arrived (yet).', 'Keine Protokolle angekommen (noch nicht).') }}</span> }
                <button type="button" class="t-btn t-second t-danger" (click)="remove(r)">{{ sure() === r.id ? store.l('Really delete?', 'Wirklich löschen?') : store.l('Delete', 'Löschen') }}</button>
              </div>
            </section>
          }
        </article>
      }
    </main>`,
  styles: [`
    .t-code { font-family: ui-monospace, monospace; letter-spacing: .06em; }
    .t-said { white-space: pre-wrap; }
    .t-facts { display: grid; grid-template-columns: max-content 1fr; gap: .15rem .8rem; margin: .4rem 0 .8rem; dt { color: var(--soft); } dd { margin: 0; overflow-wrap: anywhere; } }
    .t-files { list-style: none; padding: 0; margin: 0 0 .8rem; small { color: var(--soft); } }
  `],
})
export class TeamReports {
  readonly store = inject(TesterStore);
  /** Problems belong to the tester module: without it, reports keep their state and fix version only */
  readonly modules = inject(ModuleStore);
  private readonly live = inject(TesterLive);
  readonly all = signal<DiagReport[]>([]);
  readonly loaded = signal(false); readonly failed = signal(false);
  readonly queue = signal<'open' | 'LINKED' | 'done' | 'all'>('open');
  readonly search = signal(''); readonly source = signal(''); readonly sure = signal(''); readonly whole = signal(true);
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map(p => p.get('id') ?? '')), { initialValue: '' });

  readonly states: { id: DiagState; label: { en: string; de: string } }[] = [
    { id: 'NEW', label: { en: 'New', de: 'Neu' } }, { id: 'SEEN', label: { en: 'Seen', de: 'Angesehen' } }, { id: 'LINKED', label: { en: 'Known problem', de: 'Bekanntes Problem' } },
    { id: 'FIXED', label: { en: 'Fixed', de: 'Behoben' } }, { id: 'IGNORED', label: { en: 'Nothing to do', de: 'Nichts zu tun' } },
  ];

  /** The same fault is one group; reports without a signature stay alone */
  readonly groups = computed<Group[]>(() => {
    const by = new Map<string, DiagReport[]>();
    for (const r of this.all()) { const k = r.fingerprint || 'r:' + r.id, list = by.get(k); if (list) list.push(r); else by.set(k, [r]); }
    return [...by].map(([key, reports]) => {
      reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const newest = reports[0], text = reports.map(r => typeof r.manifest.text === 'string' ? r.manifest.text.trim() : '').find(t => !!t);
      return { key, reports, newest, source: newest.source, title: newest.signature || (text ? text.split('\n')[0].slice(0, 120) : newest.code) };
    }).sort((a, b) => b.newest.createdAt.localeCompare(a.newest.createdAt));
  });
  readonly sources = computed(() => [...new Set(this.all().map(r => r.source))].sort());
  private readonly inQueue = (g: Group, q: string) => q === 'all' || (q === 'open' ? ['NEW', 'SEEN'].includes(g.newest.state) : q === 'done' ? ['FIXED', 'IGNORED'].includes(g.newest.state) : g.newest.state === q);
  readonly queues = computed(() => ([['open', this.store.l('Open', 'Offen')], ['LINKED', this.store.l('Known', 'Bekannt')], ['done', this.store.l('Done', 'Erledigt')], ['all', this.store.l('All', 'Alle')]] as const)
    .map(([id, label]) => ({ id, label, count: this.groups().filter(g => this.inQueue(g, id)).length })));
  readonly list = computed(() => {
    const q = this.search().trim().toLowerCase(), src = this.source();
    return this.groups().filter(g => this.inQueue(g, this.queue()) && (!src || g.source === src)
      && (!q || g.reports.some(r => [r.code, r.board, r.version, r.signature, r.manifest.text ?? '', r.manifest.contact ?? ''].join(' ').toLowerCase().includes(q))));
  });
  readonly group = computed(() => this.groups().find(g => g.reports.some(r => r.id === this.id())));

  constructor() { void this.load(); }

  private async load(): Promise<void> {
    if (!LIVE) { this.all.set(EXAMPLES.map(r => ({ ...r }))); this.loaded.set(true); return; }
    try { this.all.set(await this.live.reports()); this.failed.set(false); } catch { this.failed.set(true); }
    this.loaded.set(true);
  }

  async change(g: Group, change: DiagChange): Promise<void> {
    const all = this.whole() && g.reports.length > 1;
    const targets = all ? g.reports : [g.newest];
    if (!LIVE) {
      this.all.update(list => list.map(r => targets.includes(r) || targets.some(t => t.id === r.id) ? { ...r, ...change, ...(change.problem && !change.state && ['NEW', 'SEEN'].includes(r.state) ? { state: 'LINKED' as DiagState } : {}) } : r));
      return;
    }
    try { await this.live.changeReport(g.newest.id, change, all); await this.load(); } catch { this.failed.set(true); }
  }

  async note(r: DiagReport, note: string): Promise<void> {
    if (!LIVE) { this.all.update(l => l.map(x => x.id === r.id ? { ...x, note } : x)); return; }
    try { await this.live.changeReport(r.id, { note }, false); await this.load(); } catch { this.failed.set(true); }
  }

  async remove(r: DiagReport): Promise<void> {
    if (this.sure() !== r.id) { this.sure.set(r.id); return; }
    this.sure.set('');
    if (!LIVE) { this.all.update(l => l.filter(x => x.id !== r.id)); return; }
    try { await this.live.removeReport(r.id); await this.load(); } catch { this.failed.set(true); }
  }

  async download(r: DiagReport): Promise<void> {
    if (!LIVE) return;
    try {
      const url = URL.createObjectURL(await this.live.reportBundle(r.id));
      const a = document.createElement('a'); a.href = url; a.download = `${r.code}-${r.bundleName}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch { this.failed.set(true); }
  }

  facts(r: DiagReport): [string, string][] {
    const m = r.manifest, out: [string, string][] = [];
    if (m.app?.name) out.push([this.store.l('App', 'App'), `${m.app.name} ${m.app.version ?? ''}`.trim()]);
    for (const [k, v] of Object.entries(m.platform ?? {})) if (v) out.push([k, v]);
    for (const [k, v] of Object.entries(m.hardware ?? {})) if (v?.length) out.push([k, v.join(', ')]);
    return out;
  }
  tone(s: DiagState): string { return s === 'NEW' ? 'need' : s === 'SEEN' || s === 'LINKED' ? 'test' : 'done'; }
  versions(g: Group): string { return [...new Set(g.reports.map(r => r.version).filter(Boolean))].slice(0, 3).join(', ') || '?'; }
  boards(g: Group): string { return [...new Set(g.reports.map(r => r.board).filter(Boolean))].slice(0, 3).join(', '); }
  when(d: string): string { return new Date(d).toLocaleString(this.store.s().lang === 'de' ? 'de' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }); }
  ago(d: string): string {
    const h = Math.max(0, (Date.now() - Date.parse(d)) / 3.6e6);
    return h < 1 ? this.store.l('just now', 'gerade') : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} ${this.store.l('days', 'Tage')}`;
  }
}
