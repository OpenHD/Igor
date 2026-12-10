import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { Bar, Count, DayCount, bars, niceMax, top } from '../../stats/stats';
import { TesterStore } from '../tester-store';
import { AdminStore } from './admin-store';
import { IMAGES, ReleaseStore, productOf } from './release-store';
import { RouterLink } from '@angular/router';

interface Stats {
  from: string; to: string; downloads: number; before: number; people: number; lists: number; listsBefore: number;
  perDay: DayCount[]; images: Count[]; versions: Count[]; devices: Count[]; countries: Count[]; programs: Count[];
}

/** Invented, for the demo. */
function example(days: number): Stats {
  const perDay: DayCount[] = [], today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today); d.setDate(d.getDate() - i);
    perDay.push({ day: d.toISOString().slice(0, 10), count: Math.round(40 + 25 * Math.sin(i / 3) + (i % 7 === 0 ? 60 : 0) + (i * 7919 % 13)) });
  }
  const downloads = perDay.reduce((n, d) => n + d.count, 0), part = (f: number) => Math.round(downloads * f);
  return { from: perDay[0].day, to: perDay[perDay.length - 1].day, downloads, before: part(.9), people: part(.8), lists: part(3), listsBefore: part(2.7), perDay,
    images: [{ name: 'Pi 4, stable 2.6.4', count: part(.5) }, { name: 'X20, stable 2.6.4', count: part(.3) }, { name: 'Radxa Zero 3W, stable 2.6.4', count: part(.2) }],
    versions: [{ name: '2.6.4', count: part(.9) }, { name: '2.7-evo', count: part(.1) }],
    devices: [{ name: 'Raspberry Pi', count: part(.5) }, { name: 'X20 / X21', count: part(.3) }, { name: 'Radxa', count: part(.2) }],
    countries: [{ name: 'DE', count: part(.3) }, { name: 'US', count: part(.25) }, { name: 'BR', count: part(.15) }, { name: '', count: part(.3) }],
    programs: [{ name: 'ImageWriter', count: part(.85) }, { name: 'Browser', count: part(.15) }] };
}

