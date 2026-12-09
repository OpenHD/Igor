import { Component, ElementRef, afterRenderEffect, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Attachment } from './tester-data';
import { Level, Line, TesterFileService, parseLog, sizeText } from './tester-files';
import { TesterStore } from './tester-store';

const ICONS = { IMAGE: 'bi-image', VIDEO: 'bi-play-circle', LOG: 'bi-file-text', OTHER: 'bi-file-earmark' };
const ORDER = ['IMAGE', 'VIDEO', 'LOG', 'OTHER'];
/** At most this many lines of a log at once. */
const LINES = 1500;

/** A small picture, or a symbol. */
@Component({
  selector: 'app-tester-thumb',
  template: `@if (url()) { <img [src]="url()" alt="" /> } @else { <i class="bi {{ icon() }}" aria-hidden="true"></i> }`,
})
export class TesterThumb {
  readonly file = input.required<Attachment>();
  private readonly service = inject(TesterFileService);
  readonly url = signal('');
  readonly icon = computed(() => ICONS[this.file().type]);
  /** Not again for a new copy of the same thing. */
  private readonly same = computed(() => this.file(), { equal: (a, b) => a.id === b.id && a.type === b.type });
  constructor() {
    effect(() => {
      const f = this.same();
      untracked(() => this.url.set(''));
      if (f.type === 'IMAGE') this.service.url(f).then(u => { if (this.same() === f) this.url.set(u); }, () => undefined);
    });
  }
}

