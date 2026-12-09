import { Component, computed, inject, signal } from '@angular/core';
import { BENCHMARKS, EXAMPLE_CAMERA, EXAMPLE_HARDWARE, EXAMPLE_RADIO, VERSIONS, hardwareKey, isWorse, median, stableVersion } from '../tester-data';
import { LIVE } from '../tester-live';
import { TesterStore } from '../tester-store';

/** Every measurement as a dot, per version. Only the same hardware and radio settings are compared. */
@Component({
  selector: 'app-team-values',
  template: `
    <main>
      <header class="t-head">
        <div class="t-tabs" role="group" [attr.aria-label]="store.l('Measurement', 'Messung')">@for (b of benchmarks; track b.id) { <button type="button" [attr.aria-pressed]="bench().id === b.id" (click)="bench.set(b); group.set('')">{{ store.t(b.label) }}</button> }</div></header>
      @if (!groups().length) { <p class="t-quiet">{{ store.l('Nobody has measured yet.', 'Noch hat niemand gemessen.') }}</p> }
      <label class="t-groupsel" [hidden]="!groups().length">{{ store.l('Same hardware', 'Gleiche Hardware') }}<select (change)="group.set($any($event.target).value)">@for (g of groups(); track g) { <option [value]="g" [selected]="g === current()">{{ g }}</option> }</select></label>
      <section class="t-card" [hidden]="!groups().length">
        <p class="t-quiet">{{ bench().lowerIsBetter ? store.l('Lower is better', 'Weniger ist besser') : store.l('Higher is better', 'Mehr ist besser') }} · {{ store.l('line = middle value', 'Strich = mittlerer Wert') }}</p>
        <table class="t-strip"><thead class="visually-hidden"><tr><th>Version</th><th>{{ store.l('Values', 'Werte') }}</th><th>{{ store.l('Middle value', 'Mittlerer Wert') }}</th></tr></thead>
          <tbody>@for (r of rows(); track r.id) {
            <tr><th scope="row">{{ r.label }}<small>{{ r.values.length }} {{ r.values.length === 1 ? store.l('measurement', 'Messung') : store.l('measurements', 'Messungen') }}</small></th>
              <td><div class="t-track">@for (v of r.values; track $index) { <i tabindex="0" [style.left.%]="v / top() * 100" [attr.data-tip]="fmt(v)" [attr.aria-label]="fmt(v)" role="img"></i> }<b [style.left.%]="r.median / top() * 100" aria-hidden="true"></b></div></td>
              <td><strong>{{ fmt(r.median) }}</strong>@if (r.worse) { <small class="t-no"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> {{ store.l('Worse than stable', 'Schlechter als stabil') }}</small> }</td></tr>
          }</tbody>
          <tfoot aria-hidden="true"><tr><td></td><td><div class="t-axis"><span>0</span><span>{{ fmt(top()) }}</span></div></td><td></td></tr></tfoot></table>
      </section>
      @if (!live) { <p class="t-quiet">{{ store.l('Example values', 'Beispielwerte') }}</p> }
    </main>`,
})
export class TeamValues {
  readonly store = inject(TesterStore);
  readonly benchmarks = BENCHMARKS; readonly live = LIVE;
  readonly bench = signal(BENCHMARKS[0]);
  readonly group = signal('');
  private readonly all = computed(() => {
    const b = this.bench(), name = (h: string, width: string, mcs: string, cam: string) => `${h.replace('>', ' → ')} · ${width} MHz · MCS ${mcs}${b.needsCamera ? ' · ' + cam : ''}`;
    return [
      ...Object.entries(b.samples).flatMap(([version, values]) => values.map(value => ({ group: name(EXAMPLE_HARDWARE, EXAMPLE_RADIO.width, EXAMPLE_RADIO.mcs, EXAMPLE_CAMERA), version, value }))),
      ...this.store.measurements().filter(m => m.benchmark === b.id && m.used.air.version === m.used.ground.version)
        .map(m => ({ group: name(hardwareKey(m.used), m.radio.width, m.radio.mcs, m.used.air.camera), version: m.used.air.version, value: m.value })),
    ];
  });
  readonly groups = computed(() => [...new Set(this.all().map(x => x.group))]);
  readonly current = computed(() => this.groups().includes(this.group()) ? this.group() : this.groups()[0]);
  readonly rows = computed(() => {
    const here = this.all().filter(x => x.group === this.current()), of = (v: string) => here.filter(x => x.version === v).map(x => x.value);
    return [...VERSIONS].reverse().map(v => ({ id: v.id, label: this.store.t(v.label), values: of(v.id) })).filter(r => r.values.length)
      .map(r => ({ ...r, median: median(r.values), worse: r.id !== stableVersion() && isWorse(r.values, of(stableVersion()), this.bench()) }));
  });
  /** A round number above the largest value. */
  readonly top = computed(() => {
    const max = Math.max(...this.rows().flatMap(r => r.values), 1), p = 10 ** Math.floor(Math.log10(max));
    return Math.ceil(max * 1.02 / p * 2) / 2 * p;
  });
  fmt(n: number): string { return `${(Math.round(n * 10) / 10).toLocaleString(this.store.s().lang)} ${this.bench().unit}`; }
}
