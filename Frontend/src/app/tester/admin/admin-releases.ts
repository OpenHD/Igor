import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { AdminStore } from './admin-store';

type Channel = 'NIGHTLY' | 'TESTING' | 'RELEASE';
interface Release {
  id: string; version: string; channel: Channel; status: 'DRAFT' | 'PUBLISHED'; commit?: string; buildUrl?: string;
  createdBy: string; createdAt: string; publishedAt?: string; files: { id: string; filename: string; size: number }[];
}
interface CiToken { id: string; name: string; channels: Channel[]; createdAt: string; lastUsedAt?: string; token?: string; }

/** Invented, for the demo. */
const EXAMPLE = {
  releases: [
    { id: 'r1', version: '2.6.5-nightly.20261209', channel: 'NIGHTLY', status: 'PUBLISHED', commit: 'a1b2c3d4e5f6', createdBy: 'ImageBuilder', createdAt: '2026-12-09T03:12:00Z', files: [{ id: 'f1', filename: 'openhd-pi4.img.xz', size: 1_900_000_000 }] },
    { id: 'r2', version: '2.6.5-rc1', channel: 'TESTING', status: 'PUBLISHED', commit: '0f9e8d7c6b5a', createdBy: 'ImageBuilder', createdAt: '2026-12-05T18:40:00Z', files: [{ id: 'f2', filename: 'openhd-pi4.img.xz', size: 1_900_000_000 }, { id: 'f3', filename: 'openhd-x20.img.xz', size: 1_200_000_000 }] },
    { id: 'r3', version: '2.6.6-nightly.20261209', channel: 'NIGHTLY', status: 'DRAFT', createdBy: 'ImageBuilder', createdAt: '2026-12-09T04:02:00Z', files: [] },
  ] as Release[],
  tokens: [{ id: 't1', name: 'ImageBuilder', channels: ['NIGHTLY', 'TESTING'], createdAt: '2026-12-01T10:00:00Z', lastUsedAt: '2026-12-09T04:02:00Z' }] as CiToken[],
};

