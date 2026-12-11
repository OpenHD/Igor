import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { FlowStore } from '../flow/flow-store';
import { IMAGES, ReleaseStore } from './release-store';

export type ReleasesView = 'releases' | 'runs' | 'versions' | 'lines' | 'retention';

/**
 * Above every page of the releases tab, as on GitHub: releases with their stages and runs (Actions) for OpenHD,
 * every single version and the release lines for any product, retention as the setting on the right.
 */
@Component({
  selector: 'app-releases-nav',
  imports: [RouterLink],
  template: `
    <nav class="w-subtabs" [attr.aria-label]="t.l('Releases', 'Releases')">
      @if (images()) {
        <a routerLink="/test/team/releases" [attr.aria-current]="view() === 'releases' ? 'page' : null"><i class="bi bi-box-seam" aria-hidden="true"></i> Releases <b class="t-count">{{ open() }}</b></a>
        <a routerLink="/test/team/releases/runs" [attr.aria-current]="view() === 'runs' ? 'page' : null"><i class="bi bi-play-circle" aria-hidden="true"></i> {{ t.l('Runs', 'Läufe') }}@if (busy()) { <b class="t-count w-busy">{{ busy() }}</b> }</a>
      }
      <a routerLink="/test/team/versions" [queryParams]="{ product: product() }" [attr.aria-current]="view() === 'versions' ? 'page' : null"><i class="bi bi-stack" aria-hidden="true"></i> {{ t.l('Versions', 'Versionen') }}</a>
      <a routerLink="/test/team/lines" [queryParams]="{ product: product() }" [attr.aria-current]="view() === 'lines' ? 'page' : null"><i class="bi bi-signpost-split" aria-hidden="true"></i> {{ t.l('Lines', 'Linien') }} <b class="t-count">{{ r.linesOf(product()).length }}</b></a>
      @if (images()) { <a routerLink="/test/team/releases/retention" [attr.aria-current]="view() === 'retention' ? 'page' : null" [title]="t.l('Retention', 'Aufbewahrung')"><i class="bi bi-hourglass-split" aria-hidden="true"></i> <span class="w-wide">{{ t.l('Retention', 'Aufbewahrung') }}</span></a> }
      <span class="w-products" role="group" [attr.aria-label]="t.l('Product', 'Produkt')">
        @for (p of r.products(); track p.slug) { <a [routerLink]="linkFor(p.slug)" [queryParams]="p.slug === images0 ? {} : { product: p.slug }" [attr.aria-current]="product() === p.slug ? 'true' : null"><i class="bi {{ p.icon }}" aria-hidden="true"></i> {{ p.name }}</a> }
        <a routerLink="/test/admin/apps" [title]="t.l('Add an app', 'App hinzufügen')" [attr.aria-label]="t.l('Add an app', 'App hinzufügen')"><i class="bi bi-plus" aria-hidden="true"></i></a>
      </span>
    </nav>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .w-busy { background: var(--amber); color: #04121b; }
    .w-products { display: flex; gap: .2rem; margin-left: auto; padding-left: 1rem;
      a { min-height: 2.2rem; padding: 0 .7rem; border: 1px solid transparent; font-size: .9em; }
      a[aria-current=true] { border-color: var(--line); background: #0c1d29; color: var(--ink); box-shadow: none; } }
    @media (max-width: 700px) { .w-wide { display: none; } }
  `],
})
export class ReleasesNav {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore); private readonly f = inject(FlowStore);
  readonly view = input<ReleasesView>('versions');
  readonly product = input<string>(IMAGES);
  readonly images0 = IMAGES;
  readonly images = computed(() => this.product() === IMAGES);
  constructor() { if (!this.f.loaded()) void this.f.load(); }
  open(): number { return this.f.targets().filter(x => x.state !== 'released').length; }
  busy(): number { return this.f.runs().filter(r => r.status === 'running' || r.status === 'queued').length; }
  /** Same view for another product where it has one; OpenHD's releases otherwise */
  linkFor(slug: string): string {
    const v = this.view();
    if (v === 'lines') return '/test/team/lines';
    if (slug === IMAGES) return v === 'versions' ? '/test/team/versions' : '/test/team/releases';
    return '/test/team/versions';
  }
}