/** How often images are downloaded, without personal data. */
@Component({
  selector: 'app-admin-stats',
  imports: [RouterLink],
  template: `
    <main>
      <header class="t-head">
        <div class="t-tabs" role="group" [attr.aria-label]="t.l('Period', 'Zeitraum')">
          @for (r of ranges; track r.days) { <button type="button" [attr.aria-pressed]="days() === r.days" (click)="load(r.days)">{{ t.t(r.label) }}</button> }
        </div></header>
      @if (error()) { <p class="t-error" role="alert">{{ error() }}</p> }
      @if (stats(); as s) {
        <div class="a-stats-page" [class.a-loading]="loading()">
          <div class="a-tiles">
            <div class="t-card"><small>Downloads</small><b>{{ number(s.downloads) }}</b><small>{{ change(s.downloads, s.before) }}</small></div>
            <div class="t-card"><small>{{ t.l('Without repeats', 'Ohne Wiederholungen') }}</small><b>{{ number(s.people) }}</b><small>{{ t.l('same person, image and day counted once', 'gleiche Person, Image und Tag einmal gezählt') }}</small></div>
            <div class="t-card"><small>{{ t.l('Image lists opened', 'Image-Listen abgerufen') }}</small><b>{{ number(s.lists) }}</b><small>{{ change(s.lists, s.listsBefore) }}</small></div>
          </div>
          <section class="t-card">
            <h2>{{ weekly() ? t.l('Downloads per week', 'Downloads pro Woche') : t.l('Downloads per day', 'Downloads pro Tag') }}</h2>
            <div class="a-chart" (mouseleave)="active.set(null)">
              <div class="a-axis" aria-hidden="true"><span>{{ number(max()) }}</span><span>{{ number(max() / 2) }}</span><span>0</span></div>
              <div class="a-plot" role="list">
                @for (b of bars(); track b.from; let i = $index, n = $count) {
                  <div class="a-slot" role="listitem" tabindex="0" [attr.aria-label]="label(b) + ': ' + b.count" (mouseenter)="active.set(b)" (focus)="active.set(b)" (blur)="active.set(null)" (click)="active.set(b)">
                    <div class="a-bar" [style.height.%]="b.count / max() * 100"></div>
                    @if (active() === b) { <div class="a-tip" [class.left]="i > n / 2" role="tooltip"><strong>{{ number(b.count) }}</strong> {{ label(b) }}</div> }
                  </div>
                }
              </div>
            </div>
            @if (bars().length) { <div class="a-dates" aria-hidden="true"><span>{{ date(bars()[0].from) }}</span><span>{{ date(bars()[bars().length - 1].to) }}</span></div> }
            <details><summary>{{ t.l('As a table', 'Als Tabelle') }}</summary>
              <table class="a-table"><thead><tr><th>{{ weekly() ? t.l('Week', 'Woche') : t.l('Day', 'Tag') }}</th><th>Downloads</th></tr></thead>
                <tbody>@for (b of bars(); track b.from) { <tr><td>{{ label(b) }}</td><td>{{ number(b.count) }}</td></tr> }</tbody></table></details>
          </section>
          @if (s.downloads) {
            <div class="a-ranks">
              @for (l of lists(); track l.title) {
                <section class="t-card"><h2>{{ l.title }}</h2>
                  <dl>@for (r of l.rows; track r.name) { <div><dt>@if (l.versions && releaseOf(r.name); as x) { <a class="t-textlink" [routerLink]="['/test/team/releases', x.id]">{{ r.name }}</a> } @else { {{ r.name }} }</dt><dd>{{ number(r.count) }}</dd><span class="a-track"><span [style.width.%]="r.count / s.downloads * 100"></span></span></div> }</dl>
                </section>
              }
            </div>
          } @else { <p class="t-quiet">{{ t.l('No downloads in this period.', 'Keine Downloads in diesem Zeitraum.') }}</p> }
          <p class="t-quiet">{{ t.l('Counted is the start of a download, without bots. No full IP addresses are stored.', 'Gezählt wird der Start eines Downloads, ohne Bots. Volle IP-Adressen werden nicht gespeichert.') }}
            {{ t.l('Countries', 'Länder') }}: <a href="https://db-ip.com" target="_blank" rel="noopener">IP Geolocation by DB-IP</a>@if (!a.live) { · {{ t.l('Example numbers', 'Beispielzahlen') }} }</p>
        </div>
      } @else if (loading()) { <p class="t-quiet">{{ t.l('Loading …', 'Lädt …') }}</p> }
    </main>`,
})
export class AdminStats {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly http = inject(HttpClient);
  private readonly api = inject(ConfigService).apiBaseUrl;
  readonly ranges = [{ days: 7, label: { en: '7 days', de: '7 Tage' } }, { days: 30, label: { en: '30 days', de: '30 Tage' } }, { days: 90, label: { en: '90 days', de: '90 Tage' } }, { days: 365, label: { en: '1 year', de: '1 Jahr' } }];
  readonly days = signal(30); readonly loading = signal(true); readonly error = signal('');
  readonly stats = signal<Stats | null>(null); readonly active = signal<Bar | null>(null);
  readonly bars = computed(() => bars(this.stats()?.perDay ?? []));
  readonly weekly = computed(() => (this.stats()?.perDay.length ?? 0) > 90);
  readonly max = computed(() => niceMax(Math.max(0, ...this.bars().map(b => b.count))));
  private readonly lang = computed(() => this.t.s().lang === 'de' ? 'de' : 'en');
  /** A version in the numbers leads to its release */
  private readonly releases = inject(ReleaseStore);
  releaseOf(version: string) { return this.releases.releases().find(x => x.version === version && productOf(x) === IMAGES); }
  readonly lists = computed((): { title: string; versions?: boolean; rows: { name: string; count: number }[] }[] => {
    const s = this.stats(), l = (en: string, de: string) => this.t.l(en, de);
    if (!s) return [];
    const rows = (c: Count[], unnamed: string) => top(c, unnamed).map(r => ({ ...r, name: r.name.replace(/^(\d+) others$/, l('$1 others', '$1 weitere')) }));
    return [
      { title: 'Images', rows: rows(s.images, l('Deleted images', 'Gelöschte Images')) },
      { title: l('Versions', 'Versionen'), versions: true, rows: rows(s.versions, l('Not published by CI', 'Nicht von CI veröffentlicht')) },
      { title: l('Devices', 'Geräte'), rows: rows(s.devices, l('No category', 'Ohne Kategorie')) },
      { title: l('Countries', 'Länder'), rows: rows(s.countries.map(c => ({ ...c, name: c.name && this.country(c.name) })), l('Unknown', 'Unbekannt')) },
      { title: l('Programs', 'Programme'), rows: rows(s.programs, l('Unknown', 'Unbekannt')) },
    ];
  });
  constructor() { void this.load(30); void this.releases.load(); }
  async load(days: number): Promise<void> {
    this.days.set(days); this.loading.set(true);
    try {
      const s = this.a.live ? await firstValueFrom(this.http.get<Stats>(`${this.api}/stats`, { params: { days } })) : example(days);
      if (days !== this.days()) return; // a newer choice is on its way
      this.active.set(null); this.stats.set(s); this.error.set('');
    } catch (e) {
      this.error.set((e as HttpErrorResponse).status === 403 ? this.t.l('Only admins can see the statistics.', 'Nur Admins sehen die Statistik.') : this.t.l('The statistics could not be loaded.', 'Die Statistik ließ sich nicht laden.'));
    }
    if (days === this.days()) this.loading.set(false);
  }
  change(now: number, before: number): string {
    if (!before) return now ? this.t.l('none in the period before', 'keine im Zeitraum davor') : '';
    const p = Math.round((now / before - 1) * 100);
    return `${p > 0 ? '+' : p < 0 ? '−' : '±'}${Math.abs(p)} % ${this.t.l('vs. the period before', 'zum Zeitraum davor')}`;
  }
  number(n: number): string { return n.toLocaleString(this.lang()); }
  date(day: string): string { return new Date(day + 'T00:00').toLocaleDateString(this.lang(), { day: 'numeric', month: 'short' }); }
  label(b: Bar): string { return b.from === b.to ? this.date(b.from) : `${this.date(b.from)} – ${this.date(b.to)}`; }
  private country(code: string): string { try { return new Intl.DisplayNames([this.lang()], { type: 'region' }).of(code) ?? code; } catch { return code; } }
}
