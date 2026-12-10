import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AREAS, DEVICES, Problem, STATUSES, Status, VERSIONS } from '../tester-data';
import { TesterGallery } from '../tester-gallery';
import { Queue, TesterStore } from '../tester-store';
import { IMAGES, ReleaseStore, productOf } from '../admin/release-store';
import { AdminStore } from '../admin/admin-store';
import { LIVE } from '../tester-live';

/** All problems of all devices: pick one on the left, decide on the right. */
@Component({
  selector: 'app-team-problems',
  imports: [RouterLink, TesterGallery],
  template: `
    <main class="t-desk" [class.open]="problem()">
      <section class="t-inbox">
        <a class="t-btn t-primary t-new" routerLink="/test/team/problems/new"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ store.l('New problem', 'Neues Problem') }}</a>
        <div class="t-views" role="group" [attr.aria-label]="store.l('State', 'Stand')">
          @for (q of queues(); track q.id) { <button type="button" [attr.aria-pressed]="queue() === q.id" (click)="queue.set(q.id)">{{ q.label }} <b class="t-count">{{ q.count }}</b></button> }
        </div>
        <div class="t-filter">
          <input type="search" [attr.aria-label]="store.l('Search', 'Suchen')" [placeholder]="store.l('Search', 'Suchen')" [value]="search()" (input)="search.set($any($event.target).value)" />
          <select [attr.aria-label]="store.l('Device', 'Gerät')" (change)="device.set($any($event.target).value)"><option value="">{{ store.l('All devices', 'Alle Geräte') }}</option>@for (d of devices; track d) { <option [value]="d" [selected]="d === device()">{{ d }}</option> }</select>
        </div>
        <ul class="t-rows">
          @for (p of list(); track p.id) {
            <li class="g-{{ store.isDone(p) ? 'done' : states[p.status].group }}"><a [class.on]="p.id === problem()?.id" [routerLink]="['/test/team/problems', p.id]" queryParamsHandling="preserve">
              <span>{{ store.t(p.text) }}<small>{{ deviceText(p) }} · {{ store.t(states[p.status].team) }}@if (p.owner) { · {{ p.owner }} }@if (store.needsBackport(p)) { · {{ store.l('backport open', 'Backport offen') }} }</small></span>
              @if (p.block) { <em class="t-flag"><i class="bi bi-exclamation-octagon" aria-hidden="true"></i> {{ p.flight ? store.l('Flight', 'Flug') : store.l('Blocks', 'Blockiert') }}</em> }
              @if (store.allFiles(p.id).length; as n) { <small class="t-clip" [title]="store.l('files', 'Dateien')"><i class="bi bi-paperclip" aria-hidden="true"></i>{{ n }}</small> }
              @if (store.affected(p.id); as n) { <b [title]="store.l('affected', 'betroffen')"><i class="bi bi-person" aria-hidden="true"></i>{{ n }}</b> }
            </a></li>
          } @empty { <li class="t-quiet">{{ store.l('Nothing here.', 'Hier ist nichts.') }}</li> }
        </ul>
      </section>

      @if (problem(); as p) {
        <article class="t-case">
          <a class="t-back" routerLink="/test/team/problems" queryParamsHandling="preserve"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('All problems', 'Alle Probleme') }}</a>
          <header class="t-card t-casehead">
            <div><small class="t-label">{{ deviceText(p) }} · {{ area(p) }}</small><h2>{{ store.t(p.text) }}</h2>
              <p class="t-quiet">{{ store.l('Testers see:', 'Tester sehen:') }} {{ seen(p) }}
                @if (p.fixIn && fixRelease(p.fixIn); as x) { · <a class="w-chip" [routerLink]="['/test/team/releases', x.id]"><i class="bi bi-box-seam" aria-hidden="true"></i> {{ store.l('fix in', 'Fix in') }} {{ x.version }}</a> }</p></div>
            <div class="t-chips">
              <a class="t-btn t-second" [routerLink]="['/test/team/problems', p.id, 'edit']"><i class="bi bi-pencil" aria-hidden="true"></i> {{ store.l('Edit', 'Bearbeiten') }}</a>
              <button type="button" class="t-pick" [attr.aria-pressed]="!!p.owner" (click)="store.team(p.id, { owner: p.owner ? '' : me() })">{{ p.owner ? store.l('Taken by', 'Übernommen von') + ' ' + p.owner : store.l('I take it', 'Ich übernehme') }}</button>
              <button type="button" class="t-pick" [attr.aria-pressed]="!!p.block" (click)="store.team(p.id, { block: !p.block })">{{ store.l('Blocks release', 'Blockiert Freigabe') }}</button>
              <button type="button" class="t-pick" (click)="copy(p)"><i class="bi bi-github" aria-hidden="true"></i> {{ copied() ? store.l('Copied', 'Kopiert') : store.l('Copy as issue', 'Als Issue kopieren') }}</button>
            </div>
          </header>

          <section class="t-card t-decide">
            <h3>{{ store.l('State', 'Stand') }}</h3>
            @for (g of steps(); track g.label) { <div class="t-step"><small>{{ g.label }}</small><div class="t-chips">@for (s of g.list; track s) { <button type="button" class="t-pick" [attr.aria-pressed]="p.status === s" (click)="store.team(p.id, { status: s, ask: '' })">{{ store.t(states[s].team) }}</button> }</div></div> }
            @if (states[p.status].group === 'need') {
              <label>{{ store.l('Question to the testers', 'Frage an die Tester') }}<input maxlength="140" [value]="p.ask ? store.t(p.ask) : ''" [placeholder]="store.say(p)" (change)="store.team(p.id, { ask: $any($event.target).value.trim() })" /></label>
            }
            @if (states[p.status].group === 'test') {
              <label>{{ store.l('Fix is in', 'Fix steckt in') }}<select (change)="store.team(p.id, { fixIn: $any($event.target).value })">@for (v of versions; track v.id) { <option [value]="v.id" [selected]="v.id === store.fixIn(p)">{{ store.t(v.label) }}</option> }</select></label>
            }
            @if (store.otherLines(p); as others) { @if (others.length) {
              <div class="t-lines">
                <small>{{ store.l('Other release lines', 'Andere Release-Linien') }}@if (store.lineOf(store.fixIn(p)); as own) { · {{ store.l('the fix is in', 'der Fix ist in') }} {{ own }} }</small>
                @for (o of others; track o.line.id) {
                  <div class="t-line"><b>{{ o.line.name }} <span class="t-tag">{{ lineStatus(o.line.status) }}</span></b>
                    <div class="t-chips">
                      @for (c of fixChoices(); track c.id) { <button type="button" class="t-pick" [attr.aria-pressed]="(o.fix?.state ?? '') === c.id" (click)="store.lineFix(p.id, o.line.id, c.id ? { state: c.id, fixIn: c.id === 'fixed' ? (o.fix?.fixIn ?? versionsOf(o.line.id)[0]?.id) : undefined } : null)">{{ c.label }}</button> }
                    </div>
                    @if (o.fix?.state === 'fixed' && versionsOf(o.line.id).length) {
                      <label>{{ store.l('In version', 'In Version') }}<select (change)="store.lineFix(p.id, o.line.id, { state: 'fixed', fixIn: $any($event.target).value })">@for (v of versionsOf(o.line.id); track v.id) { <option [value]="v.id" [selected]="v.id === o.fix?.fixIn">{{ store.t(v.label) }}</option> }</select></label>
                    }
                  </div>
                }
              </div>
            } }
            <details><summary>{{ store.l('Merge with another problem', 'Mit anderem Problem zusammenlegen') }}</summary>
              <select [attr.aria-label]="store.l('Merge into', 'Zusammenlegen mit')" #into><option value="">{{ store.l('Choose', 'Wählen') }}</option>@for (o of others(); track o.id) { <option [value]="o.id">{{ store.t(o.text) }}</option> }</select>
              <a class="t-btn t-second" [routerLink]="['/test/team/problems', into.value || p.id]" (click)="into.value && store.merge(p.id, into.value)">{{ store.l('Merge', 'Zusammenlegen') }}</a>
            </details>
            @for (m of store.mergedInto(p.id); track m.id) { <p class="t-quiet">+ {{ m.text }} <button type="button" class="t-link" (click)="store.unmerge(m.id)">{{ store.l('Separate', 'Trennen') }}</button></p> }
          </section>

          <section class="t-card t-evidence">
            @if (files().length) { <h3>{{ store.l('Photos, videos, logs', 'Fotos, Videos, Logs') }} <small>{{ files().length }}</small></h3> <app-tester-gallery [files]="files()" /> }
            @if (p.details?.length) { <dl class="t-facts">@for (d of p.details; track $index) { <div><dt>{{ store.detailName(d) }}</dt><dd>{{ store.detailText(d) }}</dd></div> }</dl> }
            <h3>{{ store.l('Who is affected?', 'Wen betrifft es?') }} <small>{{ yes() }} {{ store.l('yes', 'ja') }} · {{ evidence().length - yes() }} {{ store.l('no', 'nein') }}</small></h3>
            @if (suspect()) { <p class="t-suspect"><i class="bi bi-search" aria-hidden="true"></i> {{ store.l('Only affected with:', 'Betroffen nur mit:') }} {{ suspect() }}</p> }
            @if (!pattern().length) { <p class="t-quiet">{{ store.l('Nobody has answered yet.', 'Noch hat niemand geantwortet.') }}</p> }
            @else { <details><summary>{{ store.l('By hardware', 'Nach Hardware') }}</summary>
            @for (f of pattern(); track f.name) {
              <div class="t-facet"><small>{{ f.name }}</small>
                @for (v of f.values; track v.value) {
                  <div [class.hot]="v.hot"><span>{{ v.value }}</span><span class="t-dots" aria-hidden="true">@for (d of v.dots; track $index) { <i [class.yes]="d"></i> }</span><b>{{ v.yes }} {{ store.l('yes', 'ja') }} · {{ v.no }} {{ store.l('no', 'nein') }}</b></div>
                }</div>
            }</details> }
          </section>

          <section class="t-card t-talk">
            <h3>{{ store.l('Replies', 'Antworten') }}</h3>
            <ol class="t-posts">
              @for (x of posts(); track x.id) {
                <li [class.team]="x.team"><b>{{ x.name }}</b> @if (!x.team) { <span class="t-kind {{ x.kind }}">{{ kind(x.kind) }}</span> }@if (x.text) { <p>{{ x.text }}</p> }<app-tester-gallery [files]="x.files" />@if (x.used) { <small>{{ x.used }}</small> }</li>
              } @empty { <li class="t-quiet">{{ store.l('No replies yet.', 'Noch keine Antworten.') }}</li> }
            </ol>
            <form class="t-inline" (submit)="send($event, p)"><input [attr.aria-label]="store.l('Reply as the team', 'Als Team antworten')" [placeholder]="store.l('Reply as the team', 'Als Team antworten')" [value]="text()" (input)="text.set($any($event.target).value)" /><button class="t-btn t-primary" type="submit" [disabled]="!text().trim()">{{ store.l('Send', 'Absenden') }}</button></form>
          </section>
        </article>
      } @else {
        <div class="t-case t-empty t-card"><i class="bi bi-inboxes" aria-hidden="true"></i><p>{{ store.l('Choose a problem', 'Wähle ein Problem') }}</p></div>
      }
    </main>`,
})
export class TeamProblems {
  readonly store = inject(TesterStore);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  readonly devices = DEVICES; readonly states = STATUSES; readonly versions = VERSIONS;
  readonly steps = computed(() => {
    const l = this.store.l.bind(this.store);
    const list = (...s: Status[]) => s;
    return [{ label: l('The team works on it', 'Das Team arbeitet daran'), list: list('open', 'failed') }, { label: l('Ask testers', 'Tester fragen'), list: list('reproduce', 'info') },
      { label: l('Let testers check', 'Tester prüfen lassen'), list: list('attempt', 'fixed', 'retest') }, { label: l('Put aside', 'Ablegen'), list: list('later', 'confirmed') }];
  });
  // Filters live in the address, so a view can be bookmarked or sent to someone
  private readonly query = this.route.snapshot.queryParamMap;
  /** The release a fix is in, when Igor knows it */
  private readonly releases = inject(ReleaseStore);
  fixRelease(version: string) { const name = this.store.versionName(version); return this.releases.releases().find(x => productOf(x) === IMAGES && (x.version === version || x.version === name)); }
  readonly queue = signal<Queue | 'all' | 'backport' | 'blocks'>((this.query.get('view') as Queue) || 'todo');
  readonly search = signal(this.query.get('q') ?? ''); readonly device = signal(this.query.get('device') ?? '');
  private readonly router = inject(Router);
  // A link to this page from this page (side bar, chips) changes only the address: the filters follow.
  // The address written below is skipped: it may arrive after the next key press.
  private readonly follow = this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(q => {
    // Only this page's own update is skipped; Back and Forward bring the same mark along and are followed
    const n = this.router.currentNavigation(); if (n?.trigger === 'imperative' && n.extras.state?.['own']) return;
    this.queue.set((q.get('view') as Queue) || 'todo'); this.search.set(q.get('q') ?? ''); this.device.set(q.get('device') ?? '');
  });
  private readonly keep = effect(() => {
    const view = this.queue(), q = this.search().trim(), device = this.device();
    untracked(() => void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, state: { own: true }, queryParams: { view: view === 'todo' ? null : view, q: q || null, device: device || null } }));
  }); readonly text = signal(''); readonly copied = signal(false);
  readonly problem = computed(() => { const id = this.store.resolve(this.params().get('id') ?? ''); return this.store.all().find(p => p.id === id); });
  readonly me = computed(() => this.store.s().name || 'Team');
  private readonly found = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.store.all().filter(p => (!this.device() || p.devices.includes(this.device())) && (!q || this.store.t(p.text).toLowerCase().includes(q)));
  });
  readonly queues = computed(() => {
    const l = this.store.l.bind(this.store), all = this.found();
    const n = (q: Queue) => all.filter(p => this.store.queue(p) === q).length;
    return [
      { id: 'todo' as const, label: l('To do', 'Zu tun'), count: n('todo') }, { id: 'waiting' as const, label: l('With testers', 'Bei Testern'), count: n('waiting') },
      { id: 'later' as const, label: l('Later', 'Später'), count: n('later') }, { id: 'done' as const, label: l('Fixed', 'Behoben'), count: n('done') },
      { id: 'blocks' as const, label: l('Blocks', 'Blockiert'), count: all.filter(p => p.block && this.store.queue(p) !== 'done').length },
      { id: 'backport' as const, label: l('Backports', 'Backports'), count: all.filter(p => this.store.needsBackport(p)).length },
      { id: 'all' as const, label: l('All', 'Alle'), count: all.length }].filter(q => (q.id !== 'backport' && q.id !== 'blocks') || q.count || this.queue() === q.id);
  });
  readonly fixChoices = computed(() => {
    const l = this.store.l.bind(this.store);
    return [{ id: '' as const, label: l('Undecided', 'Ungeklärt') }, { id: 'needed' as const, label: l('Affected, fix needed', 'Betroffen, Fix nötig') },
      { id: 'fixed' as const, label: l('Fixed', 'Behoben') }, { id: 'not' as const, label: l('Not affected', 'Nicht betroffen') }, { id: 'skip' as const, label: l('No fix there', 'Dort kein Fix') }];
  });
  versionsOf(line: string) { return VERSIONS.filter(v => v.line === line); }
  lineStatus(s: string): string {
    const l = this.store.l.bind(this.store);
    return ({ development: l('in development', 'in Entwicklung'), stable: l('stable', 'stabil'), maintenance: l('fixes only', 'nur Fixes'), ended: l('ended', 'beendet') } as Record<string, string>)[s] ?? s;
  }
  /** Dangerous first, then what blocks a release, then what hits most people. */
  readonly list = computed(() => {
    const weight = (p: Problem) => (p.flight ? 2000 : 0) + (p.block ? 1000 : 0) + this.store.affected(p.id);
    const q = this.queue();
    return this.found().filter(p => q === 'all' || (q === 'backport' ? this.store.needsBackport(p) : q === 'blocks' ? !!p.block && this.store.queue(p) !== 'done' : this.store.queue(p) === q)).sort((a, b) => weight(b) - weight(a));
  });
  readonly others = computed(() => this.store.all().filter(p => p.id !== this.problem()?.id));
  readonly evidence = computed(() => { const p = this.problem(); return p ? this.store.evidence(p.id) : []; });
  readonly posts = computed(() => { const p = this.problem(); return p ? this.store.thread(p.id)!.posts : []; });
  readonly files = computed(() => { const p = this.problem(); return p ? this.store.allFiles(p.id) : []; });
  readonly yes = computed(() => this.evidence().filter(x => x.yes).length);
  readonly pattern = computed(() => {
    const l = this.store.l.bind(this.store), all = this.evidence(), total = this.yes();
    const names = [l('Air unit', 'Luftgerät'), l('Radio, air', 'Funk, Luft'), l('Camera', 'Kamera'), l('Ground unit', 'Bodengerät'), l('Radio, ground', 'Funk, Boden'), l('Version, air', 'Version, Luft'), l('Version, ground', 'Version, Boden')];
    return names.map((name, i) => ({ name, values: [...new Set(all.map(x => x.facets[i]))].map(value => {
      const rows = all.filter(x => x.facets[i] === value), yes = rows.filter(x => x.yes).length, no = rows.length - yes;
      // Every affected tester has it and nobody else does.
      return { value, yes, no, hot: total >= 2 && all.length > total && yes === total && !no, dots: [...Array(yes).fill(true), ...Array(no).fill(false)] as boolean[] };
    }).sort((a, b) => b.yes - a.yes) })).filter(f => f.values.length);
  });
  readonly suspect = computed(() => this.pattern().flatMap(f => f.values.filter(v => v.hot).map(v => `${f.name} ${v.value}`)).join(', '));

  constructor() {
    if (!LIVE || inject(AdminStore).signedIn()) void this.releases.load();
    // Another problem: never carry over a half-written reply. Show the list it is in when opened by a link.
    effect(() => { this.params().get('id'); untracked(() => {
      this.text.set(''); this.copied.set(false);
      const p = this.problem();
      if (p && !this.list().includes(p)) this.queue.set(this.queue() === 'backport' && this.store.needsBackport(p) ? 'backport' : this.store.queue(p));
    }); });
  }
  deviceText(p: Problem): string { return p.devices.length > 3 ? `${p.devices.length} ${this.store.l('devices', 'Geräte')}` : [...new Set(p.devices)].join(', '); }
  area(p: Problem): string { return this.store.areas(p).map(id => this.store.t(AREAS.find(a => a.id === id)!.label)).join(', '); }
  seen(p: Problem): string {
    const l = this.store.l.bind(this.store), g = this.store.isDone(p) ? 'done' : STATUSES[p.status].group;
    const name = { need: l('We need you', 'Wir brauchen dich'), test: l('Please test', 'Bitte testen'), open: l('Open', 'Offen'), later: l('Later', 'Später'), done: l('Fixed', 'Behoben') }[g];
    return [name, g === 'done' ? '' : this.store.say(p)].filter(Boolean).join(' · ');
  }
  kind(k: string): string {
    const l = this.store.l.bind(this.store);
    return ({ same: l('Same here', 'Genau so'), but: l('Yes, but', 'Ja, aber'), not: l('Not for me', 'Bei mir nicht'), fixed: l('Fixed', 'Behoben'), almost: l('Almost, but', 'Fast, aber'), broken: l('Not fixed', 'Nicht behoben') } as Record<string, string>)[k] ?? '';
  }
  send(event: Event, p: Problem): void {
    event.preventDefault();
    if (!this.text().trim()) return;
    this.store.teamReply(p.id, this.text().trim());
    this.text.set('');
  }
  /** Ready to paste into GitHub. Without the names of the testers. */
  copy(p: Problem): void {
    const posts = this.store.thread(p.id)!.posts.filter(x => !x.team);
    const body = [`# ${this.store.t(p.text)}`, '', `${p.devices.join(', ')} · ${this.area(p)} · ${this.store.t(STATUSES[p.status].team)}`,
      this.suspect() ? `${this.store.l('Only affected with:', 'Betroffen nur mit:')} ${this.suspect()}` : '', '',
      ...(p.details ?? []).map(d => `- ${this.store.detailName(d)}: ${this.store.detailText(d)}`),
      ...posts.map(x => `- ${[this.kind(x.kind), x.text, x.used].filter(Boolean).join(' – ')}`)].join('\n');
    navigator.clipboard?.writeText(body).then(() => this.copied.set(true), () => undefined);
  }
}
