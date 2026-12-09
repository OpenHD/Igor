import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterDetails } from './tester-details';
import { LIVE } from './tester-live';
import { TesterStore } from './tester-store';
import { AREAS, Area, Draft, HARMS, Harm } from './tester-data';

/** Report a problem, or change an own report. One sentence is enough; everything else can be added in any order. */
@Component({
  selector: 'app-tester-problem',
  imports: [RouterLink, TesterDetails],
  template: `
    @if (done()) {
      <main class="t-done" aria-live="polite">
        <i class="bi bi-check-circle" aria-hidden="true"></i>
        <h2>{{ store.l('Thanks, got it!', 'Danke, ist notiert!') }}</h2>
        <p>{{ store.l('We will ask you again once it should be fixed.', 'Wir fragen dich wieder, sobald es behoben sein sollte.') }}</p>
        <div class="t-donebuttons"><a class="t-btn t-primary" routerLink="/test/problems" [queryParams]="{ view: 'mine' }" replaceUrl>{{ store.l('My reports', 'Meine Meldungen') }}</a>
          <button type="button" class="t-btn t-second" (click)="again()">{{ store.l('Report another', 'Noch eins melden') }}</button></div>
      </main>
    } @else if (missing) {
      <main><p>{{ store.l('This report no longer exists.', 'Diese Meldung gibt es nicht mehr.') }}</p></main>
    } @else {
      <main class="t-write">
        <form class="t-sheet" (submit)="send($event)">
          <label class="t-lead" for="t-what">{{ store.l('What happens?', 'Was passiert?') }}</label>
          <textarea id="t-what" rows="3" [value]="d().text" (input)="patch({ text: $any($event.target).value })" [placeholder]="store.l('One sentence is enough', 'Ein Satz reicht')"></textarea>

          @if (similar().length) {
            <section class="t-similar" aria-live="polite">
              <b>{{ store.l('Is it one of these?', 'Ist es eines davon?') }}</b>
              @for (p of similar(); track p.id) {
                <a [routerLink]="['/test/problems', p.id]"><span>{{ store.t(p.text) }}<small>{{ store.replies(p.id) }}</small></span><i class="bi bi-chevron-right" aria-hidden="true"></i></a>
              }
            </section>
          }

          <p class="t-divider"><span>{{ store.l('Optional', 'Freiwillig') }}</span></p>
          <fieldset><legend>{{ store.l('What is it about?', 'Worum geht es?') }}</legend>
            <div class="t-chips">@for (a of areas; track a.id) { <button type="button" class="t-pick" [attr.aria-pressed]="d().areas.includes(a.id)" (click)="area(a.id)"><i class="bi {{ a.icon }}" aria-hidden="true"></i> {{ store.t(a.label) }}</button> }</div></fieldset>
          <fieldset><legend>{{ store.l('How bad is it?', 'Wie schlimm ist es?') }}</legend>
            <div class="t-chips">@for (h of harms; track h.id) { <button type="button" class="t-pick" [class.danger]="h.id === 'flight'" [attr.aria-pressed]="d().harm === h.id" (click)="harm(h.id)"><i class="bi {{ h.icon }}" aria-hidden="true"></i> {{ store.t(h.label) }}</button> }</div></fieldset>
          @if (!id && store.s().setups.length > 1) {
            <fieldset><legend>{{ store.l('With which setups?', 'Mit welchen Aufbauten?') }}</legend>
              <div class="t-chips">@for (x of store.s().setups; track x.id) { <button type="button" class="t-pick" [attr.aria-pressed]="d().setups.includes(x.id)" (click)="setup(x.id)">{{ store.setupName(x) }}</button> }</div></fieldset>
          }
          @if (!live) { <fieldset><legend>{{ store.l('Photos, videos, logs', 'Fotos, Videos, Logs') }}</legend>
            <div class="t-chips">
              @for (f of d().files; track $index) { <span class="t-filechip"><i class="bi bi-paperclip" aria-hidden="true"></i> {{ f }} <button type="button" class="t-icon" [attr.aria-label]="store.l('Remove', 'Entfernen') + ': ' + f" (click)="dropFile($index)"><i class="bi bi-x-lg" aria-hidden="true"></i></button></span> }
              <label class="t-add t-file"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ store.l('Add files', 'Dateien anhängen') }}<input type="file" multiple (change)="addFiles($event)" /></label>
            </div></fieldset> }
          <fieldset><legend>{{ store.l('Say more', 'Mehr dazu') }}</legend>
            <app-tester-details [details]="d().details" (detailsChange)="patch({ details: $event })" /></fieldset>

          <footer class="t-sendbar">
            <small>{{ store.l('Sent along:', 'Wird mitgeschickt:') }} {{ along() }}</small>
            @if (id) {
              <button type="button" class="t-btn t-danger" (click)="sure() ? withdraw() : sure.set(true)">{{ sure() ? store.l('Really withdraw?', 'Wirklich zurückziehen?') : store.l('Withdraw', 'Zurückziehen') }}</button>
            } @else if (started()) { <button type="button" class="t-btn t-second" (click)="discard()">{{ store.l('Discard', 'Verwerfen') }}</button> }
            <button class="t-btn t-primary" type="submit" [disabled]="!ready()">{{ id ? store.l('Save', 'Speichern') : store.l('Send', 'Absenden') }}</button>
          </footer>
        </form>
      </main>
    }`,
})
export class TesterProblem {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly areas = AREAS; readonly harms = HARMS; /** Files cannot be sent yet. */ readonly live = LIVE;
  /** Set when an own report is changed. */
  readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  private readonly report = this.store.s().reports.find(r => r.id === this.id);
  readonly missing = !!this.id && !this.report;
  readonly done = signal(false); readonly sure = signal(false);
  readonly d = signal<Draft>(this.start());
  readonly ready = computed(() => !!this.d().text.trim() || !!this.d().files.length);
  readonly started = computed(() => this.ready() || !!this.d().details.length || !!this.d().areas.length || !!this.d().harm);
  /** Known problems with the same words first, then those of the same topic. */
  readonly similar = computed(() => {
    if (this.id) return [];
    const words = [...new Set(this.d().text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [])];
    return this.store.problems().filter(p => !this.store.isDone(p))
      .map(p => ({ p, n: 2 * words.filter(w => `${p.text.en} ${p.text.de}`.toLowerCase().includes(w)).length + (this.store.areas(p).some(a => this.d().areas.includes(a)) ? 1 : 0) }))
      .filter(x => x.n).sort((a, b) => b.n - a.n).slice(0, 3).map(x => x.p);
  });
  readonly along = computed(() => {
    if (this.report) return [this.report.used, ...(this.report.also ?? [])].map(u => this.store.usedText(u)).join(' + ');
    const chosen = this.store.s().setups.filter(x => this.d().setups.includes(x.id));
    return chosen.length > 1 ? chosen.map(x => this.store.setupName(x)).join(' + ') : this.store.usedText(this.store.parts(chosen[0] ?? this.store.setup()));
  });