/** Versions published by CI, and the tokens CI needs for it. */
@Component({
  selector: 'app-admin-releases',
  imports: [AdminMe, DatePipe],
  template: `
    <main>
      <header class="t-head"><app-admin-me /></header>
      @if (error()) { <p class="t-error" role="alert">{{ error() }}</p> }
      <ul class="a-list a-releases">
        @for (r of releases(); track r.id) {
          <li>
            <span class="a-name"><i class="bi bi-box-seam" aria-hidden="true"></i><span><strong>{{ r.version }}@if (r.status === 'DRAFT') { <span class="t-tag a-draft"> {{ t.l('not published', 'nicht veröffentlicht') }}</span> }</strong>
              <small>{{ r.createdAt | date: 'yyyy-MM-dd HH:mm' }} · {{ r.createdBy }}@if (r.commit) { · <span class="a-mono">{{ r.commit.slice(0, 8) }}</span> }@if (r.buildUrl) { · <a [href]="r.buildUrl" target="_blank" rel="noopener">Build</a> }</small>
              @for (f of r.files; track f.id) { <small>{{ f.filename }} ({{ size(f.size) }})</small> }</span></span>
            @if (r.status === 'PUBLISHED') {
              <select [attr.aria-label]="t.l('Channel', 'Kanal') + ': ' + r.version" (change)="ask(r, $any($event.target))">
                @for (c of channels; track c) { <option [value]="c" [selected]="c === r.channel">{{ label(c) }}</option> }</select>
            } @else { <span class="a-stats">{{ label(r.channel) }}</span> }
            <button type="button" class="t-btn t-danger" [attr.aria-label]="(sure() === r.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + r.version" (click)="remove(r)">@if (sure() === r.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button>
            @if (move(); as m) { @if (m.r.id === r.id) {
              <p class="a-confirm" role="alert">{{ t.l('Move', 'Verschieben:') }} {{ r.version }} {{ t.l('from', 'von') }} {{ label(r.channel) }} {{ t.l('to', 'nach') }} {{ label(m.channel) }}?
                <button type="button" class="t-btn t-primary" (click)="promote()">{{ t.l('Yes, move', 'Ja, verschieben') }}</button><button type="button" class="t-btn t-second" (click)="cancel()">{{ t.l('Cancel', 'Abbrechen') }}</button></p>
            } }
          </li>
        } @empty { <li class="t-quiet">{{ t.l('No releases yet. A build pipeline publishes them, see ci/igor-publish.sh.', 'Noch keine Releases. Eine Build-Pipeline veröffentlicht sie, siehe ci/igor-publish.sh.') }}</li> }
      </ul>

      <section class="t-card a-tokens">
        <h2>{{ t.l('CI tokens', 'CI-Schlüssel') }}</h2>
        <p class="t-quiet">{{ t.l('A token lets a build pipeline publish, but only to the chosen channels.', 'Mit einem Schlüssel darf eine Build-Pipeline veröffentlichen, aber nur in die gewählten Kanäle.') }}</p>
        @if (created(); as c) {
          <div class="a-secret" role="status">{{ t.l('Token', 'Schlüssel') }} „{{ c.name }}“ – {{ t.l('copy it now, it is not shown again:', 'jetzt kopieren, er wird nicht noch einmal angezeigt:') }}
            <input class="a-mono" readonly [attr.aria-label]="t.l('New token', 'Neuer Schlüssel')" [value]="c.token" #secret (focus)="secret.select()" /></div>
        }
        <form class="a-tokenform" (submit)="create($event, name)">
          <input #name [placeholder]="t.l('Name, e.g. ImageBuilder', 'Name, z. B. ImageBuilder')" [attr.aria-label]="t.l('Name', 'Name')" maxlength="100" required />
          <div class="t-chips">@for (c of channels; track c) { <button type="button" class="t-pick" [attr.aria-pressed]="chosen().has(c)" (click)="toggle(c)">{{ label(c) }}</button> }</div>
          <button type="submit" class="t-btn t-primary" [disabled]="!chosen().size">{{ t.l('Create token', 'Schlüssel erstellen') }}</button>
        </form>
        <ul class="a-list">
          @for (k of tokens(); track k.id) {
            <li><span class="a-name"><i class="bi bi-key" aria-hidden="true"></i><span><strong>{{ k.name }}</strong><small>{{ names(k.channels) }} · {{ t.l('last used', 'zuletzt benutzt') }}: {{ k.lastUsedAt ? (k.lastUsedAt | date: 'yyyy-MM-dd HH:mm') : t.l('never', 'nie') }}</small></span></span>
              <button type="button" class="t-btn t-danger" [attr.aria-label]="(sure() === k.id ? t.l('Really revoke', 'Wirklich sperren') : t.l('Revoke', 'Sperren')) + ': ' + k.name" (click)="revoke(k)">{{ sure() === k.id ? t.l('Really? Pipelines using it stop working', 'Wirklich? Pipelines damit hören auf') : t.l('Revoke', 'Sperren') }}</button></li>
          } @empty { <li class="t-quiet">{{ t.l('No tokens yet.', 'Noch keine Schlüssel.') }}</li> }
        </ul>
      </section>
    </main>`,
})
export class AdminReleases {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly http = inject(HttpClient);
  private readonly api = inject(ConfigService).apiBaseUrl;
  readonly channels: Channel[] = ['NIGHTLY', 'TESTING', 'RELEASE'];
  readonly releases = signal<Release[]>([]); readonly tokens = signal<CiToken[]>([]);
  readonly created = signal<CiToken | null>(null);
  readonly chosen = signal<ReadonlySet<Channel>>(new Set<Channel>(['NIGHTLY']));
  readonly error = signal(''); readonly sure = signal('');
  readonly move = signal<{ r: Release; channel: Channel; select: HTMLSelectElement } | null>(null);
  private demo = structuredClone(EXAMPLE);
  constructor() { void this.load(); }

