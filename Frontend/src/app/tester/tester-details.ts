import { Component, computed, inject, model } from '@angular/core';
import { Detail, DETAILS, DetailKind } from './tester-data';
import { TesterStore } from './tester-store';

/** Optional building blocks of a report: add what you know, leave out the rest. */
@Component({
  selector: 'app-tester-details',
  template: `
    @for (d of details(); track $index; let i = $index) {
      <div class="t-block">
        <div class="t-blockhead"><i class="bi {{ kind(d)?.icon }}" aria-hidden="true"></i>
          @if (d.kind === 'own') { <input maxlength="40" [attr.aria-label]="store.l('Name of the field', 'Name des Felds')" [placeholder]="store.l('Name of the field', 'Name des Felds')" [value]="d.label ?? ''" (input)="change(i, { label: $any($event.target).value })" /> }
          @else { <b>{{ store.detailName(d) }}</b> }
          <button type="button" class="t-icon" [attr.aria-label]="store.l('Remove', 'Entfernen') + ': ' + store.detailName(d)" (click)="remove(i)"><i class="bi bi-x-lg" aria-hidden="true"></i></button></div>
        @if (kind(d)?.options; as options) {
          <div class="t-chips">@for (o of options; track o.id) { <button type="button" class="t-pick" [attr.aria-pressed]="d.text === o.id" (click)="change(i, { text: o.id })">{{ store.t(o.label) }}</button> }</div>
        } @else {
          <textarea rows="2" [attr.aria-label]="store.detailName(d)" [value]="d.text" (input)="change(i, { text: $any($event.target).value })"></textarea>
        }
      </div>
    }
    <div class="t-chips t-adds">@for (k of free(); track k.id) { <button type="button" class="t-add" (click)="add(k)"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ store.t(k.label) }}</button> }</div>`,
})
export class TesterDetails {
  readonly store = inject(TesterStore);
  readonly details = model.required<Detail[]>();
  readonly free = computed(() => DETAILS.filter(k => k.id === 'own' || !this.details().some(d => d.kind === k.id)));
  kind(d: Detail): DetailKind | undefined { return DETAILS.find(k => k.id === d.kind); }
  add(k: DetailKind): void { this.details.update(all => [...all, { kind: k.id, text: '' }]); }
  remove(i: number): void { this.details.update(all => all.filter((_, n) => n !== i)); }
  change(i: number, patch: Partial<Detail>): void { this.details.update(all => all.map((d, n) => n === i ? { ...d, ...patch } : d)); }
}
