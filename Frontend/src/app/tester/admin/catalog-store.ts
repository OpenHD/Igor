import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { LIVE } from '../tester-live';
import { TesterStore } from '../tester-store';

// The same fields as Igor's REST answers (catalog, devices, storage, rules).
export type Channel = 'NIGHTLY' | 'TESTING' | 'RELEASE';
export type Role = 'PRIMARY' | 'MIRROR' | 'SOURCE';
export type FileState = 'UPLOADING' | 'CHECKING' | 'READY' | 'FAILED';
export interface Copy { locationId: string; location: string; role: Role; state: 'OK' | 'FAILED'; message?: string | null; checkedAt: string; }
export interface Entry {
  id: string; releaseId: string; version: string; channel: Channel; releaseStatus: 'DRAFT' | 'PUBLISHED' | 'DELETED'; filename: string; name: string;
  description: string; device: string | null; category: string; kind: 'IMAGE' | 'UPDATE' | 'APP'; state: FileState; message?: string | null; size: number;
  sha256: string; extractSize: number; extractSha256: string; pinned: boolean; trashedAt?: string | null; createdAt?: string | null;
  publishedAt?: string | null; downloads: number; createdBy: string; commit?: string | null; buildUrl?: string | null; copies: Copy[];
  product?: string;
}
export interface Manufacturer { id: string; slug: string; name: string; description: string; icon: string; position: number; }
/** Icons the ImageWriter has built in; copies in /manufacturers */
export const MAKER_ICONS = ['openhd', 'raspberrypi', 'radxa', 'luckfox', 'orangepi', 'orqa', 'uxv', 'x86', 'more'];
export interface Device { id: string; slug: string; name: string; manufacturer: string; manufacturerName: string; description: string; icon: string; position: number; }
export interface Storage {
  id: string; name: string; endpoint: string; uploadEndpoint: string; region: string; bucket: string; prefix: string; publicUrl: string;
  accessKey: string; role: Role; enabled: boolean; secretReadable: boolean;
}
export type StorageInput = Omit<Storage, 'id' | 'secretReadable'> & { secretKey: string };
export interface Rule { id: string; channel: Channel; device: string | null; keepCount: number; keepDays: number; enabled: boolean; }
export interface Planned { fileId: string; version: string; channel: Channel; device: string | null; filename: string; ruleId: string; }
export interface SourceObject { key: string; size: number; modified: string; taken: boolean; }
export interface FileInput { version: string; channel: Channel; device: string | null; kind: 'IMAGE' | 'UPDATE'; name: string; description: string; releaseDate?: string | null; }
export interface Progress { name: string; done: number; total: number; error?: string; }

export const CHANNELS: Channel[] = ['RELEASE', 'TESTING', 'NIGHTLY'];

/** The demo release a version belongs to, as the releases page knows it */
const DEMO_RELEASES = new Map([['2.6.4', 'r5'], ['3.0.0', 'r1'], ['3.0.0-dev.20261209', 'r3']]);
const demoRelease = (version: string): string => DEMO_RELEASES.get(version) ?? 'r-' + version;

