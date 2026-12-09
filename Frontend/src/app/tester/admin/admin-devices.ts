import { Component, computed, inject, signal } from '@angular/core';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { CatalogStore, Device } from './catalog-store';

type Draft = Omit<Device, 'id'> & { id: string | null };

/** The boards images are made for. CI and the ImageWriter know them by their short name. */
@Component({
  selector: 'app-admin-devices',
  imports: [AdminMe],
  template: `
    <main>
      <header class="t-head"><app-admin-me />
        <button type="button" class="t-btn t-primary" (click)="edit.set({ id: null, slug: '', name: '', manufacturer: '', manufacturerName: '', description: '', icon: '', position: next() })"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New device', 'Neues Gerät') }}</button></header>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Name', 'Name') }}<input [value]="e.name" (input)="patch({ name: $any($event.target).value })" placeholder="Raspberry Pi 5" required /></label>
          <label>{{ t.l('Short name for CI', 'Kurzname für die CI') }}<input class="a-mono" [value]="e.slug" (input)="patch({ slug: $any($event.target).value.trim() })" placeholder="raspberry-pi-5" pattern="[a-z0-9][a-z0-9-]*" required /></label>
          <label>{{ t.l('Manufacturer', 'Hersteller') }}<input [value]="e.manufacturerName" (input)="maker($any($event.target).value)" list="a-makers" placeholder="Raspberry Pi" required />
            <datalist id="a-makers">@for (m of makers(); track m.slug) { <option [value]="m.name"></option> }</datalist></label>
          <label>{{ t.l('Short name of the manufacturer', 'Kurzname des Herstellers') }}<input class="a-mono" [value]="e.manufacturer" (input)="patch({ manufacturer: $any($event.target).value.trim() })" pattern="[a-z0-9][a-z0-9-]*" required /></label>
          <label>{{ t.l('Description', 'Beschreibung') }}<input [value]="e.description" (input)="patch({ description: $any($event.target).value })" /></label>
          <label>{{ t.l('Order', 'Reihenfolge') }}<input type="number" [value]="e.position" (input)="patch({ position: +$any($event.target).value })" /></label>
          <p class="t-quiet">{{ t.l('The ImageWriter picks the icon by the short name of the manufacturer. The short name of a device cannot be changed once files use it.', 'Das Icon wählt der ImageWriter nach dem Kurznamen des Herstellers. Den Kurznamen eines Geräts kann man nicht mehr ändern, sobald Dateien ihn benutzen.') }}</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (c.error()) { <p class="t-error" role="alert">{{ c.error() }}</p> }
      @for (g of groups(); track g.slug) {
        <section class="a-group">
          <h2>{{ g.name }} <small class="a-mono">{{ g.slug }}</small></h2>
          <ul class="a-list">
            @for (d of g.devices; track d.id) {
              <li><span class="a-name"><i class="bi bi-cpu" aria-hidden="true"></i><span><strong>{{ d.name }}</strong><small><span class="a-mono">{{ d.slug }}</span>@if (d.description) { · {{ d.description }} }</small></span></span>
                <span class="a-stats">{{ count(d.slug) }} {{ t.l('files', 'Dateien') }}</span>
                <span class="a-row"><button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + d.name" (click)="edit.set({ ...d })"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                  <button type="button" class="t-btn t-danger" [disabled]="count(d.slug) > 0" [attr.aria-label]="(sure() === d.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + d.name" (click)="remove(d)">@if (sure() === d.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span></li>
            }
          </ul>
        </section>
      }
    </main>`,
})
export class AdminDevices {
  readonly t = inject(TesterStore); readonly c = inject(CatalogStore);
  readonly edit = signal<Draft | null>(null); readonly sure = signal('');
  constructor() { void this.c.load(); }
  readonly groups = computed(() => {
    const out = new Map<string, { slug: string; name: string; devices: Device[] }>();
    for (const d of this.c.devices()) { const g = out.get(d.manufacturer) ?? { slug: d.manufacturer, name: d.manufacturerName, devices: [] }; g.devices.push(d); out.set(d.manufacturer, g); }
    return [...out.values()];
  });
  readonly makers = computed(() => this.groups().map(g => ({ slug: g.slug, name: g.name })));
  next(): number { return Math.max(0, ...this.c.devices().map(d => d.position)) + 10; }
  count(slug: string): number { return this.c.entries().filter(x => x.device === slug).length; }
  patch(p: Partial<Draft>): void { this.edit.update(e => e && { ...e, ...p }); }
  /** A known manufacturer brings its short name along */
  maker(name: string): void {
    const known = this.makers().find(m => m.name === name);
    this.patch({ manufacturerName: name, ...(known ? { manufacturer: known.slug } : {}) });
  }
  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.edit(); if (!e) return;
    const { id, ...device } = e;
    if (await this.c.saveDevice(id, device)) this.edit.set(null);
  }
  async remove(d: Device): Promise<void> { if (this.sure() !== d.id) { this.sure.set(d.id); return; } this.sure.set(''); await this.c.removeDevice(d.id); }
}
