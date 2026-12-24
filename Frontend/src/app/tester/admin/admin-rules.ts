import { Component, inject, signal } from '@angular/core';
import { TesterStore } from '../tester-store';
import { RetentionNav } from './releases-nav';
import { CHANNELS, CatalogStore, Channel, Planned, Rule } from './catalog-store';

type Draft = Omit<Rule, 'id'> & { id: string | null };

/** How long files stay: per channel, optionally per device. What is too old goes into the trash every night. */
@Component({
  selector: 'app-admin-rules',
  imports: [RetentionNav],
  template: `
    <main>
      <app-retention-nav view="files" />
      <header class="t-head"><span></span>
        <button type="button" class="t-btn t-primary" (click)="edit.set({ id: null, channel: 'NIGHTLY', device: null, keepCount: 3, keepDays: 30, enabled: true })"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New rule', 'Neue Regel') }}</button></header>
      <p class="t-quiet">{{ t.l('Per device, the newest files stay, and all that are younger than the given days. Pinned files always stay. A channel without a rule keeps everything.', 'Je Gerät bleiben die neuesten Dateien und alle, die jünger als die angegebenen Tage sind. Angeheftete Dateien bleiben immer. Ein Kanal ohne Regel behält alles.') }}</p>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Channel', 'Kanal') }}<select (change)="patch({ channel: $any($event.target).value })">@for (ch of channels; track ch) { <option [value]="ch" [selected]="ch === e.channel">{{ label(ch) }}</option> }</select></label>
          <label>{{ t.l('Device', 'Gerät') }}<select (change)="patch({ device: $any($event.target).value || null })"><option value="">{{ t.l('All without a rule of their own', 'Alle ohne eigene Regel') }}</option>
            @for (d of c.devices(); track d.id) { <option [value]="d.slug" [selected]="d.slug === e.device">{{ d.manufacturerName }} – {{ d.name }}</option> }</select></label>
          <label>{{ t.l('Keep the newest', 'Die neuesten behalten') }}<input type="number" min="1" [value]="e.keepCount" (input)="patch({ keepCount: +$any($event.target).value })" /></label>
          <label>{{ t.l('Keep all younger than (days)', 'Alle jünger als (Tage) behalten') }}<input type="number" min="0" [value]="e.keepDays" (input)="patch({ keepDays: +$any($event.target).value })" /></label>
          <label class="a-switch"><input type="checkbox" role="switch" [checked]="e.enabled" (change)="patch({ enabled: $any($event.target).checked })" /> {{ t.l('Active', 'Aktiv') }}</label>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (c.error()) { <p class="t-error" role="alert">{{ c.error() }}</p> }
      <ul class="a-list">
        @for (r of c.rules(); track r.id) {
          <li [class.off]="!r.enabled"><span class="a-name"><i class="bi bi-hourglass-split" aria-hidden="true"></i><span><strong>{{ label(r.channel) }} · {{ device(r.device) }}</strong>
            <small>{{ t.l('keeps the newest', 'behält die neuesten') }} {{ r.keepCount }}, {{ t.l('and all younger than', 'und alle jünger als') }} {{ r.keepDays }} {{ t.l('days', 'Tage') }}@if (!r.enabled) { · {{ t.l('off', 'aus') }} }</small></span></span>
            <span class="a-row"><button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten')" (click)="edit.set({ ...r })"><i class="bi bi-pencil" aria-hidden="true"></i></button>
              <button type="button" class="t-btn t-danger" (click)="remove(r)">@if (sure() === r.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span></li>
        } @empty { <li class="t-quiet">{{ t.l('No rules: everything stays.', 'Keine Regeln: alles bleibt.') }}</li> }
      </ul>

      <section class="t-card a-group a-plan">
        <h2>{{ t.l('Tonight into the trash', 'Heute Nacht in den Papierkorb') }}</h2>
        <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="look()"><i class="bi bi-eye" aria-hidden="true"></i> {{ t.l('Show', 'Anzeigen') }}</button>
          @if (plan()?.length) { <button type="button" class="t-btn t-danger" (click)="apply()">{{ sure() === 'apply' ? t.l('Really? Now into the trash', 'Wirklich? Jetzt in den Papierkorb') : t.l('Now', 'Jetzt schon') }}</button> }</div>
        @if (plan(); as p) {
          <ul class="a-list">@for (x of p; track x.fileId) { <li><span class="a-name"><i class="bi bi-trash" aria-hidden="true"></i><span><strong>{{ x.version }}</strong><small>{{ label(x.channel) }} · {{ device(x.device) }} · <span class="a-mono">{{ x.filename }}</span></small></span></span></li> }
            @empty { <li class="t-quiet">{{ t.l('Nothing.', 'Nichts.') }}</li> }</ul>
        }
        @if (done() !== null) { <p class="t-quiet" role="status">{{ done() }} {{ t.l('files are in the trash now.', 'Dateien sind jetzt im Papierkorb.') }}</p> }
      </section>
    </main>`,
})
export class AdminRules {
  readonly t = inject(TesterStore); readonly c = inject(CatalogStore);
  readonly channels = CHANNELS;
  readonly edit = signal<Draft | null>(null); readonly sure = signal('');
  readonly plan = signal<Planned[] | null>(null); readonly done = signal<number | null>(null);
  constructor() { void this.c.load(); }
  label(c: Channel): string { return { NIGHTLY: 'Nightly', TESTING: this.t.l('Testing', 'Test'), RELEASE: 'Release' }[c]; }
  device(slug: string | null): string {
    if (!slug) return this.t.l('all devices', 'alle Geräte');
    const d = this.c.deviceBySlug().get(slug); return d ? `${d.manufacturerName} – ${d.name}` : slug;
  }
  patch(p: Partial<Draft>): void { this.edit.update(e => e && { ...e, ...p }); }
  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.edit(); if (!e) return;
    const { id, ...rule } = e;
    if (await this.c.saveRule(id, rule)) { this.edit.set(null); this.plan.set(null); }
  }
  async remove(r: Rule): Promise<void> { if (this.sure() !== r.id) { this.sure.set(r.id); return; } this.sure.set(''); await this.c.removeRule(r.id); this.plan.set(null); }
  async look(): Promise<void> { this.done.set(null); this.plan.set(await this.c.plan()); }
  async apply(): Promise<void> {
    if (this.sure() !== 'apply') { this.sure.set('apply'); return; }
    this.sure.set(''); this.done.set(await this.c.apply()); this.plan.set(null);
  }
}