  private empty(): Draft { return { text: '', areas: [], harm: '', details: [], files: [], setups: [this.store.setup().id] }; }
  private start(): Draft {
    const r = this.report;
    if (r) return { text: r.text, areas: r.areas ?? [r.area], harm: r.harm ?? (r.flight ? 'flight' : ''), details: r.details ?? [], files: r.files ?? (r.file ? [r.file] : []), setups: [] };
    const q = this.route.snapshot.queryParamMap, kept = this.store.s().draft, d = kept ?? this.empty();
    const setups = d.setups.filter(x => this.store.s().setups.some(y => y.id === x));
    const area = AREAS.find(a => a.id === q.get('area'))?.id, text = q.get('text') ?? '';
    return { ...d, setups: setups.length ? setups : [this.store.setup().id], areas: area && !d.areas.includes(area) ? [...d.areas, area] : d.areas,
      text: d.text.includes(text) ? d.text : [d.text, text].filter(Boolean).join('\n') };
  }
  /** A new report is kept while it is written, so looking at another page loses nothing. */
  patch(p: Partial<Draft>): void {
    this.d.update(d => ({ ...d, ...p })); this.sure.set(false);
    if (!this.id) this.store.set({ draft: this.started() ? this.d() : null });
  }
  area(a: Area): void { const all = this.d().areas; this.patch({ areas: all.includes(a) ? all.filter(x => x !== a) : [...all, a] }); }
  harm(h: Harm): void { this.patch({ harm: this.d().harm === h ? '' : h }); }
  // At least one setup stays chosen.
  setup(id: string): void { const all = this.d().setups, rest = all.filter(x => x !== id); this.patch({ setups: !all.includes(id) ? [...all, id] : rest.length ? rest : all }); }
  addFiles(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.patch({ files: [...this.d().files, ...[...(input.files ?? [])].map(f => f.name)] });
    input.value = '';
  }
  dropFile(i: number): void { this.patch({ files: this.d().files.filter((_, n) => n !== i) }); }
  discard(): void { this.store.set({ draft: null }); this.d.set(this.empty()); }
  again(): void { this.discard(); this.done.set(false); }
  withdraw(): void { this.store.withdraw(this.id); this.router.navigate(['/test/problems'], { queryParams: { view: 'mine' } }); }
  send(event: Event): void {
    event.preventDefault();
    if (!this.ready()) return;
    this.store.saveReport(this.d(), this.id);
    if (this.id) { this.router.navigate(['/test/problems', this.id]); return; }
    this.done.set(true); window.scrollTo({ top: 0 });
  }
}
