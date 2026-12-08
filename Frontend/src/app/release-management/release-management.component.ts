import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, afterNextRender, inject, signal } from '@angular/core';
import { ConfigService } from '../services/config.service';

type Channel = 'NIGHTLY' | 'TESTING' | 'RELEASE';
interface Release {
  id: string; version: string; channel: Channel; status: 'DRAFT' | 'PUBLISHED'; commit?: string; buildUrl?: string;
  createdBy: string; createdAt: string; publishedAt?: string; files: { id: string; filename: string; size: number }[];
}
interface CiToken { id: string; name: string; channels: Channel[]; createdAt: string; lastUsedAt?: string; token?: string; }

/** Versions published by CI, and the tokens CI needs for it. */
@Component({
  selector: 'app-release-management',
  imports: [DatePipe],
  template: `
    <div class="page-container">
      <div class="page-header"><h1><i class="bi bi-rocket-takeoff me-3"></i>Releases</h1></div>

      @if (error()) {
        <div class="alert alert-danger" role="alert">{{ error() }}</div>
      }

      <div class="modern-card mb-4">
        <div class="table-responsive">
          <table class="table align-middle mb-0">
            <thead><tr><th>Version</th><th>Channel</th><th>Files</th><th>Created</th><th>Actions</th></tr></thead>
            <tbody>
              @for (r of releases(); track r.id) {
                <tr>
                  <td>
                    <strong>{{ r.version }}</strong>
                    @if (r.status === 'DRAFT') { <span class="badge text-bg-warning ms-2">not published</span> }
                    <div class="small">
                      {{ r.createdBy }}
                      @if (r.commit) { · {{ r.commit.slice(0, 8) }} }
                      @if (r.buildUrl) { · <a [href]="r.buildUrl" target="_blank" rel="noopener">build</a> }
                    </div>
                  </td>
                  <td>
                    @if (r.status === 'PUBLISHED') {
                      <select class="form-select form-select-sm" [attr.aria-label]="'Channel of ' + r.version" (change)="promote(r, $event)">
                        @for (c of channels; track c) { <option [value]="c" [selected]="c === r.channel">{{ label(c) }}</option> }
                      </select>
                    } @else { {{ label(r.channel) }} }
                  </td>
                  <td>@for (f of r.files; track f.id) { <div class="small">{{ f.filename }} ({{ size(f.size) }})</div> }</td>
                  <td>{{ r.createdAt | date: 'yyyy-MM-dd HH:mm' }}</td>
                  <td><button type="button" class="btn btn-sm btn-outline-danger" (click)="remove(r)">Delete</button></td>
                </tr>
              } @empty {
                <tr><td colspan="5">No releases yet. A build pipeline publishes them, see ci/igor-publish.sh.</td></tr>
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="modern-card">
        <h3>CI tokens</h3>
        <p>A token lets a build pipeline publish, but only to the chosen channels.</p>
        @if (created(); as t) {
          <div class="alert alert-success">
            Token “{{ t.name }}” – copy it now, it is not shown again:
            <input class="form-control mt-2" readonly aria-label="New token" [value]="t.token" #secret (focus)="secret.select()">
          </div>
        }
        <form class="d-flex flex-wrap gap-3 align-items-center mb-3" (submit)="create($event, name)">
          <input class="form-control w-auto" placeholder="Name, e.g. ImageBuilder" aria-label="Name" maxlength="100" required #name>
          @for (c of channels; track c) {
            <label class="form-check-label">
              <input type="checkbox" class="form-check-input me-1" [checked]="chosen().has(c)" (change)="toggle(c)">{{ label(c) }}
            </label>
          }
          <button class="btn-primary-modern" [disabled]="!chosen().size">Create token</button>
        </form>
        <div class="table-responsive">
          <table class="table align-middle mb-0">
            <thead><tr><th>Name</th><th>Channels</th><th>Last used</th><th>Actions</th></tr></thead>
            <tbody>
              @for (t of tokens(); track t.id) {
                <tr>
                  <td>{{ t.name }}</td>
                  <td>@for (c of t.channels; track c) { <span class="badge text-bg-secondary me-1">{{ label(c) }}</span> }</td>
                  <td>{{ t.lastUsedAt ? (t.lastUsedAt | date: 'yyyy-MM-dd HH:mm') : 'never' }}</td>
                  <td><button type="button" class="btn btn-sm btn-outline-danger" (click)="revoke(t)">Revoke</button></td>
                </tr>
              } @empty { <tr><td colspan="4">No tokens yet.</td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `
})
export class ReleaseManagementComponent {
  private http = inject(HttpClient);
  private api = inject(ConfigService).apiBaseUrl;

  readonly channels: Channel[] = ['NIGHTLY', 'TESTING', 'RELEASE'];
  releases = signal<Release[]>([]);
  tokens = signal<CiToken[]>([]);
  created = signal<CiToken | null>(null);
  chosen = signal<ReadonlySet<Channel>>(new Set<Channel>(['NIGHTLY']));
  error = signal('');

  constructor() {
    afterNextRender(() => this.load());
  }

  label(c: Channel) {
    return { NIGHTLY: 'Nightly', TESTING: 'Testing', RELEASE: 'Release' }[c];
  }

  size(bytes: number) {
    return bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} kB` : `${Math.round(bytes / 1e6)} MB`;
  }

  toggle(c: Channel) {
    const next = new Set(this.chosen());
    if (!next.delete(c)) next.add(c);
    this.chosen.set(next);
  }

  load() {
    this.http.get<Release[]>(`${this.api}/releases`).subscribe({ next: r => this.releases.set(r), error: this.fail });
    this.http.get<CiToken[]>(`${this.api}/ci-tokens`).subscribe({ next: t => this.tokens.set(t), error: this.fail });
  }

  create(event: Event, name: HTMLInputElement) {
    event.preventDefault();
    this.http.post<CiToken>(`${this.api}/ci-tokens`, { name: name.value, channels: [...this.chosen()] }).subscribe({
      next: t => { this.created.set(t); name.value = ''; this.done(); },
      error: this.fail
    });
  }

  revoke(t: CiToken) {
    if (confirm(`Revoke the token “${t.name}”? Pipelines using it can no longer publish.`)) {
      this.http.delete(`${this.api}/ci-tokens/${t.id}`).subscribe({ next: () => { this.created.set(null); this.done(); }, error: this.fail });
    }
  }

  promote(r: Release, event: Event) {
    const select = event.target as HTMLSelectElement;
    const channel = select.value as Channel;
    if (!confirm(`Move ${r.version} from ${this.label(r.channel)} to ${this.label(channel)}?`)) {
      select.value = r.channel;
      return;
    }
    this.http.post(`${this.api}/releases/${r.id}/promote`, { channel }).subscribe({
      next: () => this.done(),
      error: e => { select.value = r.channel; this.fail(e); }
    });
  }

  remove(r: Release) {
    if (confirm(`Delete ${r.version} and its files for good?`)) {
      this.http.delete(`${this.api}/releases/${r.id}`).subscribe({ next: () => this.done(), error: this.fail });
    }
  }

  private done() {
    this.error.set('');
    this.load();
  }

  private fail = (e: HttpErrorResponse) =>
    this.error.set(e.status === 403 ? 'Only admins can manage releases.' : e.error?.message || 'That did not work.');
}