/** Invented, for the demo. */
function example(): { entries: Entry[]; devices: Device[]; makers: Manufacturer[]; storage: Storage[]; rules: Rule[]; objects: SourceObject[] } {
  const m = (slug: string, name: string, icon: string, description: string, position: number): Manufacturer => ({ id: 'm-' + slug, slug, name, icon, description, position });
  const d = (slug: string, name: string, manufacturer: string, manufacturerName: string, position: number): Device =>
    ({ id: 'd-' + slug, slug, name, manufacturer, manufacturerName, description: '', icon: '', position });
  const copy = (location: string, role: Role, state: 'OK' | 'FAILED' = 'OK'): Copy =>
    ({ locationId: 's-' + location, location, role, state, message: state === 'FAILED' ? 'Connection refused' : null, checkedAt: '2026-12-09T03:40:00Z' });
  const e = (id: string, version: string, channel: Channel, device: string, filename: string, downloads: number, more: Partial<Entry> = {}): Entry => ({
    id, releaseId: demoRelease(version), version, channel, releaseStatus: 'PUBLISHED', filename, name: `OpenHD ${version}`, description: '', device, category: device,
    kind: 'IMAGE', state: 'READY', size: 1_900_000_000, sha256: 'a'.repeat(64), extractSize: 7_800_000_000, extractSha256: 'b'.repeat(64), pinned: false,
    createdAt: '2026-12-01T10:00:00Z', publishedAt: '2026-12-01T10:00:00Z', downloads, createdBy: 'ImageBuilder', copies: [copy('Igor', 'PRIMARY'), copy('Theater', 'MIRROR')], ...more });
  return {
    makers: [m('openhd', 'OpenHD Hardware', 'openhd', 'X20 and X21', 10), m('raspberry-pi', 'Raspberry Pi', 'raspberrypi', 'Pi 2–5 and Compute Modules', 20), m('radxa', 'Radxa', 'radxa', 'ROCK 3, ROCK 5, CM3, Cubie A7 and ZERO 3W', 30)],
    devices: [d('x20', 'X20', 'openhd', 'OpenHD Hardware', 10), d('raspberry-pi-2-4', 'Raspberry Pi 2–4', 'raspberry-pi', 'Raspberry Pi', 30), d('raspberry-pi-5', 'Raspberry Pi 5', 'raspberry-pi', 'Raspberry Pi', 60), d('zero3w', 'ZERO 3W', 'radxa', 'Radxa', 160)],
    entries: [
      e('f1', '2.6.4', 'RELEASE', 'raspberry-pi-2-4', 'OpenHD-image-pi-2.6.4.img.xz', 1204, { pinned: true }),
      e('f2', '2.6.4', 'RELEASE', 'x20', 'OpenHD-image-x20-2.6.4.img.xz', 771),
      e('f3', '2.7.0-rc1', 'TESTING', 'raspberry-pi-5', 'OpenHD-image-pi5-2.7.0-rc1.img.xz', 63, { copies: [copy('Igor', 'PRIMARY'), copy('Theater', 'MIRROR', 'FAILED')] }),
      e('f4', '2.7.0-nightly.20261209', 'NIGHTLY', 'zero3w', 'OpenHD-image-zero3w-20261209.img.xz', 4, { createdAt: '2026-12-09T03:10:00Z', publishedAt: '2026-12-09T03:12:00Z' }),
      e('f5', '2.7.0-nightly.20261201', 'NIGHTLY', 'zero3w', 'OpenHD-image-zero3w-20261201.img.xz', 9, { trashedAt: '2026-12-08T03:30:00Z', publishedAt: '2026-12-01T03:12:00Z' }),
      e('f6', '2.7.0-nightly.20261209', 'NIGHTLY', 'raspberry-pi-5', 'OpenHD-image-pi5-20261209.img.xz', 0, { state: 'CHECKING', releaseStatus: 'DRAFT', publishedAt: null, copies: [copy('Igor', 'PRIMARY')] }),
    ],
    storage: [
      { id: 's-Igor', name: 'Igor', endpoint: 'https://data.example.org', uploadEndpoint: '', region: 'us-east-1', bucket: 'igor-images', prefix: '', publicUrl: 'https://data.example.org/igor-images', accessKey: 'igor', role: 'PRIMARY', enabled: true, secretReadable: true },
      { id: 's-Theater', name: 'Theater', endpoint: 'https://mirror.example.org', uploadEndpoint: '', region: 'us-east-1', bucket: 'openhd', prefix: 'images', publicUrl: 'https://mirror.example.org/openhd', accessKey: 'mirror', role: 'MIRROR', enabled: true, secretReadable: true },
      { id: 's-DO', name: 'DigitalOcean (old)', endpoint: 'https://fra1.digitaloceanspaces.com', uploadEndpoint: '', region: 'fra1', bucket: 'openhd-images', prefix: '', publicUrl: 'https://fra1.digitaloceanspaces.com/openhd-images', accessKey: 'DO00…', role: 'SOURCE', enabled: true, secretReadable: true },
    ],
    rules: [{ id: 'r1', channel: 'NIGHTLY', device: null, keepCount: 3, keepDays: 30, enabled: true }, { id: 'r2', channel: 'TESTING', device: null, keepCount: 5, keepDays: 90, enabled: true }],
    objects: [
      { key: 'Downloader/release/2.6.4/OpenHD-image-pi-bullseye-2.6.4.img.xz', size: 790_000_000, modified: '2024-12-01T10:00:00Z', taken: false },
      { key: 'Downloader/release/2.6.4/OpenHD-image-x20-2.6.4-release.img.xz', size: 650_000_000, modified: '2024-12-01T10:00:00Z', taken: true },
      { key: 'Downloader/dev-release/OpenHD-image-rock5b-dev.img.xz', size: 1_200_000_000, modified: '2025-03-20T10:00:00Z', taken: false },
    ],
  };
}

