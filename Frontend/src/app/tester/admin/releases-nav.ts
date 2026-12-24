import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { FlowStore } from '../flow/flow-store';
import { IMAGES, ReleaseStore } from './release-store';

export type ReleasesView = 'releases' | 'runs' | 'versions' | 'lines';

/**
 * Above every page of the releases tab: what is planned and out, the builds, every single version; on the right the product.
 * Lines (a setting, under Admin) use only the products.
 */
@Component({
  selector: 'app-releases-nav',
  imports: [RouterLink],
  template: `
    <nav class="w-subtabs" [attr.aria-label]="t.l('Releases', 'Releases')">
      @if (view() !== 'lines') {
        @if (images()) { <a routerLink="/test/team/releases" [attr.aria-current]="view() === 'releases' ? 'page' : null"><i class="bi bi-box-seam" aria-hidden="true"></i> Releases</a> }
        <a routerLink="/test/team/releases/runs" [queryParams]="query()" [attr.aria-current]="view() === 'runs' ? 'page' : null"><i class="bi bi-hammer" aria-hidden="true"></i> Builds @if (busy()) { <b class="t-count w-busy" [title]="t.l('running now', 'laufen gerade')">{{ busy() }}</b> }</a>
        <a routerLink="/test/team/versions" [queryParams]="query()" [attr.aria-current]="view() === 'versions' ? 'page' : null"><i class="bi bi-stack" aria-hidden="true"></i> {{ t.l('All versions', 'Alle Versionen') }}</a>
      }
      <span class="w-products" role="group" [attr.aria-label]="t.l('Product', 'Produkt')">
        @for (p of r.products(); track p.slug) { <a [routerLink]="linkFor(p.slug)" [queryParams]="p.slug === images0 ? {} : { product: p.slug }" [attr.aria-current]="product() === p.slug ? 'true' : null"><i class="bi {{ p.icon }}" aria-hidden="true"></i> {{ p.name }}</a> }
      </span>
    </nav>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .w-busy { background: var(--amber); color: #04121b; }
    .w-products { display: flex; gap: .2rem; margin-left: auto; padding-left: 1rem;
      a { min-height: 2.2rem; padding: 0 .7rem; border: 1px solid transparent; font-size: .9em; }
      a[aria-current=true] { border-color: var(--line); background: #0c1d29; color: var(--ink); box-shadow: none; } }
  `],
})
export class ReleasesNav {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore); private readonly f = inject(FlowStore);
  readonly view = input<ReleasesView>('versions');
  readonly product = input<string>(IMAGES);
  readonly images0 = IMAGES;
  readonly images = computed(() => this.product() === IMAGES);
  readonly query = computed(() => this.images() ? {} : { product: this.product() });
  constructor() { if (!this.f.loaded()) void this.f.load(); }
  busy(): number { return this.f.runs().filter(r => !r.check && (r.product ?? IMAGES) === this.product() && (r.status === 'running' || r.status === 'queued')).length; }
  /** Same view for another product where it has one: apps have builds and versions, no releases with stages */
  linkFor(slug: string): string {
    const v = this.view();
    if (v === 'lines') return '/test/admin/lines';
    if (v === 'runs') return '/test/team/releases/runs';
    return slug === IMAGES && v === 'releases' ? '/test/team/releases' : '/test/team/versions';
  }
}

/** Above the two retention pages: builds by branch, offered files by channel */
@Component({
  selector: 'app-retention-nav',
  imports: [RouterLink],
  template: `
    <nav class="w-subtabs" [attr.aria-label]="t.l('Retention', 'Aufbewahrung')">
      <a routerLink="/test/admin/retention" [attr.aria-current]="view() === 'files' ? 'page' : null"><i class="bi bi-hdd-stack" aria-hidden="true"></i> {{ t.l('Files by channel', 'Dateien je Kanal') }}</a>
      <a routerLink="/test/admin/retention/builds" [attr.aria-current]="view() === 'builds' ? 'page' : null"><i class="bi bi-hammer" aria-hidden="true"></i> {{ t.l('Builds by branch', 'Builds je Branch') }}</a>
    </nav>`,
  styles: [':host { display: block; min-width: 0; }'],
})
export class RetentionNav { readonly t = inject(TesterStore); readonly view = input<'files' | 'builds'>('files'); }
