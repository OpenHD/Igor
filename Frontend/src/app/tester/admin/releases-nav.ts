import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { ReleaseStore } from './release-store';

/** Above the versions and the lines: the two views of the releases tab, and which product they are of. */
@Component({
  selector: 'app-releases-nav',
  imports: [RouterLink],
  template: `
    <nav class="w-subtabs" [attr.aria-label]="t.l('Releases', 'Releases')">
      <a routerLink="/test/team/releases" [queryParams]="{ product: product() }" [attr.aria-current]="view() === 'versions' ? 'page' : null"><i class="bi bi-box-seam" aria-hidden="true"></i> {{ t.l('Versions', 'Versionen') }}</a>
      <a routerLink="/test/team/lines" [queryParams]="{ product: product() }" [attr.aria-current]="view() === 'lines' ? 'page' : null"><i class="bi bi-signpost-split" aria-hidden="true"></i> {{ t.l('Release lines', 'Release-Linien') }} <b class="t-count">{{ r.linesOf(product()).length }}</b></a>
      <span class="w-products" role="group" [attr.aria-label]="t.l('Product', 'Produkt')">
        @for (p of r.products(); track p.slug) { <a [routerLink]="view() === 'lines' ? '/test/team/lines' : '/test/team/releases'" [queryParams]="{ product: p.slug }" [attr.aria-current]="product() === p.slug ? 'true' : null"><i class="bi {{ p.icon }}" aria-hidden="true"></i> {{ p.name }}</a> }
        <a routerLink="/test/admin/apps" [title]="t.l('Add an app', 'App hinzufügen')" [attr.aria-label]="t.l('Add an app', 'App hinzufügen')"><i class="bi bi-plus" aria-hidden="true"></i></a>
      </span>
    </nav>`,
  styles: [`
    :host { display: block; }
    .w-products { display: flex; gap: .2rem; margin-left: auto; padding-left: 1rem;
      a { min-height: 2.2rem; padding: 0 .7rem; border: 1px solid transparent; font-size: .9em; }
      a[aria-current=true] { border-color: var(--line); background: #0c1d29; color: var(--ink); box-shadow: none; } }
  `],
})
export class ReleasesNav {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore);
  readonly view = input<'versions' | 'lines'>('versions');
  readonly product = input.required<string>();
}
