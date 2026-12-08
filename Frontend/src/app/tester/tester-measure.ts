import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterStore } from './tester-store';
import { BENCHMARKS, CARDS, MCS, Setup, VERSIONS, isWorse, median } from './tester-data';

@Component({
  selector: 'app-tester-measure',
  imports: [RouterLink],
  template: `
    <a class="t-back" [routerLink]="bench() && !done() ? '/test/measure' : '/test'"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</a>
    <main>
      <p class="t-quiet">{{ store.s().device }} · {{ store.t(store.version().label) }}</p>
      @if (bench(); as b) {
        @if (done()) {
          <h1>{{ store.l('Thanks!', 'Danke!') }} {{ store.t(b.label) }}: {{ fmt(value()!) }} {{ b.unit }}</h1>
          <p class="t-quiet">{{ setupText() }}</p>
          @if (rows().length > 1) {
            <table class="t-result">
              <caption>{{ store.l('Middle value of all measurements', 'Mittlerer Wert aller Messungen') }} ({{ b.lowerIsBetter ? store.l('lower is better', 'weniger ist besser') : store.l('higher is better', 'mehr ist besser') }})</caption>
              @for (r of rows(); track r.id) {
                <tr [class.now]="r.id === store.s().version">
                  <th scope="row">{{ r.label }}<small>{{ r.count }} {{ r.count === 1 ? store.l('measurement', 'Messung') : store.l('measurements', 'Messungen') }}</small></th>
                  <td><span class="t-bar" [style.width.%]="r.width" aria-hidden="true"></span><strong>{{ fmt(r.value) }} {{ b.unit }}</strong></td>
                </tr>
              }
            </table>
            <p class="t-quiet">{{ store.l('Example values', 'Beispielwerte') }}</p>
          } @else {
            <p>{{ store.l('Nobody else has measured with this setup yet.', 'Mit diesem Aufbau hat noch niemand sonst gemessen.') }}</p>
          }
          @if (worse()) {
            <div class="t-warn"><p><strong>{{ store.l('Worse than the stable version', 'Schlechter als die stabile Version') }}</strong></p>
              <a class="t-btn t-outline" routerLink="/test/problem" [queryParams]="{ area: b.id === 'latency' ? 'picture' : 'radio', new: 1, text: problemText() }">{{ store.l('Report as a problem', 'Als Problem melden') }}</a></div>
          }
          <a class="t-btn t-primary" routerLink="/test">{{ store.l('Done', 'Fertig') }}</a>
        } @else {
          <h1>{{ store.t(b.label) }}</h1>
          <p class="t-how">{{ store.t(b.how) }}</p>
          <form (submit)="save($event)">
            <label for="t-value">{{ store.l('Your value', 'Dein Wert') }}</label>
            <div class="t-value"><input id="t-value" inputmode="decimal" autocomplete="off" [value]="raw()" (input)="raw.set($any($event.target).value)" [attr.aria-invalid]="invalid()" aria-describedby="t-err" /><span>{{ b.unit }}</span></div>
            <p id="t-err" class="t-error" aria-live="polite">@if (invalid()) { {{ store.l('Please enter a number from 0 to', 'Bitte eine Zahl von 0 bis') }} {{ b.max }} }</p>
            <details class="t-setup">
              <summary>{{ store.l('Your setup', 'Dein Aufbau') }}<small>{{ setupText() }}</small></summary>
              @for (f of fields(); track f.key) {
                <label>{{ f.label }}
                  <select (change)="setup(f.key, $any($event.target).value)">
                    @for (o of f.options; track o) { <option [value]="o" [selected]="o === store.s().setup[f.key]">{{ o === '?' ? store.l('Not sure', 'Weiß nicht') : o + f.suffix }}</option> }
                  </select></label>
              }
            </details>
            <button class="t-btn t-primary" type="submit" [disabled]="value() === null">{{ store.l('Save', 'Speichern') }}</button>
          </form>
        }
      } @else {
        <h1>{{ store.l('What did you measure?', 'Was hast du gemessen?') }}</h1>
        <div class="t-list">
          @for (b of benchmarks; track b.id) {
            <a class="t-row" routerLink="/test/measure" [queryParams]="{ type: b.id }"><span><i class="bi {{ b.icon }}" aria-hidden="true"></i> {{ store.t(b.label) }}<small>{{ store.t(b.hint) }}</small></span><i class="bi bi-chevron-right" aria-hidden="true"></i></a>
          }
        </div>
      }
    </main>`,
})
export class TesterMeasure {
  readonly store = inject(TesterStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly benchmarks = BENCHMARKS;
  readonly raw = signal('');
  readonly bench = computed(() => BENCHMARKS.find(b => b.id === this.params().get('type')));
  readonly done = computed(() => this.params().has('saved') && this.value() !== null);
  readonly value = computed(() => {
    const raw = this.raw().trim().replace(',', '.');
    const n = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
    return n <= (this.bench()?.max ?? 0) ? n : null;
  });
  readonly invalid = computed(() => this.raw().trim() !== '' && this.value() === null);
  readonly fields = computed<{ key: keyof Setup; label: string; options: string[]; suffix: string }[]>(() => [
    { key: 'air', label: this.store.l('WiFi card in the aircraft', 'WLAN-Karte im Flugzeug'), options: [...CARDS, '?'], suffix: '' },
    { key: 'ground', label: this.store.l('WiFi card on the ground', 'WLAN-Karte am Boden'), options: [...CARDS, '?'], suffix: '' },
    { key: 'width', label: this.store.l('Channel width', 'Kanalbreite'), options: ['10', '20', '40', '?'], suffix: ' MHz' },
    { key: 'mcs', label: 'MCS', options: [...MCS, '?'], suffix: '' },
  ]);
  readonly setupText = computed(() => {
    const s = this.store.s().setup;
    const q = (v: string, text: string) => v === '?' ? '?' : text;
    return `${q(s.air, s.air)} → ${q(s.ground, s.ground)} · ${q(s.width, s.width + ' MHz')} · MCS ${s.mcs}`;
  });
  private readonly known = computed(() => !Object.values(this.store.s().setup).includes('?'));
  readonly rows = computed(() => {
    const b = this.bench();
    if (!b || !this.known()) return [];
    const rows = [...VERSIONS].reverse().map(v => ({ id: v.id, label: this.store.t(v.label), values: this.store.values(b.id, b.samples, v.id) }))
      .filter(r => r.values.length).map(r => ({ id: r.id, label: r.label, count: r.values.length, value: Math.round(median(r.values) * 10) / 10 }));
    const top = Math.max(...rows.map(r => r.value), 1);
    return rows.map(r => ({ ...r, width: Math.max(2, r.value / top * 60) }));
  });
  readonly worse = computed(() => {
    const b = this.bench();
    return !!b && this.known() && this.store.s().version !== '2.6.4' &&
      isWorse(this.store.values(b.id, b.samples, this.store.s().version), this.store.values(b.id, b.samples, '2.6.4'), b.lowerIsBetter);
  });
  readonly problemText = computed(() => `${this.store.t(this.bench()!.label)}: ${this.fmt(this.value()!)} ${this.bench()!.unit} (${this.setupText()})`);

  fmt(n: number): string { return n.toLocaleString(this.store.s().lang); }
  setup(key: keyof Setup, value: string): void { this.store.set({ setup: { ...this.store.s().setup, [key]: value } }); }
  save(event: Event): void {
    event.preventDefault();
    const b = this.bench(), value = this.value();
    if (!b || value === null) return;
    this.store.measure(b.id, value);
    this.router.navigate(['/test/measure'], { queryParams: { type: b.id, saved: 1 }, replaceUrl: true });
    window.scrollTo({ top: 0 });
  }
}
