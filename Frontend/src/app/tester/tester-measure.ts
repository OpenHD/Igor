import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterSpecs } from './tester-specs';
import { LIVE } from './tester-live';
import { TesterStore } from './tester-store';
import { BENCHMARKS, MCS, Radio, UNKNOWN, VERSIONS, WIDTHS, isWorse, median, stableVersion } from './tester-data';

@Component({
  selector: 'app-tester-measure',
  imports: [RouterLink, TesterSpecs],
  template: `
    <main class="t-flow" [class.start]="!bench()">
      <div class="t-pickcol" [class.t-wide-only]="!!bench()">
        <a class="t-ctx" routerLink="/test/setups" [queryParams]="{ back: '/test/measure' }">{{ store.setupName(store.setup()) }} <b>{{ store.l('Switch', 'Wechseln') }}</b></a>
        <h2>{{ store.l('What did you measure?', 'Was hast du gemessen?') }}</h2>
        <div class="t-tiles t-tiles3">
          @for (b of benchmarks; track b.id) {
            <a class="t-tile" [class.on]="bench()?.id === b.id" routerLink="/test/measure" [queryParams]="{ type: b.id }" (click)="raw.set('')"><i class="bi {{ b.icon }}" aria-hidden="true"></i><span>{{ store.t(b.label) }}<small>{{ store.t(b.hint) }}</small></span>@if (store.last(b.id) !== undefined) { <b>{{ fmt(store.last(b.id)!) }} {{ b.unit }}</b> }</a>
          }
        </div>
      </div>
      @if (bench(); as b) {
        <div class="t-detail t-card">
        <a class="t-back" routerLink="/test/measure"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</a>
        @if (done()) {
          <h2>{{ store.l('Thanks!', 'Danke!') }} {{ store.t(b.label) }}: {{ fmt(value()!) }} {{ b.unit }}</h2>
          <p class="t-quiet">{{ setupText() }}</p>
          @if (rows().length > 1) {
            <table class="t-result">
              <caption>{{ store.l('Middle value of all measurements', 'Mittlerer Wert aller Messungen') }} ({{ b.lowerIsBetter ? store.l('lower is better', 'weniger ist besser') : store.l('higher is better', 'mehr ist besser') }})</caption>
              @for (r of rows(); track r.id) {
                <tr [class.now]="r.id === version()">
                  <th scope="row">{{ r.label }}<small>{{ r.count }} {{ r.count === 1 ? store.l('measurement', 'Messung') : store.l('measurements', 'Messungen') }}</small></th>
                  <td><span class="t-bar" [style.width.%]="r.width" aria-hidden="true"></span><strong>{{ fmt(r.value) }} {{ b.unit }}</strong></td>
                </tr>
              }
            </table>
            @if (!live) { <p class="t-quiet">{{ store.l('Example values', 'Beispielwerte') }}</p> }
          } @else {
            <p>{{ why() }}</p>
          }
          @if (worse()) {
            <div class="t-warn"><p><strong>{{ store.l('Worse than the stable version', 'Schlechter als die stabile Version') }}</strong></p>
              <a class="t-btn t-outline" routerLink="/test/problems/new" [queryParams]="{ area: b.id === 'latency' ? 'picture' : 'radio', new: 1, text: problemText() }">{{ store.l('Report as a problem', 'Als Problem melden') }}</a></div>
          }
          <a class="t-btn t-primary" routerLink="/test">{{ store.l('Done', 'Fertig') }}</a>
        } @else {
          <h2>{{ store.t(b.label) }}</h2>
          <p class="t-how">{{ store.t(b.how) }}</p>
          <form (submit)="save($event)">
            <label for="t-value">{{ store.l('Your value', 'Dein Wert') }}</label>
            <div class="t-value"><input id="t-value" inputmode="decimal" autocomplete="off" [value]="raw()" (input)="raw.set($any($event.target).value)" [attr.aria-invalid]="invalid()" aria-describedby="t-err" /><span>{{ b.unit }}</span></div>
            <p id="t-err" class="t-error" aria-live="polite">@if (invalid()) { {{ store.l('Please enter a number from 0 to', 'Bitte eine Zahl von 0 bis') }} {{ b.max }} }</p>
            <details class="t-setup">
              <summary>{{ store.l('Radio settings', 'Funkeinstellungen') }}<small>{{ radioText() }}</small></summary>
              @for (f of fields(); track f.key) {
                <label>{{ f.label }}
                  <select (change)="radio(f.key, $any($event.target).value)">
                    @for (o of f.options; track o) { <option [value]="o" [selected]="o === store.s().radio[f.key]">{{ o === '?' ? store.l('Not sure', 'Weiß nicht') : o + f.suffix }}</option> }
                  </select></label>
              }
            </details>
            @if (missing()) {
              <a class="t-textlink" [routerLink]="['/test/setups', store.setup().id]">{{ store.l('Complete your setup to compare results', 'Aufbau ergänzen, um Werte zu vergleichen') }}</a>
            }
            <button class="t-btn t-primary" type="submit" [disabled]="value() === null">{{ store.l('Save', 'Speichern') }}</button>
          </form>
        }
        </div>
      }
      <aside class="t-aside t-card"><app-tester-specs [u]="store.used()!" [title]="store.setupName(store.setup())" back="/test/measure" /></aside>
    </main>`,
})
export class TesterMeasure {
  readonly store = inject(TesterStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly benchmarks = BENCHMARKS; readonly live = LIVE;
  readonly raw = signal('');
  readonly bench = computed(() => BENCHMARKS.find(b => b.id === this.params().get('type')));
  readonly done = computed(() => this.params().has('saved') && this.value() !== null);
  readonly value = computed(() => {
    const raw = this.raw().trim().replace(',', '.');
    const n = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
    return n <= (this.bench()?.max ?? 0) ? n : null;
  });
  readonly invalid = computed(() => this.raw().trim() !== '' && this.value() === null);
  readonly fields = computed<{ key: keyof Radio; label: string; options: string[]; suffix: string }[]>(() => [
    { key: 'width', label: this.store.l('Channel width', 'Kanalbreite'), options: WIDTHS, suffix: ' MHz' },
    { key: 'mcs', label: 'MCS', options: MCS, suffix: '' },
  ]);
  readonly radioText = computed(() => {
    const r = this.store.s().radio;
    return `${r.width === '?' ? '?' : r.width + ' MHz'} · MCS ${r.mcs}`;
  });
  readonly setupText = computed(() => {
    const u = this.store.used()!;
    return `${this.store.station(u.air)} · ${this.store.word(u.air.camera)} → ${this.store.station(u.ground)} · ${this.radioText()}`;
  });
  readonly missing = computed(() => {
    const u = this.store.used()!;
    return [...u.air.modules, ...u.ground.modules, u.air.version, u.ground.version, ...(this.bench()?.needsCamera ? [u.air.camera] : [])].includes(UNKNOWN);
  });
  /** The version both sides run, or '' if they differ. */
  readonly version = computed(() => { const u = this.store.used()!; return u.air.version === u.ground.version ? u.air.version : ''; });
  private readonly known = computed(() => !this.missing() && !!this.version() && !Object.values(this.store.s().radio).includes('?'));
  readonly why = computed(() =>
    this.missing() ? this.store.l('Saved. To compare it, complete your setup.', 'Gespeichert. Für einen Vergleich fehlen noch Angaben in deinem Aufbau.')
    : !this.version() ? this.store.l('Saved. Air and ground run different versions, so we do not compare it.', 'Gespeichert. Luft und Boden haben verschiedene Versionen, deshalb vergleichen wir nicht.')
    : !this.known() ? this.store.l('Saved. Some radio settings are unknown, so we do not compare it.', 'Gespeichert. Einige Funkeinstellungen sind unbekannt, deshalb vergleichen wir nicht.')
    : this.store.l('Nobody else has measured with this setup yet.', 'Mit diesem Aufbau hat noch niemand sonst gemessen.'));
  readonly rows = computed(() => {
    const b = this.bench();
    if (!b || !this.known()) return [];
    const rows = [...VERSIONS].reverse().map(v => ({ id: v.id, label: this.store.t(v.label), values: this.store.values(b, v.id) }))
      .filter(r => r.values.length).map(r => ({ id: r.id, label: r.label, count: r.values.length, value: Math.round(median(r.values) * 10) / 10 }));
    const top = Math.max(...rows.map(r => r.value), 1);
    return rows.map(r => ({ ...r, width: Math.max(2, r.value / top * 60) }));
  });
  readonly worse = computed(() => {
    const b = this.bench();
    return !!b && this.known() && !!stableVersion() && this.version() !== stableVersion() &&
      isWorse(this.store.values(b, this.version()), this.store.values(b, stableVersion()), b);
  });
  readonly problemText = computed(() => `${this.store.t(this.bench()!.label)}: ${this.fmt(this.value()!)} ${this.bench()!.unit} (${this.setupText()})`);

  fmt(n: number): string { return n.toLocaleString(this.store.s().lang); }
  radio(key: keyof Radio, value: string): void { this.store.set({ radio: { ...this.store.s().radio, [key]: value } }); }
  save(event: Event): void {
    event.preventDefault();
    const b = this.bench(), value = this.value();
    if (!b || value === null) return;
    this.store.measure(b.id, value);
    this.router.navigate(['/test/measure'], { queryParams: { type: b.id, saved: 1 }, replaceUrl: true });
    window.scrollTo({ top: 0 });
  }
}