/** Catalog, devices, storage and rules: live from Igor, in the demo in this page only. */
@Injectable({ providedIn: 'root' })
export class CatalogStore {
  private readonly http = inject(HttpClient);
  private readonly api = inject(ConfigService).apiBaseUrl;
  private readonly t = inject(TesterStore);
  readonly live = LIVE;
  private demo = example();
  readonly entries = signal<Entry[]>([]);
  readonly devices = signal<Device[]>([]);
  readonly makers = signal<Manufacturer[]>([]);
  readonly storage = signal<Storage[]>([]);
  readonly rules = signal<Rule[]>([]);
  readonly error = signal('');
  readonly uploads = signal<Progress[]>([]);
  readonly deviceBySlug = computed(() => new Map(this.devices().map(d => [d.slug, d])));

  private call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    return firstValueFrom(this.http.request<T>(method, `${this.api}${path}`, { body }));
  }

  fail(e: unknown): void {
    const x = e as HttpErrorResponse;
    this.error.set(x.status === 403 ? this.t.l('Only admins can do this.', 'Das dürfen nur Admins.')
      : x.status === 0 ? this.t.l('Igor cannot be reached.', 'Igor ist nicht erreichbar.')
      : x.error?.message || x.error?.detail || (e as Error)?.message || this.t.l('That did not work.', 'Das hat nicht geklappt.'));
  }

  /** Igor first, then everything is loaded again. */
  async act(demo: () => void, live: () => Promise<unknown>): Promise<boolean> {
    try { if (LIVE) await live(); else demo(); this.error.set(''); await this.load(); return true; } catch (e) { this.fail(e); return false; }
  }

  async load(): Promise<void> {
    if (!LIVE) {
      this.entries.set(structuredClone(this.demo.entries)); this.devices.set(structuredClone(this.demo.devices)); this.makers.set(structuredClone(this.demo.makers));
      this.storage.set(structuredClone(this.demo.storage)); this.rules.set(structuredClone(this.demo.rules)); return;
    }
    try {
      const [e, d, s, r, m] = await Promise.all([this.call<Entry[]>('GET', '/catalog/entries'), this.call<Device[]>('GET', '/devices'),
        this.call<Storage[]>('GET', '/storage'), this.call<Rule[]>('GET', '/catalog/rules'), this.call<Manufacturer[]>('GET', '/manufacturers')]);
      this.entries.set(e); this.devices.set(d); this.storage.set(s); this.rules.set(r); this.makers.set(m);
    } catch (e) { this.fail(e); }
  }

  private edit(id: string, change: Partial<Entry>): void { this.demo.entries = this.demo.entries.map(x => x.id === id ? { ...x, ...change } : x); }
  pin(x: Entry, pinned: boolean) { return this.act(() => this.edit(x.id, { pinned }), () => this.call('POST', `/catalog/files/${x.id}/pin`, { pinned })); }
  trash(x: Entry) { return this.act(() => this.edit(x.id, { trashedAt: new Date().toISOString() }), () => this.call('POST', `/catalog/files/${x.id}/trash`)); }
  restore(x: Entry) { return this.act(() => this.edit(x.id, { trashedAt: null }), () => this.call('POST', `/catalog/files/${x.id}/restore`)); }
  purge(x: Entry) { return this.act(() => { this.demo.entries = this.demo.entries.filter(y => y.id !== x.id); }, () => this.call('DELETE', `/catalog/files/${x.id}`)); }
  stop(x: Entry) { return this.act(() => { this.demo.entries = this.demo.entries.filter(y => y.id !== x.id); }, () => this.call('DELETE', `/catalog/uploads/${x.id}`)); }
  /** The whole release moves: all its files */
  move(x: Entry, channel: Channel) {
    return this.act(() => { this.demo.entries = this.demo.entries.map(y => y.releaseId === x.releaseId ? { ...y, channel } : y); },
      () => this.call('POST', `/releases/${x.releaseId}/promote`, { channel }));
  }
  work() { return this.act(() => undefined, () => this.call('POST', '/catalog/work')); }

  saveDevice(id: string | null, d: Omit<Device, 'id'>) {
    return this.act(() => { this.demo.devices = id ? this.demo.devices.map(x => x.id === id ? { ...d, id } : x) : [...this.demo.devices, { ...d, id: 'd-' + d.slug }]; },
      () => id ? this.call('PUT', `/catalog/devices/${id}`, d) : this.call('POST', '/catalog/devices', d));
  }
  removeDevice(id: string) { return this.act(() => { this.demo.devices = this.demo.devices.filter(x => x.id !== id); }, () => this.call('DELETE', `/catalog/devices/${id}`)); }

  saveMaker(id: string | null, m: Omit<Manufacturer, 'id'>) {
    return this.act(() => {
      const old = this.demo.makers.find(x => x.id === id);
      this.demo.makers = id ? this.demo.makers.map(x => x.id === id ? { ...m, id } : x) : [...this.demo.makers, { ...m, id: 'm-' + m.slug }];
      if (old) this.demo.devices = this.demo.devices.map(d => d.manufacturer === old.slug ? { ...d, manufacturer: m.slug, manufacturerName: m.name } : d);
    }, () => id ? this.call('PUT', `/catalog/manufacturers/${id}`, m) : this.call('POST', '/catalog/manufacturers', m));
  }
  removeMaker(id: string) { return this.act(() => { this.demo.makers = this.demo.makers.filter(x => x.id !== id); }, () => this.call('DELETE', `/catalog/manufacturers/${id}`)); }

  saveStorage(id: string | null, s: StorageInput) {
    const { secretKey, ...shown } = s; void secretKey;
    return this.act(() => {
      if (s.role === 'PRIMARY') this.demo.storage = this.demo.storage.map(x => x.role === 'PRIMARY' ? { ...x, role: 'MIRROR' } : x);
      this.demo.storage = id ? this.demo.storage.map(x => x.id === id ? { ...shown, id, secretReadable: true } : x) : [...this.demo.storage, { ...shown, id: 's-' + Date.now(), secretReadable: true }];
    }, () => id ? this.call('PUT', `/storage/${id}`, s) : this.call('POST', '/storage', s));
  }
  removeStorage(id: string) { return this.act(() => { this.demo.storage = this.demo.storage.filter(x => x.id !== id); }, () => this.call('DELETE', `/storage/${id}`)); }
  async test(id: string): Promise<{ ok: boolean; message?: string | null }> {
    if (!LIVE) return { ok: true };
    try { return await this.call('POST', `/storage/${id}/test`); } catch (e) { this.fail(e); return { ok: false, message: this.error() }; }
  }

  saveRule(id: string | null, r: Omit<Rule, 'id'>) {
    return this.act(() => { this.demo.rules = id ? this.demo.rules.map(x => x.id === id ? { ...r, id } : x) : [...this.demo.rules, { ...r, id: 'r' + Date.now() }]; },
      () => id ? this.call('PUT', `/catalog/rules/${id}`, r) : this.call('POST', '/catalog/rules', r));
  }
  removeRule(id: string) { return this.act(() => { this.demo.rules = this.demo.rules.filter(x => x.id !== id); }, () => this.call('DELETE', `/catalog/rules/${id}`)); }
  async plan(): Promise<Planned[]> {
    if (!LIVE) return this.demo.entries.filter(x => x.channel === 'NIGHTLY' && !x.trashedAt && !x.pinned && x.state === 'READY').slice(1)
      .map(x => ({ fileId: x.id, version: x.version, channel: x.channel, device: x.device, filename: x.filename, ruleId: 'r1' }));
    try { return await this.call<Planned[]>('GET', '/catalog/rules/plan'); } catch (e) { this.fail(e); return []; }
  }
  async apply(): Promise<number> {
    let n = 0;
    await this.act(async () => undefined, async () => { n = (await this.call<{ trashed: number }>('POST', '/catalog/rules/apply')).trashed; });
    return n;
  }

  async objects(locationId: string, prefix: string): Promise<SourceObject[]> {
    if (!LIVE) return this.demo.objects.filter(o => o.key.startsWith(prefix));
    try { return await this.call<SourceObject[]>('GET', `/catalog/storage/${locationId}/objects?prefix=${encodeURIComponent(prefix)}`); } catch (e) { this.fail(e); return []; }
  }
  adopt(locationId: string, key: string, file: FileInput) {
    const filename = key.split('/').pop() ?? key;
    return this.act(() => { this.demo.objects = this.demo.objects.map(o => o.key === key ? { ...o, taken: true } : o); this.demo.entries = [this.demoEntry(filename, file), ...this.demo.entries]; },
      () => this.call('POST', '/catalog/adopt', { locationId, key, file }));
  }

  private demoEntry(filename: string, f: FileInput): Entry {
    return { ...structuredClone(this.demo.entries[0]), id: 'f' + Date.now(), releaseId: demoRelease(f.version), version: f.version, channel: f.channel, device: f.device, name: f.name || filename,
      description: f.description, filename, state: 'CHECKING', releaseStatus: 'DRAFT', pinned: false, downloads: 0, publishedAt: null, copies: [] };
  }

  /** In parts of the size Igor asks for; Igor computes the checksums afterwards */
  async upload(file: File, meta: FileInput): Promise<boolean> {
    const row: Progress = { name: file.name, done: 0, total: file.size };
    const show = (p: Partial<Progress>) => { Object.assign(row, p); this.uploads.update(u => u.map(x => x.name === row.name ? { ...row } : x)); };
    this.uploads.update(u => [...u.filter(x => x.name !== file.name), row]);
    if (!LIVE) {
      for (let i = 1; i <= 10; i++) { await new Promise(r => setTimeout(r, 120)); show({ done: file.size * i / 10 }); }
      this.demo.entries = [this.demoEntry(file.name, meta), ...this.demo.entries]; await this.load(); return true;
    }
    let ticket: { fileId: string; partSize: number; parts: number } | undefined;
    try {
      ticket = await this.call('POST', '/catalog/uploads', { file: meta, filename: file.name, size: file.size });
      const t = ticket!; let next = 1;
      const worker = async (): Promise<void> => {
        while (next <= t.parts) {
          const n = next++, from = (n - 1) * t.partSize, part = file.slice(from, Math.min(file.size, from + t.partSize));
          for (let attempt = 1; ; attempt++) {
            try { await firstValueFrom(this.http.put(`${this.api}/catalog/uploads/${t.fileId}/parts/${n}`, part, { headers: { 'Content-Type': 'application/octet-stream' } })); break; }
            catch (e) { if (attempt >= 4 || (e as HttpErrorResponse).status === 400) throw e; await new Promise(r => setTimeout(r, 2000 * attempt)); }
          }
          show({ done: row.done + part.size });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      await this.call('POST', `/catalog/uploads/${t.fileId}/finish`);
      await this.load();
      return true;
    } catch (e) {
      this.fail(e); show({ error: this.error() });
      if (ticket) try { await this.call('DELETE', `/catalog/uploads/${ticket.fileId}`); } catch { /* stays as an unfinished upload */ }
      await this.load();
      return false;
    }
  }
  forget(name: string): void { this.uploads.update(u => u.filter(x => x.name !== name)); }
}

export function size(bytes: number): string {
  return bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} kB` : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
}
