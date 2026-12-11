import { Component, DestroyRef, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { FlowStore } from './flow-store';

/** Above every page of the preview: what it is, and its three views (as on GitHub: Releases, Actions, settings). */
@Component({
  selector: 'app-flow-nav',
  imports: [RouterLink],
  template: `
    <p class="f-preview" role="note"><i class="bi bi-eye" aria-hidden="true"></i>
      @if (f.live) { {{ t.l('The new release flow, with Igor’s data. What you do here counts.', 'Der neue Release-Ablauf mit Igors Daten. Was du hier tust, gilt.') }} }
      @else { {{ t.l('Preview of the new release flow, with invented data. Nothing is sent; reloading starts over.', 'Vorschau des neuen Release-Ablaufs mit erfundenen Daten. Nichts wird gesendet; Neuladen fängt von vorn an.') }} }
      <a class="t-textlink" routerLink="/test/team/releases">{{ t.l('Current pages', 'Heutige Seiten') }}</a></p>
    <nav class="w-subtabs" [attr.aria-label]="t.l('Releases', 'Releases')">
      <a routerLink="/test/team/next" [attr.aria-current]="view() === 'releases' ? 'page' : null"><i class="bi bi-box-seam" aria-hidden="true"></i> Releases <b class="t-count">{{ open() }}</b></a>
      <a routerLink="/test/team/next/runs" [attr.aria-current]="view() === 'runs' ? 'page' : null"><i class="bi bi-play-circle" aria-hidden="true"></i> {{ t.l('Runs', 'Läufe') }}@if (busy()) { <b class="t-count f-busy">{{ busy() }}</b> }</a>
      <a class="f-gear" routerLink="/test/team/next/retention" [attr.aria-current]="view() === 'retention' ? 'page' : null"><i class="bi bi-hourglass-split" aria-hidden="true"></i> {{ t.l('Retention', 'Aufbewahrung') }}</a>
    </nav>`,
  styles: [`
    :host { display: block; }
    .f-preview { margin: 0 0 .6rem; padding: .5rem .8rem; border-left: 4px solid var(--amber); background: var(--amber-bg); color: var(--amber); font-size: .9rem; i { margin-right: .3rem; } a { margin-left: .4rem; } }
    .f-gear { margin-left: auto; }
    .f-busy { background: var(--amber); color: #04121b; }
  `],
})
export class FlowNav {
  readonly t = inject(TesterStore); readonly f = inject(FlowStore);
  readonly view = input<'releases' | 'runs' | 'retention'>('releases');
  open(): number { return this.f.targets().filter(x => x.state !== 'released').length; }
  busy(): number { return this.f.runs().filter(r => r.status === 'running' || r.status === 'queued').length; }
  constructor() {
    void this.f.load();
    // While something builds, shown again now and then
    const timer = setInterval(() => { if (this.busy() && !document.hidden) void this.f.load(); }, 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
