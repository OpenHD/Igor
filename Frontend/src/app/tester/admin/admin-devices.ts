import { RouterLink } from '@angular/router';
import { Component, computed, inject, signal } from '@angular/core';
import { TesterStore } from '../tester-store';
import { CatalogStore, Device, MAKER_ICONS, Manufacturer } from './catalog-store';

type Draft = Omit<Device, 'id'> & { id: string | null };
type MakerDraft = Omit<Manufacturer, 'id'> & { id: string | null };

/** The boards images are made for. CI and the ImageWriter know them by their short name. */
@Component({
  selector: 'app-admin-devices',
  imports: [RouterLink],
  template: `
    <main>
      <header class="t-head">
        <button type="button" class="t-btn t-primary" (click)="edit.set({ id: null, slug: '', name: '', manufacturer: '', manufacturerName: '', description: '', icon: '', position: next() })"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New device', 'Neues Gerät') }}</button></header>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Name', 'Name') }}<input [value]="e.name" (input)="patch({ name: $any($event.target).value })" placeholder="Raspberry Pi 5" required /></label>
          <label>{{ t.l('Short name for CI', 'Kurzname für die CI') }}<input class="a-mono" [value]="e.slug" (input)="patch({ slug: $any($event.target).value.trim() })" placeholder="raspberry-pi-5" pattern="[a-z0-9][a-z0-9-]*" required /></label>
          <label>{{ t.l('Manufacturer', 'Hersteller') }}<input [value]="e.manufacturerName" (input)="makerName($any($event.target).value)" list="a-makers" placeholder="Raspberry Pi" required />
            <datalist id="a-makers">@for (m of makers(); track m.slug) { <option [value]="m.name"></option> }</datalist></label>
          <label>{{ t.l('Short name of the manufacturer', 'Kurzname des Herstellers') }}<input class="a-mono" [value]="e.manufacturer" (input)="patch({ manufacturer: $any($event.target).value.trim() })" pattern="[a-z0-9][a-z0-9-]*" required /></label>
          <label>{{ t.l('Description', 'Beschreibung') }}<input [value]="e.description" (input)="patch({ description: $any($event.target).value })" /></label>
          <label>{{ t.l('Order', 'Reihenfolge') }}<input type="number" [value]="e.position" (input)="patch({ position: +$any($event.target).value })" /></label>
          <p class="t-quiet">{{ t.l('A new manufacturer is created with it; set its icon and text at its heading. The short name of a device cannot be changed once files use it.', 'Ein neuer Hersteller wird dabei angelegt; Icon und Text stellt man an seiner Überschrift ein. Den Kurznamen eines Geräts kann man nicht mehr ändern, sobald Dateien ihn benutzen.') }}</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (maker(); as m) {
        <form class="t-card a-edit" (submit)="saveMaker($event)">
          <label>{{ t.l('Manufacturer', 'Hersteller') }}<input [value]="m.name" (input)="patchMaker({ name: $any($event.target).value })" required /></label>
          <label>{{ t.l('Short name', 'Kurzname') }}<input class="a-mono" [value]="m.slug" (input)="patchMaker({ slug: $any($event.target).value.trim() })" pattern="[a-z0-9][a-z0-9-]*" required /></label>
          <label>{{ t.l('Text in the ImageWriter', 'Text im ImageWriter') }}<input [value]="m.description" (input)="patchMaker({ description: $any($event.target).value })" placeholder="Pi 2–5 and Compute Modules" /></label>
          <label>{{ t.l('Order', 'Reihenfolge') }}<input type="number" [value]="m.position" (input)="patchMaker({ position: +$any($event.target).value })" /></label>
          <fieldset class="a-icons"><legend>{{ t.l('Icon', 'Icon') }}</legend>
            @for (i of icons; track i) { <button type="button" class="t-pick" [attr.aria-pressed]="m.icon === i" [attr.aria-label]="i" (click)="patchMaker({ icon: i })"><img [src]="'/manufacturers/' + i + '-mono.svg'" alt="" /></button> }</fieldset>
          <p class="t-quiet">{{ t.l('The ImageWriter shows manufacturers in this order, with this text and icon. It has the icons built in and loads none from elsewhere.', 'Der ImageWriter zeigt die Hersteller in dieser Reihenfolge, mit diesem Text und Icon. Die Icons hat er eingebaut und lädt keine von anderswo.') }}</p>
          <div class="a-buttons">@if (m.id) { <button type="button" class="t-btn t-danger" (click)="removeMaker(m)">{{ sure() === m.id ? t.l('Really?', 'Wirklich?') : t.l('Delete', 'Löschen') }}</button> }
            <button type="button" class="t-btn t-second" (click)="maker.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (c.error()) { <p class="t-error" role="alert">{{ c.error() }}</p> }
      @for (g of groups(); track g.slug) {
        <section class="a-group">
          <h2 class="a-maker">@if (g.maker) { <img [src]="'/manufacturers/' + g.maker.icon + '-mono.svg'" alt="" /> }{{ g.name }} <small class="a-mono">{{ g.slug }}</small>@if (g.maker?.description) { <small> · {{ g.maker!.description }}</small> }
            @if (g.maker) { <button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + g.name" (click)="maker.set({ ...g.maker })"><i class="bi bi-pencil" aria-hidden="true"></i></button> }</h2>
          <ul class="a-list">
            @for (d of g.devices; track d.id) {
              <li><span class="a-name"><i class="bi bi-cpu" aria-hidden="true"></i><span><strong>{{ d.name }}</strong><small><span class="a-mono">{{ d.slug }}</span>@if (d.description) { · {{ d.description }} }</small></span></span>
                <a class="a-stats t-textlink" routerLink="/test/team/downloads" [queryParams]="{ device: d.slug }">{{ count(d.slug) - trashed(d.slug) }} {{ t.l('files', 'Dateien') }} →</a>
                @if (trashed(d.slug); as n) { <a class="a-stats t-textlink" routerLink="/test/team/downloads" [queryParams]="{ device: d.slug, channel: 'trash' }">{{ n }} {{ t.l('in the trash', 'im Papierkorb') }} →</a> }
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
  readonly maker = signal<MakerDraft | null>(null);
  readonly icons = MAKER_ICONS;
  constructor() { void this.c.load(); }
  /** In the order of the manufacturers, as the ImageWriter shows them */
  readonly groups = computed(() => {
    const out = new Map<string, { slug: string; name: string; maker?: Manufacturer; devices: Device[] }>();
    for (const m of [...this.c.makers()].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))) out.set(m.slug, { slug: m.slug, name: m.name, maker: m, devices: [] });
    for (const d of this.c.devices()) { const g = out.get(d.manufacturer) ?? { slug: d.manufacturer, name: d.manufacturerName, devices: [] }; g.devices.push(d); out.set(d.manufacturer, g); }
    return [...out.values()];
  });
  readonly makers = computed(() => this.groups().map(g => ({ slug: g.slug, name: g.name })));
  next(): number { return Math.max(0, ...this.c.devices().map(d => d.position)) + 10; }
  count(slug: string): number { return this.c.entries().filter(x => x.device === slug).length; }
  trashed(slug: string): number { return this.c.entries().filter(x => x.device === slug && x.trashedAt).length; }
  patch(p: Partial<Draft>): void { this.edit.update(e => e && { ...e, ...p }); }
  /** A known manufacturer brings its short name along */
  makerName(name: string): void {
    const known = this.makers().find(m => m.name === name);
    this.patch({ manufacturerName: name, ...(known ? { manufacturer: known.slug } : {}) });
  }
  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.edit(); if (!e) return;
    const { id, ...device } = e;
    if (await this.c.saveDevice(id, device) && this.edit() === e) this.edit.set(null);
  }
  patchMaker(p: Partial<MakerDraft>): void { this.maker.update(m => m && { ...m, ...p }); }
  async saveMaker(event: Event): Promise<void> {
    event.preventDefault(); const m = this.maker(); if (!m) return;
    const { id, ...rest } = m;
    // Only the draft that was saved closes; one opened meanwhile stays
    if (await this.c.saveMaker(id, rest) && this.maker() === m) this.maker.set(null);
  }
  async removeMaker(m: MakerDraft): Promise<void> {
    if (!m.id) return;
    if (this.sure() !== m.id) { this.sure.set(m.id); return; }
    this.sure.set('');
    if (await this.c.removeMaker(m.id) && this.maker()?.id === m.id) this.maker.set(null);
  }
  async remove(d: Device): Promise<void> { if (this.sure() !== d.id) { this.sure.set(d.id); return; } this.sure.set(''); await this.c.removeDevice(d.id); }
}
