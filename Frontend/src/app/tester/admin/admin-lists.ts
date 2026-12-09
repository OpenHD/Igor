import { Component, computed, inject, signal } from '@angular/core';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { AdminStore, ImagesList } from './admin-store';

@Component({
  selector: 'app-admin-lists',
  imports: [AdminMe],
  template: `
    <main>
      <header class="t-head"><app-admin-me /><button type="button" class="t-btn t-primary" (click)="edit.set({ id: a.newId(), name: '', endpoint: '', description: '', latestVersion: '', url: '' })"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New list', 'Neue Liste') }}</button></header>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Name', 'Name') }}<input [value]="e.name" (input)="patch({ name: $any($event.target).value })" /></label>
          <label>{{ t.l('Address', 'Adresse') }} /image_list/…<input [value]="e.endpoint" (input)="patch({ endpoint: $any($event.target).value.trim() })" /></label>
          <label>{{ t.l('Newest ImageWriter version', 'Neueste ImageWriter-Version') }}<input placeholder="2.0.9" [value]="e.latestVersion" (input)="patch({ latestVersion: $any($event.target).value })" /></label>
          <label>{{ t.l('ImageWriter link', 'ImageWriter-Link') }}<input type="url" placeholder="https://" [value]="e.url" (input)="patch({ url: $any($event.target).value.trim() })" /></label>
          <label>{{ t.l('Description', 'Beschreibung') }}<input [value]="e.description" (input)="patch({ description: $any($event.target).value })" /></label>
          @if (taken()) { <p class="t-error">{{ t.l('Another list already has this address.', 'Diese Adresse hat schon eine andere Liste.') }}</p> }
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary" [disabled]="!e.name.trim() || taken() || busy()">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (a.error()) { <p class="t-error" role="alert">{{ a.error() }}</p> }
      <div class="t-cards">
        @for (x of a.s().lists; track x.id) {
          <article class="t-card"><h2>{{ x.name }}</h2><p class="t-quiet">{{ x.description }}</p>
            <dl class="t-facts"><div><dt>{{ t.l('Address', 'Adresse') }}</dt><dd class="a-mono">{{ x.endpoint ? '/image_list/' + x.endpoint : '–' }}</dd></div><div><dt>ImageWriter</dt><dd>{{ x.latestVersion || '–' }}@if (x.url) { · {{ x.url }} }</dd></div><div><dt>Images</dt><dd>{{ names(x.id) || '–' }}</dd></div></dl>
            <div class="t-cardfoot"><button type="button" class="t-btn t-second" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + x.name" (click)="edit.set(x)"><i class="bi bi-pencil" aria-hidden="true"></i> {{ t.l('Edit', 'Bearbeiten') }}</button>
              <button type="button" class="t-btn t-danger" [attr.aria-label]="(sure() === x.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + x.name" (click)="remove(x.id)">{{ sure() === x.id ? t.l('Really delete?', 'Wirklich löschen?') : t.l('Delete', 'Löschen') }}</button></div></article>
        }
      </div>
    </main>`,
})
export class AdminLists {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  readonly edit = signal<ImagesList | null>(null); readonly sure = signal(''); readonly busy = signal(false);
  readonly taken = computed(() => { const e = this.edit(); return !!e?.endpoint && this.a.s().lists.some(x => x.id !== e.id && x.endpoint === e.endpoint); });
  names(id: string): string { return this.a.s().images.filter(x => x.imagesLists.includes(id)).map(x => x.name).join(' · '); }
  patch(p: Partial<ImagesList>): void { this.edit.update(e => e && { ...e, ...p }); }
  async remove(id: string): Promise<void> { if (this.sure() !== id) { this.sure.set(id); return; } this.sure.set(''); if (await this.a.removeList(id) && this.edit()?.id === id) this.edit.set(null); }
  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.edit(); if (!e?.name.trim() || this.taken() || this.busy()) return;
    this.busy.set(true); const ok = await this.a.saveList({ ...e, name: e.name.trim() }); this.busy.set(false);
    if (ok) this.edit.set(null);
  }
}
