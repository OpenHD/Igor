import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { AppInfo, AppPlatform, OS, ReleaseStore, osIcon, productOf } from './release-store';

/**
 * Apps released through Igor next to the images, e.g. the ImageWriter or QOpenHD: each with its platforms.
 * Adding one needs no change to Igor: CI publishes with --product <slug>, the app asks /api/apps/<slug> for updates.
 */
@Component({
  selector: 'app-admin-apps',
  imports: [AdminMe, RouterLink],
  template: `
    <main>
      <header class="t-head"><app-admin-me />
        <button type="button" class="t-btn t-primary" (click)="edit.set(blank())"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New app', 'Neue App') }}</button></header>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Name', 'Name') }}<input [value]="e.name" (input)="patch({ name: $any($event.target).value })" placeholder="QOpenHD" required /></label>
          <label>{{ t.l('Short name for CI and the app', 'Kurzname für CI und App') }}<input class="a-mono" [value]="e.slug" (input)="patch({ slug: $any($event.target).value.trim() })" placeholder="qopenhd" pattern="[a-z0-9][a-z0-9-]*" required /></label>
          <label>{{ t.l('GitHub repository (texts from merged pull requests, builds)', 'GitHub-Repository (Texte aus gemergten Pull Requests, Builds)') }}<input class="a-mono" [value]="e.repo" (input)="patch({ repo: $any($event.target).value.trim() })" placeholder="OpenHD/QOpenHD" /></label>
          <label>{{ t.l('Description', 'Beschreibung') }}<input [value]="e.description" (input)="patch({ description: $any($event.target).value })" /></label>
          <label>{{ t.l('Icon (Bootstrap icon name)', 'Icon (Name eines Bootstrap-Icons)') }}<span class="a-row"><i class="bi {{ e.icon || 'bi-app' }}" aria-hidden="true"></i><input class="a-mono" [value]="e.icon" (input)="patch({ icon: $any($event.target).value.trim() })" placeholder="bi-display" /></span></label>
          <label>{{ t.l('Order', 'Reihenfolge') }}<input type="number" [value]="e.position" (input)="patch({ position: +$any($event.target).value })" /></label>
          <fieldset class="a-platforms"><legend>{{ t.l('Platforms', 'Plattformen') }}</legend>
            @for (p of e.platforms; track $index; let i = $index) {
              <div class="a-platform">
                <label>{{ t.l('Name', 'Name') }}<input [value]="p.label" (input)="patchPlatform(i, { label: $any($event.target).value })" placeholder="Windows" required /></label>
                <label>{{ t.l('Short name', 'Kurzname') }}<input class="a-mono" [value]="p.slug" (input)="patchPlatform(i, { slug: $any($event.target).value.trim() })" [placeholder]="(e.slug || 'app') + '-windows'" pattern="[a-z0-9][a-z0-9-]*" required /></label>
                <label>{{ t.l('System', 'System') }}<select (change)="patchPlatform(i, { os: $any($event.target).value })">@for (o of os; track o.id) { <option [value]="o.id" [selected]="o.id === p.os">{{ o.label }}</option> }</select></label>
                <label>{{ t.l('Architecture', 'Architektur') }}<input class="a-mono" [value]="p.arch" (input)="patchPlatform(i, { arch: $any($event.target).value.trim() })" placeholder="x64" /></label>
                <button type="button" class="t-btn t-danger" [disabled]="used(p.slug)" [attr.aria-label]="t.l('Remove platform', 'Plattform entfernen') + ': ' + (p.label || p.slug)" (click)="dropPlatform(i)"><i class="bi bi-trash" aria-hidden="true"></i></button>
              </div>
            }
            <button type="button" class="t-btn t-second" (click)="addPlatform()"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('Platform', 'Plattform') }}</button>
          </fieldset>
          <p class="t-quiet">{{ t.l('CI publishes an installer with --product and the short name of the app, and --device with the short name of its platform. The app asks Igor for updates with these names. Short names stay once releases or files use them.',
            'Die CI veröffentlicht einen Installer mit --product und dem Kurznamen der App und mit --device und dem Kurznamen der Plattform. Mit diesen Namen fragt die App Igor nach Updates. Kurznamen bleiben, sobald Releases oder Dateien sie benutzen.') }}</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (r.error()) { <p class="t-error" role="alert">{{ r.error() }}</p> }
      <ul class="a-list">
        @for (a of r.apps(); track a.slug) {
          <li><a class="a-name" [routerLink]="['/test/admin/releases']" [queryParams]="{ product: a.slug }"><i class="bi {{ a.icon || 'bi-app' }}" aria-hidden="true"></i><span><strong>{{ a.name }}</strong>
            <small><span class="a-mono">{{ a.slug }}</span>@if (a.repo) { · {{ a.repo }} } · @for (p of a.platforms; track p.slug) { <i class="bi {{ icon(p) }}" [attr.title]="p.label" aria-hidden="true"></i> } {{ a.platforms.length }} {{ t.l('platforms', 'Plattformen') }}</small></span></a>
            <span class="a-stats">{{ releases(a) }} {{ t.l('releases', 'Releases') }}</span>
            <span class="a-row"><a class="t-icon" [href]="'/apps/' + a.slug" target="_blank" rel="noopener" [attr.aria-label]="t.l('Download page', 'Download-Seite') + ': ' + a.name"><i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>
              <button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + a.name" (click)="edit.set(copy(a))"><i class="bi bi-pencil" aria-hidden="true"></i></button>
              <button type="button" class="t-btn t-danger" [disabled]="releases(a) > 0" [attr.aria-label]="(sure() === a.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + a.name" (click)="remove(a)">@if (sure() === a.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span></li>
        } @empty { <li class="t-quiet">{{ t.l('No apps yet.', 'Noch keine Apps.') }}</li> }
      </ul>
    </main>`,
  styles: [`
    .a-platforms { display: grid; gap: .6rem; border: 1px solid var(--line); border-radius: 8px; padding: .6rem; }
    .a-platform { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)) auto; gap: .5rem; align-items: end; padding-bottom: .6rem; border-bottom: 1px solid var(--line); }
  `],
})
export class AdminApps {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore);
  readonly os = OS;
  readonly edit = signal<AppInfo | null>(null);
  readonly sure = signal<string | null>(null);
  private readonly files = computed(() => new Set(this.r.releases().flatMap(x => x.files.filter(f => !f.trashed).map(f => f.device))));
  constructor() { void this.r.load(); }

  blank(): AppInfo { return { slug: '', name: '', repo: '', description: '', icon: '', position: (Math.max(0, ...this.r.apps().map(a => a.position)) + 10), platforms: [] }; }
  copy(a: AppInfo): AppInfo { return { ...a, platforms: a.platforms.map(p => ({ ...p })) }; }
  icon(p: AppPlatform): string { return osIcon(p.os); }
  used(slug: string): boolean { return this.files().has(slug); }
  releases(a: AppInfo): number { return this.r.releases().filter(x => productOf(x) === a.slug).length; }
  patch(p: Partial<AppInfo>): void { this.edit.update(e => e && { ...e, ...p }); }
  patchPlatform(i: number, p: Partial<AppPlatform>): void { this.edit.update(e => e && { ...e, platforms: e.platforms.map((x, j) => j === i ? { ...x, ...p } : x) }); }
  addPlatform(): void {
    this.edit.update(e => e && { ...e, platforms: [...e.platforms, { slug: '', label: '', os: 'windows', arch: '', position: (e.platforms.length + 1) * 10 }] });
  }
  dropPlatform(i: number): void { this.edit.update(e => e && { ...e, platforms: e.platforms.filter((_, j) => j !== i) }); }

  async save(event: Event): Promise<void> {
    event.preventDefault();
    const e = this.edit(); if (!e) return;
    // Only the draft that was saved closes; one opened meanwhile stays
    if (await this.r.saveApp(e) && this.edit() === e) this.edit.set(null);
  }
  async remove(a: AppInfo): Promise<void> {
    if (this.sure() !== a.id) { this.sure.set(a.id ?? null); return; }
    this.sure.set(null);
    await this.r.removeApp(a.id!);
  }
}
