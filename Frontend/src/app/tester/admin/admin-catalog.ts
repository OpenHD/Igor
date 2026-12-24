import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DEVICES } from '../tester-data';
import { IMAGES, ReleaseStore } from './release-store';
import { TesterStore } from '../tester-store';
import { ModuleStore } from '../modules';
import { CHANNELS, CatalogStore, Channel, Entry, FileInput, SourceObject, Storage, size } from './catalog-store';

type Tab = 'all' | Channel | 'trash';
const blank = (): FileInput => ({ version: '', channel: 'NIGHTLY', device: null, kind: 'IMAGE', name: '', description: '' });

/** Everything people can download, by version or by device: upload, take over from old buckets, move, pin, delete. */
@Component({
  selector: 'app-admin-catalog',
  imports: [DatePipe, NgTemplateOutlet, RouterLink],
  template: `
    <main>
      <header class="t-head">
        <div class="a-tools"><input type="search" [attr.aria-label]="t.l('Search', 'Suchen')" [placeholder]="t.l('Search', 'Suchen')" [value]="search()" (input)="search.set($any($event.target).value)" />
          <select class="a-devpick" [attr.aria-label]="t.l('Filter by device', 'Nach Gerät filtern')" (change)="device.set($any($event.target).value)"><option value="">{{ t.l('All devices', 'Alle Geräte') }}</option>
            @for (d of c.devices(); track d.id) { <option [value]="d.slug" [selected]="d.slug === device()">{{ d.manufacturerName }} – {{ d.name }}</option> }</select>
          <button type="button" class="t-btn t-second" [attr.aria-pressed]="panel() === 'adopt'" (click)="open('adopt')"><i class="bi bi-box-arrow-in-down" aria-hidden="true"></i> {{ t.l('From a bucket', 'Aus Bucket') }}</button>
          <button type="button" class="t-btn t-primary" [attr.aria-pressed]="panel() === 'upload'" (click)="open('upload')"><i class="bi bi-upload" aria-hidden="true"></i> {{ t.l('Upload', 'Hochladen') }}</button></div></header>

      @if (panel() !== 'none') {
        <form class="t-card a-edit" (submit)="submit($event)">
          @if (panel() === 'upload') {
            <label class="a-wide">{{ t.l('File', 'Datei') }}<input #picker type="file" (change)="pick(picker.files)" required /></label>
          } @else {
            <label>{{ t.l('Bucket', 'Bucket') }}<select (change)="source.set($any($event.target).value); objects.set([])">
              @for (s of sources(); track s.id) { <option [value]="s.id" [selected]="s.id === source()">{{ s.name }} ({{ roleName(s.role) }})</option> }</select></label>
            <label>{{ t.l('Folder', 'Ordner') }}<span class="a-row"><input [value]="prefix()" (input)="prefix.set($any($event.target).value)" placeholder="Downloader/release/" />
              <button type="button" class="t-btn t-second" (click)="browse()">{{ t.l('Show', 'Anzeigen') }}</button></span></label>
            @if (objects().length) {
              <ul class="a-list a-wide a-objects">
                @for (o of objects(); track o.key) {
                  <li [class.off]="o.taken"><span class="a-name"><i class="bi bi-file-earmark-binary" aria-hidden="true"></i><span><strong class="a-mono">{{ o.key }}</strong><small>{{ fmt(o.size) }} · {{ o.modified | date: 'yyyy-MM-dd' }}@if (o.taken) { · {{ t.l('in the catalog', 'im Katalog') }} }</small></span></span>
                    @if (!o.taken) { <button type="button" class="t-btn" [class.t-primary]="chosen() === o.key" [attr.aria-pressed]="chosen() === o.key" (click)="choose(o)">{{ t.l('Choose', 'Wählen') }}</button> }</li>
                }
              </ul>
            }
          }
          @if (panel() === 'upload' || chosen()) {
            <label>{{ t.l('Version', 'Version') }}<input [value]="meta().version" (input)="patch({ version: $any($event.target).value.trim() })" placeholder="2.7.0" required /></label>
            <label>{{ t.l('Channel', 'Kanal') }}<select (change)="patch({ channel: $any($event.target).value })">@for (c of channels; track c) { <option [value]="c" [selected]="c === meta().channel">{{ label(c) }}</option> }</select></label>
            <label>{{ t.l('Device', 'Gerät') }}<select (change)="patch({ device: $any($event.target).value || null })"><option value="">{{ t.l('Choose…', 'Auswählen…') }}</option>
              @for (d of c.devices(); track d.id) { <option [value]="d.slug" [selected]="d.slug === meta().device">{{ d.manufacturerName }} – {{ d.name }}</option> }</select></label>
            <label>{{ t.l('Kind', 'Art') }}<select (change)="patch({ kind: $any($event.target).value })"><option value="IMAGE" [selected]="meta().kind === 'IMAGE'">{{ t.l('Image for a card', 'Image für eine Karte') }}</option><option value="UPDATE" [selected]="meta().kind === 'UPDATE'">{{ t.l('Update package', 'Update-Paket') }}</option></select></label>
            <label>{{ t.l('Name in the ImageWriter', 'Name im ImageWriter') }}<input [value]="meta().name" (input)="patch({ name: $any($event.target).value })" [placeholder]="'OpenHD ' + (meta().version || '2.7.0')" /></label>
            <label>{{ t.l('Description', 'Beschreibung') }}<input [value]="meta().description" (input)="patch({ description: $any($event.target).value })" /></label>
            <label>{{ t.l('Released on (only for older images)', 'Veröffentlicht am (nur für ältere Images)') }}<input type="date" [max]="today" [value]="meta().releaseDate || ''" (input)="patch({ releaseDate: $any($event.target).value || null })" /></label>
            <p class="t-quiet">{{ t.l('Igor computes size and checksums itself and publishes the file once it is checked.', 'Größe und Prüfsummen rechnet Igor selbst aus und veröffentlicht die Datei, sobald sie geprüft ist.') }}</p>
            <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="open('none')">{{ t.l('Cancel', 'Abbrechen') }}</button>
              <button type="submit" class="t-btn t-primary" [disabled]="!ready()">{{ panel() === 'upload' ? t.l('Upload', 'Hochladen') : t.l('Take over', 'Übernehmen') }}</button></div>
          }
        </form>
      }
      @for (u of c.uploads(); track u.name) {
        <div class="a-upload" role="status"><span><strong>{{ u.name }}</strong> @if (u.error) { <span class="t-no">{{ u.error }}</span> } @else { {{ fmt(u.done) }} / {{ fmt(u.total) }} }</span>
          <span class="a-track"><span [style.width.%]="100 * u.done / u.total"></span></span>
          @if (u.error || u.done >= u.total) { <button type="button" class="t-icon" [attr.aria-label]="t.l('Hide', 'Ausblenden')" (click)="c.forget(u.name)"><i class="bi bi-x-lg" aria-hidden="true"></i></button> }</div>
      }

      <div class="t-views" role="group" [attr.aria-label]="t.l('Channel', 'Kanal')">
        @for (x of tabs(); track x.id) { <button type="button" [attr.aria-pressed]="tab() === x.id" (click)="tab.set(x.id)">{{ x.name }} <b class="t-count">{{ x.count }}</b></button> }
      </div>
      @if (!device()) { <div class="t-tabs a-by" role="group" [attr.aria-label]="t.l('Group by', 'Gruppieren nach')">
        <button type="button" [attr.aria-pressed]="byVersion()" (click)="by.set('version')">{{ t.l('By version', 'Nach Version') }}</button><button type="button" [attr.aria-pressed]="!byVersion()" (click)="by.set('device')">{{ t.l('By device', 'Nach Gerät') }}</button></div> }
      @if (c.error()) { <p class="t-error a-group" role="alert">{{ c.error() }}</p> }
      @if (tab() === 'trash' && shown().length) { <p class="t-quiet a-group">{{ t.l('Files in the trash are no longer offered and are removed from all storage after 14 days.', 'Dateien im Papierkorb werden nicht mehr angeboten und nach 14 Tagen aus allen Speichern entfernt.') }}</p> }

      @if (byVersion()) {
        @for (p of products(); track p.slug) {
          <section class="a-group">
            <h2>{{ p.name }}</h2>
            <ul class="a-list a-versions">@for (v of p.shown; track v.id) { <ng-container [ngTemplateOutlet]="version" [ngTemplateOutletContext]="{ $implicit: v }" /> }</ul>
            @if (p.older.length) {
              <details class="a-oldnightly"><summary>{{ t.l('Older nightlies', 'Ältere Nightlies') }}: {{ p.older.length }}</summary>
                <ul class="a-list a-versions">@for (v of p.older; track v.id) { <ng-container [ngTemplateOutlet]="version" [ngTemplateOutletContext]="{ $implicit: v }" /> }</ul></details>
            }
          </section>
        }
      } @else {
        @for (g of groups(); track g.key) {
          <section class="a-group">
            <h2>@if (g.device && !device()) { <a [routerLink]="[]" [queryParams]="{ device: g.device }" queryParamsHandling="merge">{{ g.name }}</a> } @else { {{ g.name }} } <small>{{ g.entries.length }}</small>
              @if (g.device && deviceProblems(g.device)) { <a class="w-chip a-h2link" routerLink="/test/team/problems" [queryParams]="{ view: 'all', device: deviceProblems(g.device) }" [title]="t.l('Problems with this device', 'Probleme mit diesem Gerät')"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i></a> }</h2>
            <ul class="a-list a-entries">
              @for (x of g.entries; track x.id) { <ng-container [ngTemplateOutlet]="file" [ngTemplateOutletContext]="{ $implicit: x }" /> }
            </ul>
          </section>
        }
      }
      @if (!shown().length) { <p class="t-quiet a-group">{{ tab() === 'trash' ? t.l('The trash is empty.', 'Der Papierkorb ist leer.') : t.l('Nothing here yet. Files come from the builds, or upload one.', 'Hier ist noch nichts. Dateien kommen aus den Builds, oder lade eine hoch.') }}</p> }
      <p class="t-quiet a-group a-older">{{ t.l('Images with addresses entered by hand are on the older pages:', 'Images mit von Hand eingetragenen Adressen stehen auf den älteren Seiten:') }}
        <a routerLink="/test/admin/images">{{ t.l('Images', 'Images') }}</a>, <a routerLink="/test/admin/categories">{{ t.l('Categories', 'Kategorien') }}</a>, <a routerLink="/test/admin/lists">{{ t.l('Lists', 'Listen') }}</a></p>

      <ng-template #version let-v>
        <li class="a-version">
          <button type="button" class="a-name a-open" [attr.aria-expanded]="isOpen(v.id)" (click)="toggle(v.id)"><i class="bi {{ isOpen(v.id) ? 'bi-chevron-down' : 'bi-chevron-right' }}" aria-hidden="true"></i>
            <span><strong>{{ v.version }}</strong>
              <small>{{ v.files.length }} {{ v.files.length === 1 ? t.l('file', 'Datei') : t.l('files', 'Dateien') }} · {{ fmt(v.size) }} · {{ v.at | date: 'yyyy-MM-dd' }}@if (v.devices) { · {{ v.devices }} }</small>
              @if (v.odd) { <small class="t-wait">{{ v.odd }} {{ v.odd === 1 ? t.l('file needs a look', 'Datei braucht einen Blick') : t.l('files need a look', 'Dateien brauchen einen Blick') }}</small> }</span></button>
          <span class="a-stats"><span><i class="bi bi-download" aria-hidden="true"></i> {{ v.downloads }}<span class="visually-hidden"> Downloads</span></span></span>
          @if (v.first.releaseStatus === 'PUBLISHED' && !v.first.trashedAt) {
            <select [attr.aria-label]="t.l('Channel', 'Kanal') + ': ' + v.version" (change)="ask(v.first, $any($event.target))">@for (ch of channels; track ch) { <option [value]="ch" [selected]="ch === v.first.channel">{{ label(ch) }}</option> }</select>
          } @else { <span class="a-stats">{{ label(v.first.channel) }}</span> }
          <a class="t-btn t-second" [routerLink]="['/test/team/releases', v.id]" [attr.aria-label]="t.l('Open version', 'Version öffnen') + ' ' + v.version">{{ t.l('Open', 'Öffnen') }}</a>
          @if (move(); as m) { @if (m.x.releaseId === v.id) {
            <p class="a-confirm" role="alert">{{ t.l('Move version', 'Version') }} {{ m.x.version }} ({{ siblings(m.x) }} {{ siblings(m.x) === 1 ? t.l('file', 'Datei') : t.l('files', 'Dateien') }}) {{ t.l('to', 'nach') }} {{ label(m.channel) }}{{ t.l('?', ' verschieben?') }}
                  <button type="button" class="t-btn t-primary" (click)="promote()">{{ t.l('Yes, move', 'Ja, verschieben') }}</button><button type="button" class="t-btn t-second" (click)="cancel()">{{ t.l('Cancel', 'Abbrechen') }}</button></p>
          } }
          @if (isOpen(v.id)) { <ul class="a-list a-entries">@for (x of v.files; track x.id) { <ng-container [ngTemplateOutlet]="file" [ngTemplateOutletContext]="{ $implicit: x }" /> }</ul> }
        </li>
      </ng-template>
      <ng-template #file let-x>
        <li [class.off]="x.trashedAt">
          <span class="a-name"><i class="bi {{ x.kind === 'UPDATE' ? 'bi-arrow-repeat' : 'bi-sd-card' }}" aria-hidden="true"></i>
            <span><strong>{{ x.name }} <a class="w-chip" [routerLink]="['/test/team/releases', x.releaseId]" [title]="t.l('Its release', 'Sein Release')"><i class="bi bi-box-seam" aria-hidden="true"></i> {{ x.version }}</a>@if (x.pinned) { <i class="bi bi-pin-angle-fill a-pinned" [attr.title]="t.l('Pinned: rules leave it alone', 'Angeheftet: Regeln lassen es in Ruhe')" aria-hidden="true"></i> }</strong>
              <small><span class="a-mono">{{ x.filename }}</span> · {{ fmt(x.size) }} · {{ (x.publishedAt || x.createdAt) | date: 'yyyy-MM-dd' }} · {{ x.createdBy }}@if (x.buildUrl) { · <a [href]="x.buildUrl" target="_blank" rel="noopener">Build</a> }</small>
              @if (x.state !== 'READY' || x.message) { <small [class]="x.state === 'FAILED' ? 't-no' : 't-wait'">{{ stateName(x) }}@if (x.message) { – {{ x.message }} }</small> }
              <small class="a-copies">@for (k of x.copies; track k.locationId) { <span [class]="k.state === 'OK' ? 't-yes' : 't-no'" [attr.title]="k.message || ''"><i class="bi {{ k.state === 'OK' ? 'bi-check-circle' : 'bi-exclamation-triangle' }}" aria-hidden="true"></i> {{ k.location }}</span> }
                @if (missing(x); as m) { <span class="t-wait"><i class="bi bi-hourglass-split" aria-hidden="true"></i> {{ m }}</span> }</small></span></span>
          <span class="a-stats"><span><i class="bi bi-download" aria-hidden="true"></i> {{ x.downloads }}<span class="visually-hidden"> Downloads</span></span></span>
          @if (byVersion()) {} @else if (x.releaseStatus === 'PUBLISHED' && !x.trashedAt) {
            <select [attr.aria-label]="t.l('Channel', 'Kanal') + ': ' + x.filename" (change)="ask(x, $any($event.target))">@for (ch of channels; track ch) { <option [value]="ch" [selected]="ch === x.channel">{{ label(ch) }}</option> }</select>
          } @else { <span class="a-stats">{{ label(x.channel) }}</span> }
          <span class="a-row">
            @if (!x.trashedAt && x.state === 'READY') { <button type="button" class="t-icon" [attr.aria-pressed]="x.pinned" [attr.aria-label]="(x.pinned ? t.l('Unpin', 'Lösen') : t.l('Pin', 'Anheften')) + ': ' + x.filename" (click)="c.pin(x, !x.pinned)"><i class="bi {{ x.pinned ? 'bi-pin-angle-fill' : 'bi-pin-angle' }}" aria-hidden="true"></i></button> }
            @if (x.state === 'UPLOADING' || x.state === 'FAILED') {
              <button type="button" class="t-btn t-danger" (click)="twice(x, 'stop')">{{ sure() === x.id ? t.l('Really remove?', 'Wirklich entfernen?') : t.l('Remove', 'Entfernen') }}</button>
            } @else if (x.trashedAt) {
              <button type="button" class="t-btn t-second" (click)="c.restore(x)"><i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i> {{ t.l('Restore', 'Zurückholen') }}</button>
              <button type="button" class="t-btn t-danger" (click)="twice(x, 'purge')">{{ sure() === x.id ? t.l('Really? From all storage', 'Wirklich? Aus allen Speichern') : t.l('Delete for good', 'Endgültig löschen') }}</button>
            } @else if (x.releaseStatus === 'PUBLISHED') {
              <button type="button" class="t-btn t-danger" [attr.aria-label]="t.l('Into the trash', 'In den Papierkorb') + ': ' + x.filename" (click)="c.trash(x)"><i class="bi bi-trash" aria-hidden="true"></i></button>
            }
          </span>
          @if (move(); as m) { @if (!byVersion() && m.x.id === x.id) {
            <p class="a-confirm" role="alert">{{ t.l('Move version', 'Version') }} {{ x.version }} ({{ siblings(x) }} {{ siblings(x) === 1 ? t.l('file', 'Datei') : t.l('files', 'Dateien') }}) {{ t.l('to', 'nach') }} {{ label(m.channel) }}{{ t.l('?', ' verschieben?') }}
              <button type="button" class="t-btn t-primary" (click)="promote()">{{ t.l('Yes, move', 'Ja, verschieben') }}</button><button type="button" class="t-btn t-second" (click)="cancel()">{{ t.l('Cancel', 'Abbrechen') }}</button></p>
          } }
        </li>
      </ng-template>
    </main>`,
})
export class AdminCatalog {
  readonly t = inject(TesterStore); readonly c = inject(CatalogStore); readonly r = inject(ReleaseStore);
  private readonly m = inject(ModuleStore);
  readonly channels = CHANNELS;
  // What is shown lives in the address: links from releases, devices and the search open the right view
  private readonly route = inject(ActivatedRoute); private readonly router = inject(Router);
  private readonly asked = this.route.snapshot.queryParamMap;
  readonly search = signal(this.asked.get('q') ?? ''); readonly tab = signal<Tab>((this.asked.get('channel') as Tab) || 'all'); readonly sure = signal('');
  readonly device = signal(this.asked.get('device') ?? '');
  readonly panel = signal<'none' | 'upload' | 'adopt'>(this.asked.get('upload') === '1' ? 'upload' : 'none');
  // Links into the open page change only the address (a device heading, "+ New → Upload"): the view follows.
  // The address written below is skipped: it may arrive after the next key press.
  private readonly follow = this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(q => {
    // Only this page's own update is skipped; Back and Forward bring the same mark along and are followed
    const n = this.router.currentNavigation(); if (n?.trigger === 'imperative' && n.extras.state?.['own']) return;
    this.search.set(q.get('q') ?? '');
    this.device.set(q.get('device') ?? ''); this.tab.set((q.get('channel') as Tab) || 'all');
    // "+ New → Upload" is a command: done once, then gone from the address so it can be given again
    if (q.get('upload') === '1') {
      this.panel.set('upload');
      void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, state: { own: true }, queryParams: { upload: null }, queryParamsHandling: 'merge' });
    }
  });
  private readonly keep = effect(() => {
    const q = this.search().trim(), device = this.device(), tab = this.tab();
    untracked(() => void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, state: { own: true }, queryParams: { q: q || null, device: device || null, channel: tab === 'all' ? null : tab, upload: null } }));
  });
  /** The device name testers use for problems, e.g. X20 for x20 */
  /** The testers' name of a device, for its problems; none without the tester module */
  deviceProblems(slug: string): string { if (!this.m.tester()) return ''; const d = this.c.deviceBySlug().get(slug); return DEVICES.find(n => d && (n.toLowerCase() === d.name.toLowerCase() || d.name.toLowerCase().startsWith(n.toLowerCase()))) ?? ''; }
  readonly meta = signal<FileInput>(blank());
  readonly today = new Date().toISOString().slice(0, 10);
  readonly file = signal<File | null>(null);
  readonly source = signal(''); readonly prefix = signal(''); readonly objects = signal<SourceObject[]>([]); readonly chosen = signal('');
  readonly move = signal<{ x: Entry; channel: Channel; select: HTMLSelectElement } | null>(null);
  readonly fmt = size;
  constructor() { void this.c.load(); void this.r.loadApps(); }

  label(c: Channel): string { return { NIGHTLY: 'Nightly', TESTING: this.t.l('Testing', 'Test'), RELEASE: 'Release' }[c]; }
  roleName(r: Storage['role']): string { return { PRIMARY: this.t.l('primary', 'Haupt'), MIRROR: this.t.l('mirror', 'Spiegel'), SOURCE: this.t.l('source', 'Quelle') }[r]; }
  stateName(x: Entry): string {
    return { UPLOADING: this.t.l('Upload not finished', 'Hochladen nicht fertig'), CHECKING: this.t.l('Being checked', 'Wird geprüft'),
      FAILED: this.t.l('Failed', 'Fehlgeschlagen'), READY: x.releaseStatus === 'DRAFT' ? this.t.l('Not published', 'Nicht veröffentlicht') : '' }[x.state];
  }
  /** Mirrors that do not have it yet */
  missing(x: Entry): string {
    if (x.trashedAt || x.state !== 'READY') return '';
    const have = new Set(x.copies.map(k => k.locationId));
    return this.c.storage().filter(s => s.enabled && s.role !== 'SOURCE' && !have.has(s.id)).map(s => s.name).join(', ');
  }
  /** Asks once, does it on the second click */
  twice(x: Entry, what: 'stop' | 'purge'): void {
    if (this.sure() !== x.id) { this.sure.set(x.id); return; }
    this.sure.set(''); void (what === 'stop' ? this.c.stop(x) : this.c.purge(x));
  }
  siblings(x: Entry): number { return this.c.entries().filter(y => y.releaseId === x.releaseId).length; }

  private matches(x: Entry, tab: Tab): boolean { return tab === 'trash' ? !!x.trashedAt : !x.trashedAt && (tab === 'all' || x.channel === tab); }
  readonly tabs = computed(() => (['all', ...CHANNELS, 'trash'] as Tab[]).map(id => ({
    id, name: id === 'all' ? this.t.l('All', 'Alle') : id === 'trash' ? this.t.l('Trash', 'Papierkorb') : this.label(id), count: this.c.entries().filter(x => this.matches(x, id)).length,
  })).filter(x => x.id !== 'trash' || x.count));
  readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase(), tab = this.tabs().some(x => x.id === this.tab()) ? this.tab() : 'all';
    return this.c.entries().filter(x => this.matches(x, tab) && (!this.device() || x.device === this.device()) && `${x.name} ${x.version} ${x.filename} ${x.device ?? ''} ${x.category}`.toLowerCase().includes(q));
  });
  readonly groups = computed(() => {
    const devices = this.c.deviceBySlug(), groups = new Map<string, { key: string; name: string; order: number; entries: Entry[]; device?: string }>();
    for (const x of this.shown()) {
      const d = x.device ? devices.get(x.device) : undefined;
      const app = d ? undefined : this.r.platform(x.device);
      const key = d ? d.slug : app ? app.slug : 'cat:' + x.category;
      const name = d ? `${d.manufacturerName} – ${d.name}` : app ? `${x.category} – ${app.label}` : `${x.category} (${this.t.l('no device', 'ohne Gerät')})`;
      // Apps after the boards
      const g = groups.get(key) ?? { key, name, order: d?.position ?? (app ? 5e5 + app.position : 1e6), entries: [], device: d?.slug };
      g.entries.push(x); groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  });
  /** Versions with their files, per product, newest first; of the nightlies only the newest is in front */
  readonly by = signal<'version' | 'device'>('version');
  /** A single device is a list of its files */
  readonly byVersion = computed(() => this.by() === 'version' && !this.device());
  private readonly opened = signal<ReadonlySet<string>>(new Set()); private readonly closed = signal<ReadonlySet<string>>(new Set());
  /** A search and the trash are about files: shown at once, unless closed by hand */
  private readonly allOpen = computed(() => !!this.search().trim() || this.tab() === 'trash');
  isOpen(id: string): boolean { return this.allOpen() ? !this.closed().has(id) : this.opened().has(id); }
  toggle(id: string): void { (this.allOpen() ? this.closed : this.opened).update(o => { const n = new Set(o); if (!n.delete(id)) n.add(id); return n; }); }
  readonly products = computed(() => {
    const devices = this.c.deviceBySlug(), byRelease = new Map<string, Entry[]>();
    for (const x of this.shown()) byRelease.set(x.releaseId, [...byRelease.get(x.releaseId) ?? [], x]);
    const versions = [...byRelease].map(([id, files]) => ({
      id, files, first: files[0], version: files[0].version, size: files.reduce((n, x) => n + x.size, 0), downloads: files.reduce((n, x) => n + x.downloads, 0),
      at: files.map(x => x.publishedAt || x.createdAt || '').sort().at(-1) ?? '', odd: files.filter(x => !x.trashedAt && (x.state !== 'READY' || x.copies.some(k => k.state !== 'OK'))).length,
      product: files[0].product ?? this.r.apps().find(a => a.platforms.some(p => p.slug === files[0].device))?.slug ?? IMAGES,
      devices: [...new Set(files.map(x => devices.get(x.device ?? '')?.name ?? this.r.platform(x.device)?.label ?? ''))].filter(Boolean).join(', '),
    })).sort((a, b) => b.at.localeCompare(a.at));
    // Also when the apps could not be read: then under the short name
    const known = this.r.products(), unknown = [...new Set(versions.map(v => v.product))].filter(x => !known.some(p => p.slug === x)).map(x => this.r.product(x));
    return [...known, ...unknown].map(p => {
      const mine = versions.filter(v => v.product === p.slug), nightlies = this.allOpen() ? [] : mine.filter(v => v.first.channel === 'NIGHTLY').slice(1);
      return { slug: p.slug, name: p.name, shown: mine.filter(v => !nightlies.includes(v)), older: nightlies };
    }).filter(p => p.shown.length);
  });
  readonly sources = computed(() => [...this.c.storage()].sort((a, b) => (a.role === 'SOURCE' ? 0 : 1) - (b.role === 'SOURCE' ? 0 : 1)));
  readonly ready = computed(() => !!this.meta().version && !!this.meta().device && (this.panel() === 'upload' ? !!this.file() : !!this.chosen()));

  open(p: 'none' | 'upload' | 'adopt'): void {
    this.panel.set(this.panel() === p ? 'none' : p); this.meta.set(blank()); this.file.set(null); this.chosen.set(''); this.objects.set([]);
    if (p === 'adopt' && !this.source()) this.source.set(this.sources()[0]?.id ?? '');
  }
  patch(p: Partial<FileInput>): void { this.meta.update(m => ({ ...m, ...p })); }
  pick(files: FileList | null): void { this.file.set(files?.[0] ?? null); }
  async browse(): Promise<void> { this.chosen.set(''); this.objects.set(await this.c.objects(this.source() || this.sources()[0]?.id, this.prefix().trim())); }
  choose(o: SourceObject): void { this.chosen.set(o.key); }
  async submit(event: Event): Promise<void> {
    event.preventDefault(); if (!this.ready()) return;
    const meta = this.meta(), file = this.file(), key = this.chosen();
    if (this.panel() === 'upload' && file) { this.panel.set('none'); await this.c.upload(file, meta); }
    else if (key && await this.c.adopt(this.source(), key, meta)) { this.objects.update(os => os.map(o => o.key === key ? { ...o, taken: true } : o)); this.chosen.set(''); this.meta.set(blank()); }
  }

  /** Asked first: moving to Release puts it in front of everyone. */
  ask(x: Entry, select: HTMLSelectElement): void {
    const m = this.move(); if (m && m.x.id !== x.id) m.select.value = m.x.channel;
    this.move.set(select.value === x.channel ? null : { x, channel: select.value as Channel, select });
  }
  cancel(): void { const m = this.move(); if (m) m.select.value = m.x.channel; this.move.set(null); }
  async promote(): Promise<void> { const m = this.move(); if (!m) return; this.move.set(null); if (!await this.c.move(m.x, m.channel)) m.select.value = m.x.channel; }
}
