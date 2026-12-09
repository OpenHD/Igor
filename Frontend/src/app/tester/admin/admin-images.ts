import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { AdminStore, Image } from './admin-store';

/** All images, per list and grouped by category. */
@Component({
  selector: 'app-admin-images',
  imports: [RouterLink, AdminMe],
  template: `
    <main>
      <header class="t-head"><app-admin-me />
        <div class="a-tools"><input type="search" [attr.aria-label]="t.l('Search', 'Suchen')" [placeholder]="t.l('Search', 'Suchen')" [value]="search()" (input)="search.set($any($event.target).value)" />
          <div class="t-tabs" role="group" [attr.aria-label]="t.l('Layout', 'Darstellung')">
            <button type="button" [attr.aria-pressed]="a.s().view === 'grid'" (click)="a.set({ view: 'grid' })"><i class="bi bi-grid" aria-hidden="true"></i> {{ t.l('Tiles', 'Kacheln') }}</button>
            <button type="button" [attr.aria-pressed]="a.s().view === 'list'" (click)="a.set({ view: 'list' })"><i class="bi bi-list" aria-hidden="true"></i> {{ t.l('List', 'Liste') }}</button></div>
          <a class="t-btn t-primary" routerLink="/test/admin/images/new"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New image', 'Neues Image') }}</a></div></header>
      <div class="t-views" role="group" [attr.aria-label]="t.l('List', 'Liste')">
        @for (x of tabs(); track x.id) { <button type="button" [attr.aria-pressed]="tab() === x.id" (click)="list.set(x.id)">{{ x.name }} <b class="t-count">{{ x.count }}</b></button> }
      </div>
      @if (a.error()) { <p class="t-error a-group" role="alert">{{ a.error() }}</p> }
      @for (g of groups(); track g.id) {
        <section class="a-group">
          <h2>{{ g.name }} <small>{{ g.images.length }}</small></h2>
          <ul [class.a-grid]="a.s().view === 'grid'" [class.a-list]="a.s().view === 'list'">
            @for (x of g.images; track x.id) {
              <li [class.off]="!x.isEnabled">
                <a class="a-name" [routerLink]="['/test/admin/images', x.id]">@if (a.icon(x.icon); as src) { <img [src]="src" alt="" /> } @else { <i class="bi bi-hdd" aria-hidden="true"></i> }<span><strong>{{ x.name }}</strong><small>{{ x.description }}</small></span></a>
                <select [attr.aria-label]="t.l('Category', 'Kategorie') + ': ' + x.name" (change)="a.patchImage(x.id, { categoryId: $any($event.target).value })"><option value="" [selected]="!x.categoryId" [disabled]="a.live && !!x.categoryId">{{ t.l('No category', 'Ohne Kategorie') }}</option>@for (c of a.s().categories; track c.id) { <option [value]="c.id" [selected]="c.id === x.categoryId">{{ c.name }}</option> }</select>
                <span class="a-stats"><span [class]="state(x)"><i class="bi {{ state(x) === 't-yes' ? 'bi-check-circle' : 'bi-exclamation-triangle' }}" aria-hidden="true"></i> {{ a.up(x) }}/{{ x.urls.length }} {{ t.l('available', 'erreichbar') }}</span>
                  <span><i class="bi bi-download" aria-hidden="true"></i> {{ x.redirectsCount }}<span class="visually-hidden"> Downloads</span></span></span>
                <label class="a-switch"><input type="checkbox" role="switch" [checked]="x.isEnabled" (change)="a.patchImage(x.id, { isEnabled: $any($event.target).checked })" [attr.aria-label]="t.l('Offered', 'Angeboten') + ': ' + x.name" /> {{ x.isEnabled ? t.l('On', 'An') : t.l('Off', 'Aus') }}</label>
                <button type="button" class="t-btn t-danger" [attr.aria-label]="(sure() === x.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + x.name" (click)="remove(x)">@if (sure() === x.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button>
              </li>
            }
          </ul>
        </section>
      } @empty { <p class="t-quiet a-group">{{ t.l('Nothing here.', 'Hier ist nichts.') }}</p> }
    </main>`,
})
export class AdminImages {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  readonly list = signal('all'); readonly search = signal(''); readonly sure = signal('');
  private in(id: string): Image[] { return this.a.s().images.filter(x => id === 'all' || (id === 'none' ? !x.imagesLists.length : x.imagesLists.includes(id))); }
  readonly tabs = computed(() => [{ id: 'all', name: this.t.l('All', 'Alle') }, ...this.a.s().lists, { id: 'none', name: this.t.l('In no list', 'In keiner Liste') }]
    .map(x => ({ id: x.id, name: x.name, count: this.in(x.id).length })).filter(x => x.id !== 'none' || x.count));
  readonly tab = computed(() => this.tabs().some(x => x.id === this.list()) ? this.list() : 'all');
  readonly groups = computed(() => {
    const q = this.search().trim().toLowerCase(), here = this.in(this.tab()).filter(x => `${x.name} ${x.description}`.toLowerCase().includes(q));
    return [...this.a.s().categories, { id: '', name: this.t.l('No category', 'Ohne Kategorie') }].map(c => ({ id: c.id, name: c.name, images: here.filter(x => x.categoryId === c.id) })).filter(g => g.images.length);
  });
  state(x: Image): string { const n = this.a.up(x); return !n ? 't-no' : n < x.urls.length ? 't-wait' : 't-yes'; }
  async remove(x: Image): Promise<void> { if (this.sure() !== x.id) { this.sure.set(x.id); return; } this.sure.set(''); await this.a.removeImage(x.id); }
}
