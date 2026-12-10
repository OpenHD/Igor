import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { ConfigService } from '../services/config.service';
import { markdown } from '../tester/admin/release-store';
import { LIVE } from '../tester/tester-live';

// The same fields as /api/apps/{product}
export interface AppRelease { version: string; channel: string; title: string; notes: string; releaseDate?: string | null; }
export interface AppPlatform { slug: string; label: string; os: string; arch: string; version: string; channel: string; releaseDate?: string | null; filename: string; size: number; sha256: string; url: string; }
export interface AppFeed { product: string; name: string; page: string; channel: string; channels: string[]; latest: AppRelease; releases: AppRelease[]; platforms: AppPlatform[]; }

/** Invented, for ng serve without a backend. */
const EXAMPLE: AppFeed = {
  product: 'imagewriter', name: 'ImageWriter', page: '', channel: 'stable', channels: ['stable'],
  latest: { version: '4.2.110', channel: 'stable', title: '', notes: '## What is new\n\n- Images come from Igor\n- Updates itself', releaseDate: '2026-12-03' },
  releases: [{ version: '4.2.110', channel: 'stable', title: '', notes: '## What is new\n\n- Images come from Igor\n- Updates itself', releaseDate: '2026-12-03' }],
  platforms: [
    { slug: 'imagewriter-windows', label: 'Windows', os: 'windows', arch: 'x86', version: '4.2.110', channel: 'stable', releaseDate: '2026-12-03', filename: 'OpenHD-ImageWriter-4.2.110.exe', size: 48_000_000, sha256: 'a'.repeat(64), url: '#' },
    { slug: 'imagewriter-macos-arm64', label: 'macOS (Apple silicon)', os: 'macos', arch: 'arm64', version: '4.2.110', channel: 'stable', releaseDate: '2026-12-03', filename: 'OpenHDImageWriter-4.2.110-macOS-arm64.dmg', size: 61_000_000, sha256: 'b'.repeat(64), url: '#' },
    { slug: 'imagewriter-ubuntu-noble', label: 'Ubuntu 24.04 (.deb)', os: 'linux', arch: 'amd64', version: '4.2.110', channel: 'stable', releaseDate: '2026-12-03', filename: 'openhdimagewriter_4.2.110_amd64.deb', size: 9_000_000, sha256: 'c'.repeat(64), url: '#' },
  ],
};

const ICONS: Record<string, string> = { windows: 'bi-windows', macos: 'bi-apple', linux: 'bi-ubuntu' };

/** Download page of an app: the newest version for each platform, with what is new. Old ImageWriters send people here. */
@Component({
  selector: 'app-download',
  imports: [DecimalPipe],
  template: `
    <main class="dl">
      <header><img src="tester/logo.webp" alt="" /><div><p>OpenHD</p><h1>{{ feed()?.name ?? 'ImageWriter' }}</h1></div></header>
      @if (feed(); as f) {
        <p class="dl-lead">{{ de ? 'Neueste Version' : 'Newest version' }} <strong>{{ f.latest.version }}</strong>@if (f.latest.releaseDate) { · {{ f.latest.releaseDate }} }</p>
        <ul class="dl-list">
          @for (p of f.platforms; track p.slug) {
            <li [class.mine]="p.os === os">
              <a [href]="p.url"><i class="bi {{ icon(p) }}" aria-hidden="true"></i>
                <span><strong>{{ p.label }}</strong><small>{{ p.filename }} · {{ p.size / 1e6 | number: '1.0-0' }} MB@if (p.version !== f.latest.version) { · {{ p.version }} }</small></span>
                <i class="bi bi-download" aria-hidden="true"></i></a>
              <details><summary>SHA-256</summary><code>{{ p.sha256 }}</code></details>
            </li>
          }
        </ul>
        <p class="dl-hint">{{ de ? 'Der ImageWriter sucht beim Start selbst nach neuen Versionen. Unter Linux mit .deb: herunterladen und mit dem Paketmanager öffnen.'
          : 'The ImageWriter looks for new versions by itself when it starts. On Linux with .deb: download and open it with your package manager.' }}</p>
        @for (r of f.releases; track r.version) {
          @if (r.notes.trim()) { <section class="dl-notes"><h2>{{ r.version }}@if (r.title) { – {{ r.title }} }</h2><div [innerHTML]="html(r.notes)"></div></section> }
        }
      } @else if (failed()) { <p class="dl-lead">{{ de ? 'Noch keine Version veröffentlicht.' : 'No version has been released yet.' }}</p> }
      @else { <p class="dl-lead">…</p> }
    </main>`,
  styles: [`
    :host { display: block; min-height: 100vh; background: #050d14; color: #dce8ef; font-family: system-ui, sans-serif; }
    .dl { max-width: 44rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
    header { display: flex; align-items: center; gap: 1rem; img { width: 3rem; height: 3rem; } p { margin: 0; color: #8fa6b4; } h1 { margin: 0; font-size: 1.8rem; } }
    .dl-lead { margin: 1.5rem 0 1rem; font-size: 1.1rem; }
    .dl-list { list-style: none; margin: 0; padding: 0; display: grid; gap: .6rem; }
    .dl-list li { background: #08141e; border: 1px solid #1d3442; border-radius: 10px; }
    .dl-list li.mine { border-color: #5fd4ff; box-shadow: 0 0 0 1px #5fd4ff55; }
    .dl-list a { display: flex; align-items: center; gap: 1rem; padding: .9rem 1rem; color: inherit; text-decoration: none; min-height: 3rem;
      > i { font-size: 1.6rem; color: #5fd4ff; } > i:last-child { margin-left: auto; font-size: 1.2rem; }
      span { display: flex; flex-direction: column; min-width: 0; } small { color: #8fa6b4; overflow-wrap: anywhere; } &:hover { background: #ffffff0a; } }
    details { padding: 0 1rem .7rem; color: #8fa6b4; font-size: .8rem; code { display: block; overflow-wrap: anywhere; } }
    .dl-hint { color: #8fa6b4; margin: 1rem 0 2rem; }
    .dl-notes { border-top: 1px solid #1d3442; padding-top: .5rem; h2 { font-size: 1.15rem; } }
  `],
})
export class AppDownload {
  private readonly http = inject(HttpClient);
  private readonly api = inject(ConfigService).apiBaseUrl;
  readonly feed = signal<AppFeed | null>(null);
  readonly failed = signal(false);
  readonly de = typeof navigator !== 'undefined' && navigator.language?.startsWith('de');
  /** The visitor's system is marked */
  readonly os = typeof navigator === 'undefined' ? '' : /Windows/.test(navigator.userAgent) ? 'windows' : /Mac/.test(navigator.userAgent) ? 'macos' : /Linux/.test(navigator.userAgent) ? 'linux' : '';
  private readonly product = toSignal(inject(ActivatedRoute).paramMap.pipe(map(p => p.get('product') ?? 'imagewriter')), { initialValue: 'imagewriter' });
  readonly html = (text: string) => markdown(text);

  constructor() { void this.load(); }
  private async load(): Promise<void> {
    try { this.feed.set(await firstValueFrom(this.http.get<AppFeed>(`${this.api}/apps/${encodeURIComponent(this.product())}`))); }
    catch { if (!LIVE) this.feed.set(EXAMPLE); else this.failed.set(true); }
  }
  icon(p: AppPlatform): string { return ICONS[p.os] ?? 'bi-box'; }
}