/** Attached files: pictures to look at, everything else as a row. A tap opens it on top of the page. */
@Component({
  selector: 'app-tester-gallery',
  imports: [TesterThumb],
  template: `
    @if (files().length) {
      <div class="t-gallery">
        @for (f of files(); track f.id + $index) {
          <button type="button" class="t-{{ f.type.toLowerCase() }}" [attr.aria-label]="store.l('Open', 'Öffnen') + ': ' + f.name" (click)="open($index)"><app-tester-thumb [file]="f" />@if (f.type !== 'IMAGE') { <span class="t-fname">{{ f.name }}<small>{{ size(f.size) }}</small></span> }</button>
        }
      </div>
    }
    @if (file(); as f) {
      <dialog #dialog class="t-viewer" [attr.aria-label]="f.name" (close)="index.set(-1)" (click)="outside($event, dialog)" (keydown.arrowright)="key($event, 1)" (keydown.arrowleft)="key($event, -1)">
        <div class="t-vbox">
          <header><b>{{ f.name }}</b><small>{{ size(f.size) }}@if (files().length > 1) { · {{ index() + 1 }}/{{ files().length }} }</small>
            @if (url()) { <a class="t-icon" [href]="url()" [download]="f.name" [attr.aria-label]="store.l('Download', 'Herunterladen')"><i class="bi bi-download" aria-hidden="true"></i></a> }
            <button type="button" class="t-icon" [attr.aria-label]="store.l('Close', 'Schließen')" (click)="dialog.close()"><i class="bi bi-x-lg" aria-hidden="true"></i></button></header>
          @if (f.type === 'LOG' && lines().length) {
            <div class="t-logbar">
              <div class="t-tabs" role="group" [attr.aria-label]="store.l('Lines', 'Zeilen')">@for (x of levels(); track x.id) { <button type="button" [attr.aria-pressed]="level() === x.id" (click)="level.set(x.id)">{{ x.label }} <b class="t-count">{{ x.count }}</b></button> }</div>
              <input type="search" [attr.aria-label]="store.l('Search in the log', 'Im Log suchen')" [placeholder]="store.l('Search in the log', 'Im Log suchen')" [value]="search()" (input)="search.set($any($event.target).value)" /></div>
          }
          <div class="t-vbody" #body>
            @if (failed()) { <p class="t-quiet">{{ store.l('This file is not available.', 'Diese Datei ist nicht verfügbar.') }}</p> }
            @else if (!url()) { <p class="t-quiet" role="status">{{ store.l('Loading …', 'Lädt …') }}</p> }
            @else { @switch (f.type) {
              @case ('IMAGE') { <img [src]="url()" [alt]="f.name" /> }
              @case ('VIDEO') { @if (unplayable()) { <p class="t-quiet">{{ store.l('Your browser cannot play this video. You can download it.', 'Dein Browser kann dieses Video nicht abspielen. Du kannst es herunterladen.') }}</p> } @else { <video controls playsinline [src]="url()" (error)="unplayable.set(true)"></video> } }
              @case ('LOG') {
                @if (found().length > shown().length || cut()) { <p class="t-quiet">{{ store.l('Only the last lines are shown here. Download the file to see all.', 'Hier stehen nur die letzten Zeilen. Lade die Datei herunter, um alle zu sehen.') }}</p> }
                <ol class="t-loglines">@for (x of shown(); track x.n) { <li [class]="x.level"><span>{{ x.n }}</span><code>{{ x.text }}</code></li> } @empty { <li>{{ store.l('Nothing found.', 'Nichts gefunden.') }}</li> }</ol> }
              @default { <p class="t-quiet">{{ store.l('No preview for this file.', 'Für diese Datei gibt es keine Vorschau.') }}</p> }
            } }
          </div>
          @if (files().length > 1) { <nav><button type="button" class="t-btn t-second" (click)="move(-1)"><i class="bi bi-chevron-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</button><button type="button" class="t-btn t-second" (click)="move(1)">{{ store.l('Next', 'Weiter') }} <i class="bi bi-chevron-right" aria-hidden="true"></i></button></nav> }
        </div>
      </dialog>
    }`,
})
export class TesterGallery {
  readonly store = inject(TesterStore);
  private readonly service = inject(TesterFileService);
  readonly unsorted = input.required<Attachment[]>({ alias: 'files' });
  /** What can be seen at a glance comes first. */
  readonly files = computed(() => [...this.unsorted()].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type)));
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');
  readonly index = signal(-1);
  readonly file = computed(() => this.files()[this.index()]);
  readonly url = signal(''); readonly failed = signal(false); readonly unplayable = signal(false); readonly cut = signal(false);
  readonly lines = signal<Line[]>([]); readonly level = signal<Level>(''); readonly search = signal('');
  readonly levels = computed(() => { const l = this.store.l.bind(this.store), n = (x: Level) => this.lines().filter(y => y.level === x).length;
    return [{ id: '' as Level, label: l('All', 'Alle'), count: this.lines().length }, { id: 'error' as Level, label: l('Errors', 'Fehler'), count: n('error') }, { id: 'warn' as Level, label: l('Warnings', 'Warnungen'), count: n('warn') }]; });
  readonly found = computed(() => { const q = this.search().trim().toLowerCase(); return this.lines().filter(x => (!this.level() || x.level === this.level()) && (!q || x.text.toLowerCase().includes(q))); });
  // The end of a log tells what went wrong.
  readonly shown = computed(() => this.found().slice(-LINES));
  readonly size = sizeText;
  constructor() {
    effect(() => { const d = this.dialog()?.nativeElement; if (d && !d.open) d.showModal(); });
    // A log starts at its end.
    afterRenderEffect(() => { const b = this.body()?.nativeElement; if (b && this.url() && this.lines().length) b.scrollTop = b.scrollHeight; });
    let last = '';
    effect(() => { const f = this.file(), id = f ? f.id + f.name : ''; untracked(() => { if (id !== last) { last = id; if (f) this.load(f); } }); });
  }
  open(i: number): void { this.index.set(i); }
  // Not in the template: a listener that returns false also stops links from working.
  outside(e: Event, d: HTMLDialogElement): void { if (e.target === d) d.close(); }
  move(by: number): void { const n = this.files().length; if (n > 1) this.index.update(i => (i + by + n) % n); }
  /** Not while typing or in a video. */
  key(e: Event, by: number): void { if (!/^(INPUT|VIDEO)$/.test((e.target as HTMLElement).tagName)) this.move(by); }
  private async load(f: Attachment): Promise<void> {
    this.url.set(''); this.failed.set(false); this.unplayable.set(false); this.cut.set(false); this.lines.set([]); this.level.set(''); this.search.set('');
    try {
      const url = await this.service.url(f), log = f.type === 'LOG' ? await this.service.text(f) : null;
      if (this.file()?.id !== f.id) return;
      if (log) { this.lines.set(parseLog(log.text)); this.cut.set(log.cut); }
      this.url.set(url);
    } catch { if (this.file()?.id === f.id) this.failed.set(true); }
  }
}
