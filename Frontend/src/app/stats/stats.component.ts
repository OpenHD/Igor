import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ConfigService } from '../services/config.service';
import { Bar, Count, DayCount, bars, change, niceMax, top } from './stats';

interface Stats {
  from: string; to: string; downloads: number; before: number; people: number; lists: number; listsBefore: number;
  perDay: DayCount[]; images: Count[]; versions: Count[]; devices: Count[]; countries: Count[]; programs: Count[];
}

@Component({
  selector: 'app-stats',
  templateUrl: './stats.component.html',
  styleUrl: './stats.component.scss'
})
export class StatsComponent {
  private http = inject(HttpClient);
  private api = inject(ConfigService).apiBaseUrl;
  private countryNames = new Intl.DisplayNames(['en'], { type: 'region' });

  readonly ranges = [{ days: 7, label: '7 days' }, { days: 30, label: '30 days' }, { days: 90, label: '90 days' }, { days: 365, label: '1 year' }];
  days = signal(30);
  loading = signal(true);
  error = signal('');
  stats = signal<Stats | null>(null);
  active = signal<Bar | null>(null);

  bars = computed(() => bars(this.stats()?.perDay ?? []));
  weekly = computed(() => (this.stats()?.perDay.length ?? 0) > 90);
  max = computed(() => niceMax(Math.max(0, ...this.bars().map(b => b.count))));
  lists = computed(() => {
    const s = this.stats();
    return s ? [
      { title: 'Images', rows: top(s.images, 'Deleted images') },
      { title: 'Versions', rows: top(s.versions, 'Not published by CI') },
      { title: 'Devices', rows: top(s.devices, 'No category') },
      { title: 'Countries', rows: top(s.countries.map(c => ({ ...c, name: c.name && this.country(c.name) })), 'Unknown') },
      { title: 'Programs', rows: top(s.programs, 'Unknown') }
    ] : [];
  });

  constructor() {
    afterNextRender(() => this.load(30));
  }

  load(days: number) {
    this.days.set(days);
    this.loading.set(true);
    this.http.get<Stats>(`${this.api}/stats`, { params: { days } }).subscribe({
      next: s => {
        if (days !== this.days()) return; // a newer choice is on its way
        this.active.set(null);
        this.stats.set(s);
        this.error.set('');
        this.loading.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.error.set(e.status === 403 ? 'Only admins can see the statistics.' : 'The statistics could not be loaded.');
        this.loading.set(false);
      }
    });
  }

  change = change;
  number(n: number) { return n.toLocaleString('en'); }
  date(day: string) { return new Date(day + 'T00:00').toLocaleDateString('en', { day: 'numeric', month: 'short' }); }
  label(b: Bar) { return b.from === b.to ? this.date(b.from) : `${this.date(b.from)} – ${this.date(b.to)}`; }
  private country(code: string) { try { return this.countryNames.of(code) ?? code; } catch { return code; } }
}
