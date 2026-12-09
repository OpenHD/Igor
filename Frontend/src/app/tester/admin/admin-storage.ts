import { Component, inject, signal } from '@angular/core';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { CatalogStore, Role, Storage, StorageInput } from './catalog-store';

type Draft = StorageInput & { id: string | null; secretReadable: boolean };

/** S3 buckets: where new files go, mirrors that get a copy of everything, old buckets to take files from. */
@Component({
  selector: 'app-admin-storage',
  imports: [AdminMe],
  template: `
    <main>
      <header class="t-head"><app-admin-me />
        <button type="button" class="t-btn t-primary" (click)="edit.set(blank())"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New storage', 'Neuer Speicher') }}</button></header>
      <p class="t-quiet">{{ t.l('Every file goes to the primary storage and is copied to all mirrors; downloads use the primary first. Sources are only read, to take over files.', 'Jede Datei kommt in den Hauptspeicher und wird auf alle Spiegel kopiert; Downloads nehmen zuerst den Hauptspeicher. Quellen werden nur gelesen, um Dateien zu übernehmen.') }}</p>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)" autocomplete="off">
          <label>{{ t.l('Name', 'Name') }}<input [value]="e.name" (input)="patch({ name: $any($event.target).value })" required /></label>
          <label>{{ t.l('Role', 'Rolle') }}<select (change)="patch({ role: $any($event.target).value })">@for (r of roles; track r) { <option [value]="r" [selected]="r === e.role">{{ roleName(r) }}</option> }</select></label>
          <label>{{ t.l('S3 address', 'S3-Adresse') }}<input type="url" [value]="e.endpoint" (input)="patch({ endpoint: $any($event.target).value.trim() })" placeholder="https://s3.example.org" required /></label>
          <label>{{ t.l('Region', 'Region') }}<input [value]="e.region" (input)="patch({ region: $any($event.target).value.trim() })" placeholder="us-east-1" /></label>
          <label>Bucket<input [value]="e.bucket" (input)="patch({ bucket: $any($event.target).value.trim() })" required /></label>
          <label>{{ t.l('Folder in the bucket (optional)', 'Ordner im Bucket (freiwillig)') }}<input [value]="e.prefix" (input)="patch({ prefix: $any($event.target).value.trim() })" /></label>
          <label>{{ t.l('Download address', 'Download-Adresse') }}<input type="url" [value]="e.publicUrl" (input)="patch({ publicUrl: $any($event.target).value.trim() })" placeholder="https://data.example.org/bucket" required /></label>
          <label>{{ t.l('Address for uploads by CI (optional)', 'Adresse für Uploads der CI (freiwillig)') }}<input type="url" [value]="e.uploadEndpoint" (input)="patch({ uploadEndpoint: $any($event.target).value.trim() })" /></label>
          <label>{{ t.l('Access key', 'Zugangsschlüssel') }}<input class="a-mono" [value]="e.accessKey" (input)="patch({ accessKey: $any($event.target).value.trim() })" required /></label>
          <label>{{ t.l('Secret key', 'Geheimer Schlüssel') }}<input class="a-mono" type="password" [value]="e.secretKey" (input)="patch({ secretKey: $any($event.target).value })" [required]="!e.id"
            [placeholder]="e.id ? t.l('unchanged', 'unverändert') : ''" autocomplete="new-password" /></label>
          <label class="a-switch"><input type="checkbox" role="switch" [checked]="e.enabled" (change)="patch({ enabled: $any($event.target).checked })" /> {{ t.l('In use', 'In Betrieb') }}</label>
          <p class="t-quiet">{{ t.l('Igor stores the secret key encrypted and never shows it again.', 'Igor speichert den geheimen Schlüssel verschlüsselt und zeigt ihn nie wieder an.') }}</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (c.error()) { <p class="t-error" role="alert">{{ c.error() }}</p> }
      <ul class="a-list">
        @for (s of c.storage(); track s.id) {
          <li [class.off]="!s.enabled"><span class="a-name"><i class="bi {{ icon(s.role) }}" aria-hidden="true"></i><span><strong>{{ s.name }} <span class="t-tag">{{ roleName(s.role) }}</span>@if (!s.enabled) { <span class="t-tag">{{ t.l('off', 'aus') }}</span> }</strong>
            <small class="a-mono">{{ s.endpoint }} · {{ s.bucket }}{{ s.prefix ? '/' + s.prefix : '' }}</small>
            @if (!s.secretReadable) { <small class="t-no">{{ t.l('The secret key has to be entered again.', 'Der geheime Schlüssel muss neu eingegeben werden.') }}</small> }
            @if (tested()[s.id]; as r) { <small [class]="r.ok ? 't-yes' : 't-no'" role="status">{{ r.ok ? t.l('Works.', 'Funktioniert.') : r.message }}</small> }</span></span>
            <span class="a-stats">{{ files(s.id) }} {{ t.l('files', 'Dateien') }}</span>
            <span class="a-row"><button type="button" class="t-btn t-second" (click)="test(s)">{{ t.l('Test', 'Testen') }}</button>
              <button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + s.name" (click)="change(s)"><i class="bi bi-pencil" aria-hidden="true"></i></button>
              <button type="button" class="t-btn t-danger" [disabled]="s.role === 'PRIMARY' && s.enabled" [attr.aria-label]="(sure() === s.id ? t.l('Really remove', 'Wirklich entfernen') : t.l('Remove', 'Entfernen')) + ': ' + s.name" (click)="remove(s)">@if (sure() === s.id) { {{ t.l('Really? Files stay in the bucket', 'Wirklich? Dateien bleiben im Bucket') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span></li>
        } @empty { <li class="t-quiet">{{ t.l('No storage yet: CI and uploads need a primary storage.', 'Noch kein Speicher: CI und Uploads brauchen einen Hauptspeicher.') }}</li> }
      </ul>
    </main>`,
})
export class AdminStorage {
  readonly t = inject(TesterStore); readonly c = inject(CatalogStore);
  readonly roles: Role[] = ['PRIMARY', 'MIRROR', 'SOURCE'];
  readonly edit = signal<Draft | null>(null); readonly sure = signal('');
  readonly tested = signal<Record<string, { ok: boolean; message?: string | null }>>({});
  constructor() { void this.c.load(); }
  blank(): Draft { return { id: null, name: '', endpoint: '', uploadEndpoint: '', region: '', bucket: '', prefix: '', publicUrl: '', accessKey: '', secretKey: '', role: this.c.storage().length ? 'MIRROR' : 'PRIMARY', enabled: true, secretReadable: true }; }
  roleName(r: Role): string { return { PRIMARY: this.t.l('Primary', 'Hauptspeicher'), MIRROR: this.t.l('Mirror', 'Spiegel'), SOURCE: this.t.l('Source (read only)', 'Quelle (nur lesen)') }[r]; }
  icon(r: Role): string { return { PRIMARY: 'bi-hdd-fill', MIRROR: 'bi-hdd-stack', SOURCE: 'bi-archive' }[r]; }
  files(id: string): number { return this.c.entries().filter(x => !x.trashedAt && x.copies.some(k => k.locationId === id && k.state === 'OK')).length; }
  change(s: Storage): void { this.edit.set({ ...s, secretKey: '' }); }
  patch(p: Partial<Draft>): void { this.edit.update(e => e && { ...e, ...p }); }
  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.edit(); if (!e) return;
    const { id, secretReadable, ...input } = e; void secretReadable;
    if (await this.c.saveStorage(id, input)) this.edit.set(null);
  }
  async test(s: Storage): Promise<void> { const r = await this.c.test(s.id); this.tested.update(x => ({ ...x, [s.id]: r })); }
  async remove(s: Storage): Promise<void> { if (this.sure() !== s.id) { this.sure.set(s.id); return; } this.sure.set(''); await this.c.removeStorage(s.id); }
}