  label(c: Channel): string { return { NIGHTLY: 'Nightly', TESTING: this.t.l('Testing', 'Test'), RELEASE: 'Release' }[c]; }
  names(cs: Channel[]): string { return cs.map(c => this.label(c)).join(', '); }
  size(bytes: number): string { return bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} kB` : `${Math.round(bytes / 1e6)} MB`; }
  toggle(c: Channel): void { const next = new Set(this.chosen()); if (!next.delete(c)) next.add(c); this.chosen.set(next); }

  private async call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: object): Promise<T> {
    return firstValueFrom(this.http.request<T>(method, `${this.api}${path}`, { body }));
  }
  async load(): Promise<void> {
    if (!this.a.live) { this.releases.set(this.demo.releases); this.tokens.set(this.demo.tokens); return; }
    try { const [r, k] = await Promise.all([this.call<Release[]>('GET', '/releases'), this.call<CiToken[]>('GET', '/ci-tokens')]); this.releases.set(r); this.tokens.set(k); }
    catch (e) { this.fail(e); }
  }
  /** Igor first, then shown again. */
  private async act(demo: () => void, live: () => Promise<unknown>): Promise<boolean> {
    try { if (this.a.live) await live(); else demo(); this.error.set(''); await this.load(); return true; } catch (e) { this.fail(e); return false; }
  }
  async create(event: Event, name: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const value = name.value.trim(); if (!value || !this.chosen().size) return;
    let made: CiToken | undefined;
    const demo = (): void => { made = { id: `t${Date.now()}`, name: value, channels: [...this.chosen()], createdAt: new Date().toISOString(), token: 'igor_example_' + Math.random().toString(36).slice(2) }; this.demo.tokens = [...this.demo.tokens, { ...made, token: undefined }]; };
    if (await this.act(demo, async () => { made = await this.call<CiToken>('POST', '/ci-tokens', { name: value, channels: [...this.chosen()] }); })) { this.created.set(made ?? null); name.value = ''; }
  }
  async revoke(k: CiToken): Promise<void> {
    if (this.sure() !== k.id) { this.sure.set(k.id); return; }
    this.sure.set('');
    if (await this.act(() => { this.demo.tokens = this.demo.tokens.filter(x => x.id !== k.id); }, () => this.call('DELETE', `/ci-tokens/${k.id}`))) this.created.set(null);
  }
  /** Asked first: moving to Release puts it in front of everyone. */
  ask(r: Release, select: HTMLSelectElement): void {
    const m = this.move(); if (m && m.r.id !== r.id) m.select.value = m.r.channel;
    this.move.set(select.value === r.channel ? null : { r, channel: select.value as Channel, select });
  }
  cancel(): void { const m = this.move(); if (m) m.select.value = m.r.channel; this.move.set(null); }
  async promote(): Promise<void> {
    const m = this.move(); if (!m) return;
    this.move.set(null);
    const ok = await this.act(() => { this.demo.releases = this.demo.releases.map(x => x.id === m.r.id ? { ...x, channel: m.channel } : x); },
      () => this.call('POST', `/releases/${m.r.id}/promote`, { channel: m.channel }));
    if (!ok) m.select.value = m.r.channel;
  }
  async remove(r: Release): Promise<void> {
    if (this.sure() !== r.id) { this.sure.set(r.id); return; }
    this.sure.set('');
    await this.act(() => { this.demo.releases = this.demo.releases.filter(x => x.id !== r.id); }, () => this.call('DELETE', `/releases/${r.id}`));
  }
  private fail(e: unknown): void {
    const x = e as HttpErrorResponse;
    this.error.set(x.status === 403 ? this.t.l('Only admins can manage releases.', 'Nur Admins können Releases verwalten.') : x.error?.message || this.t.l('That did not work.', 'Das hat nicht geklappt.'));
  }
}
