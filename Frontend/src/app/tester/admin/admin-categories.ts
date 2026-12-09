import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList } from '@angular/cdk/drag-drop';
import { Component, inject, signal } from '@angular/core';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { AdminStore, Category } from './admin-store';

@Component({
  selector: 'app-admin-categories',
  imports: [CdkDropList, CdkDrag, CdkDragHandle, AdminMe],
  template: `
    <main>
      <header class="t-head"><app-admin-me /><button type="button" class="t-btn t-primary" (click)="edit.set({ id: a.newId(), name: '', description: '', icon: '' })"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New category', 'Neue Kategorie') }}</button></header>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Name', 'Name') }}<input [value]="e.name" (input)="patch({ name: $any($event.target).value })" /></label>
          <label>{{ t.l('Description', 'Beschreibung') }}<input [value]="e.description" (input)="patch({ description: $any($event.target).value })" /></label>
          <label>{{ t.l('Icon address', 'Icon-Adresse') }}<input type="url" placeholder="https://" [value]="e.icon" (change)="patch({ icon: $any($event.target).value.trim() })" /></label>
          @if (a.icon(e.icon); as src) { <img class="a-preview" [src]="src" alt="" /> }
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary" [disabled]="!e.name.trim() || busy()">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (a.error()) { <p class="t-error" role="alert">{{ a.error() }}</p> }
      <p class="t-quiet">{{ t.l('People see them in this order.', 'In dieser Reihenfolge werden sie angezeigt.') }}</p>
      <ol class="a-list" cdkDropList (cdkDropListDropped)="drop($event)">
        @for (c of a.s().categories; track c.id) {
          <li cdkDrag><i class="a-grip bi bi-grip-vertical" cdkDragHandle aria-hidden="true"></i>
            <span class="a-name">@if (a.icon(c.icon); as src) { <img [src]="src" alt="" /> } @else { <i class="bi bi-tag" aria-hidden="true"></i> }<span><strong>{{ c.name }}</strong><small>{{ c.description }}</small></span></span>
            <span class="a-stats">{{ count(c.id) }} Images</span>
            <span class="a-row"><button type="button" class="t-icon" [disabled]="$first" [attr.aria-label]="t.l('Move up', 'Nach oben') + ': ' + c.name" (click)="move($index, $index - 1)"><i class="bi bi-arrow-up" aria-hidden="true"></i></button>
              <button type="button" class="t-icon" [disabled]="$last" [attr.aria-label]="t.l('Move down', 'Nach unten') + ': ' + c.name" (click)="move($index, $index + 1)"><i class="bi bi-arrow-down" aria-hidden="true"></i></button>
              <button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + c.name" (click)="edit.set(c)"><i class="bi bi-pencil" aria-hidden="true"></i></button>
              <button type="button" class="t-btn t-danger" [attr.aria-label]="(sure() === c.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + c.name" (click)="remove(c.id)">@if (sure() === c.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span></li>
        }
      </ol>
    </main>`,
})
export class AdminCategories {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  readonly edit = signal<Category | null>(null); readonly sure = signal(''); readonly busy = signal(false);
  count(id: string): number { return this.a.s().images.filter(x => x.categoryId === id).length; }
  patch(p: Partial<Category>): void { this.edit.update(e => e && { ...e, ...p }); }
  drop(e: CdkDragDrop<unknown>): void { this.move(e.previousIndex, e.currentIndex); }
  move(from: number, to: number): void { void this.a.moveCategory(from, to); }
  async remove(id: string): Promise<void> { if (this.sure() !== id) { this.sure.set(id); return; } this.sure.set(''); if (await this.a.removeCategory(id) && this.edit()?.id === id) this.edit.set(null); }
  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.edit(); if (!e?.name.trim() || this.busy()) return;
    this.busy.set(true); const ok = await this.a.saveCategory({ ...e, name: e.name.trim() }); this.busy.set(false);
    if (ok) this.edit.set(null);
  }
}
