import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { AdminStore, Image, ImageUrl } from './admin-store';

@Component({
  selector: 'app-admin-image-edit',
  imports: [RouterLink],
  template: `
    <main class="t-write">
      @if (missing) { <p>{{ t.l('This image no longer exists.', 'Dieses Image gibt es nicht mehr.') }}</p> } @else {
      <form class="a-form" (submit)="save($event)">
        <section class="t-card"><h2>{{ t.l('About', 'Allgemein') }}</h2>
          <label>{{ t.l('Name', 'Name') }}<input [value]="x().name" (input)="patch({ name: $any($event.target).value })" /></label>
          <label>{{ t.l('Description', 'Beschreibung') }}<textarea rows="2" [value]="x().description" (input)="patch({ description: $any($event.target).value })"></textarea></label>
          <label>{{ t.l('Category', 'Kategorie') }}<select (change)="patch({ categoryId: $any($event.target).value })"><option value="" [selected]="!x().categoryId" [disabled]="a.live && !!old?.categoryId">{{ t.l('No category', 'Ohne Kategorie') }}</option>@for (c of a.s().categories; track c.id) { <option [value]="c.id" [selected]="c.id === x().categoryId">{{ c.name }}</option> }</select></label>
          <div class="a-icon"><label>{{ t.l('Icon address', 'Icon-Adresse') }}<input type="url" placeholder="https://" [value]="x().icon" (change)="patch({ icon: $any($event.target).value.trim() }); broken.set(false)" /></label>
            @if (a.icon(x().icon); as src) { <img [src]="src" alt="" (error)="broken.set(true)" (load)="broken.set(false)" /> }</div>
          @if (x().icon && broken()) { <p class="t-error">{{ t.l('The icon cannot be loaded.', 'Das Icon lässt sich nicht laden.') }}</p> }
          <label class="a-switch"><input type="checkbox" role="switch" [checked]="x().isEnabled" (change)="patch({ isEnabled: $any($event.target).checked })" /> {{ t.l('Offered for download', 'Zum Download angeboten') }}</label>
        </section>
        <section class="t-card"><h2>Downloads <small>{{ x().redirectsCount }}</small></h2>
          @for (u of x().urls; track $index) {
            <div class="a-url"><button type="button" class="t-icon" [attr.aria-pressed]="u.isDefault" [attr.aria-label]="t.l('Use first', 'Zuerst benutzen') + ': ' + u.url" (click)="first($index)"><i class="bi" [class.bi-star-fill]="u.isDefault" [class.bi-star]="!u.isDefault" aria-hidden="true"></i></button>
              <input type="url" [attr.aria-label]="t.l('Address', 'Adresse') + ' ' + ($index + 1)" [value]="u.url" (change)="url($index, $any($event.target).value.trim())" />
              <button type="button" class="t-icon" [attr.aria-label]="t.l('Remove', 'Entfernen') + ': ' + u.url" (click)="drop($index)"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
              <small [class.t-yes]="u.isAvailable" [class.t-no]="u.isAvailable === false">{{ u.isAvailable ? t.l('Available', 'Erreichbar') : u.isAvailable === false ? t.l('Not available', 'Nicht erreichbar') : t.l('Not checked yet', 'Noch nicht geprüft') }}</small></div>
          }
          <div class="t-inline"><input #add type="url" placeholder="https://" [attr.aria-label]="t.l('New address', 'Neue Adresse')" (keydown.enter)="$event.preventDefault(); more(add)" /><button type="button" class="t-btn t-second" (click)="more(add)">{{ t.l('Add', 'Hinzufügen') }}</button></div>
        </section>
        <section class="t-card"><h2>{{ t.l('Lists', 'Listen') }}</h2>
          <div class="t-chips">@for (l of a.s().lists; track l.id) { <button type="button" class="t-pick" [attr.aria-pressed]="x().imagesLists.includes(l.id)" (click)="toggle(l.id)">{{ l.name }}</button> }</div>
        </section>
        <section class="t-card"><h2>{{ t.l('File', 'Datei') }}</h2>
          <label>{{ t.l('Download size (bytes)', 'Download-Größe (Bytes)') }}<input type="number" min="0" [value]="x().imageDownloadSize" (input)="patch({ imageDownloadSize: +$any($event.target).value })" /><small>{{ a.bytes(x().imageDownloadSize) }}</small></label>
          <label>{{ t.l('Unpacked size (bytes)', 'Entpackte Größe (Bytes)') }}<input type="number" min="0" [value]="x().extractSize" (input)="patch({ extractSize: +$any($event.target).value })" /><small>{{ a.bytes(x().extractSize) }}</small></label>
          <label>SHA-256<input class="a-mono" [value]="x().extractSha256" (input)="patch({ extractSha256: $any($event.target).value.trim() })" [attr.aria-invalid]="badHash()" /></label>
          @if (badHash()) { <p class="t-error">{{ t.l('A SHA-256 has 64 characters (0–9, a–f).', 'Eine SHA-256 hat 64 Zeichen (0–9, a–f).') }}</p> }
        </section>
        <footer class="t-sendbar"><small class="t-error" role="alert">{{ a.error() }}</small><a class="t-btn t-second" routerLink="/test/admin/images">{{ t.l('Cancel', 'Abbrechen') }}</a><button type="submit" class="t-btn t-primary" [disabled]="!ready() || busy()">{{ busy() ? t.l('Saving …', 'Speichern …') : t.l('Save', 'Speichern') }}</button></footer>
      </form> }
    </main>`,
})
export class AdminImageEdit {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly router = inject(Router);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  readonly old = this.a.s().images.find(x => x.id === this.id);
  readonly missing = !!this.id && !this.old;
  readonly broken = signal(false); readonly busy = signal(false);
  readonly x = signal<Image>(this.old ?? { id: this.a.newId(), name: '', description: '', icon: '', urls: [], extractSize: 0, extractSha256: '', imageDownloadSize: 0, isEnabled: true,
    releaseDate: new Date().toISOString().slice(0, 10), redirectsCount: 0, categoryId: '', imagesLists: [] });
  readonly badHash = computed(() => !!this.x().extractSha256 && !/^[0-9a-f]{64}$/i.test(this.x().extractSha256));
  readonly ready = computed(() => !!this.x().name.trim() && !!this.x().description.trim() && !this.badHash());
  patch(p: Partial<Image>): void { this.x.update(x => ({ ...x, ...p })); }
  /** With addresses there is always exactly one that is used first. */
  private urls(urls: ImageUrl[]): void { this.patch({ urls: urls.some(u => u.isDefault) ? urls : urls.map((u, i) => ({ ...u, isDefault: i === 0 })) }); }
  first(i: number): void { this.urls(this.x().urls.map((u, n) => ({ ...u, isDefault: n === i }))); }
  url(i: number, url: string): void { if (!url) { this.drop(i); return; } this.urls(this.x().urls.map((u, n) => n === i ? { ...u, url, isAvailable: u.url === url ? u.isAvailable : null } : u)); }
  drop(i: number): void { this.urls(this.x().urls.filter((_, n) => n !== i)); }
  more(input: HTMLInputElement): void { const url = input.value.trim(); if (!url) return; this.urls([...this.x().urls, { url, isDefault: false, isAvailable: null }]); input.value = ''; }
  toggle(id: string): void { const l = this.x().imagesLists; this.patch({ imagesLists: l.includes(id) ? l.filter(y => y !== id) : [...l, id] }); }
  async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.ready() || this.busy()) return;
    this.busy.set(true);
    const ok = await this.a.saveImage({ ...this.x(), name: this.x().name.trim() });
    this.busy.set(false);
    if (ok) this.router.navigate(['/test/admin/images']);
  }
}
