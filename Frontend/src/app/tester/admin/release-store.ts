import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { LIVE, TesterLive } from '../tester-live';
import { TesterStore } from '../tester-store';
import { Channel, FileState } from './catalog-store';

// The same fields as Igor's REST answers (releases, CI workflows and runs).
export interface ReleaseFile { id: string; filename: string; name: string; size: number; sha256: string; device?: string | null; build?: string | null; state?: FileState | null; trashed: boolean; createdAt?: string | null; }
/** What a release is of: "openhd" for the images, or the slug of an app made on the apps page. */
export type Product = string;
export const IMAGES = 'openhd';
// The same fields as /api/apps
export interface AppPlatform { id?: string; slug: string; label: string; os: string; arch: string; position: number; }
export interface AppInfo { id?: string; slug: string; name: string; repo: string; description: string; icon: string; position: number; platforms: AppPlatform[]; }
export const OS: { id: string; label: string; icon: string }[] = [
  { id: 'windows', label: 'Windows', icon: 'bi-windows' }, { id: 'macos', label: 'macOS', icon: 'bi-apple' }, { id: 'linux', label: 'Linux', icon: 'bi-ubuntu' },
  { id: 'android', label: 'Android', icon: 'bi-android2' }, { id: 'ios', label: 'iOS', icon: 'bi-phone' }, { id: 'other', label: 'Other', icon: 'bi-box' },
];
export const osIcon = (os?: string) => OS.find(o => o.id === os)?.icon ?? 'bi-box';
/** The images first, then the apps */
export interface ProductInfo { slug: string; name: string; icon: string; repo: string; app: boolean; }
export const productOf = (x: { product?: Product }) => x.product ?? IMAGES;
export interface Release {
  product?: Product;
  id: string; version: string; channel: Channel; status: 'DRAFT' | 'PUBLISHED'; commit?: string | null; buildUrl?: string | null; createdBy: string;
  createdAt: string; publishedAt?: string | null; files: ReleaseFile[]; title: string; notes: string; branch?: string | null; planned: boolean; overrideReason?: string | null;
  /** Slug of its release line */
  line?: string | null;
}
/** line: slug, '' for none; left out, Igor finds it from the version */
export interface ReleaseEdit { version?: string; channel?: Channel; title?: string; notes?: string; branch?: string; product?: Product; line?: string; }
// The same fields as /api/release-lines
export type LineStatus = 'DEVELOPMENT' | 'STABLE' | 'MAINTENANCE' | 'ENDED';
export interface ReleaseLine {
  id: string; product: Product; slug: string; name: string; prefix: string; branch?: string | null; status: LineStatus; supported: boolean;
  targetDate?: string | null; supportUntil?: string | null; description: string; latest: Partial<Record<Channel, string>>; releases: number;
}
export type LineInput = Pick<ReleaseLine, 'product' | 'slug' | 'name' | 'prefix' | 'status' | 'description'> & { branch?: string | null; targetDate?: string | null; supportUntil?: string | null };
export interface StableSwitch { previous: 'MAINTENANCE' | 'ENDED'; previousBranch?: string; branch?: string; next?: LineInput; }
/** Stable first, then the next one, then older ones still kept up, then the ended ones */
export const LINE_ORDER: LineStatus[] = ['STABLE', 'DEVELOPMENT', 'MAINTENANCE', 'ENDED'];
export function sortLines(list: ReleaseLine[]): ReleaseLine[] {
  return [...list].sort((a, b) => LINE_ORDER.indexOf(a.status) - LINE_ORDER.indexOf(b.status) || compareVersions(b.prefix, a.prefix));
}
/** Like Igor: by their numbers, 3.0.10 after 3.0.9, beta10 after beta9, 3.0.0-beta4 and 3.0.0-dev.5 before 3.0.0 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => [...v.matchAll(/([.\-_+]?)([^.\-_+]+)/g)].map(m => ({ sep: m[1], text: m[2] }));
  const pre = (p: { sep: string; text: string }) => p.sep === '-' && /^[A-Za-z]/.test(p.text);
  const words = (p: string, q: string): number => {
    if (p === q) return 0;
    const m = /^(\D*)(\d{1,15})?(.*)$/.exec(p)!, n = /^(\D*)(\d{1,15})?(.*)$/.exec(q)!;
    if (m[1] !== n[1]) return m[1] < n[1] ? -1 : 1;
    if (!m[2] !== !n[2]) return m[2] ? 1 : -1;
    if (m[2] && Number(m[2]) !== Number(n[2])) return Number(m[2]) - Number(n[2]);
    if (m[3] !== n[3]) return !m[3] || !n[3] || m[3] === p || n[3] === q ? (m[3] < n[3] ? -1 : 1) : words(m[3], n[3]);
    return p < q ? -1 : 1;
  };
  const part = (p: string, q: string): number => {
    const m = /^(\d{1,15})(.*)$/.exec(p), n = /^(\d{1,15})(.*)$/.exec(q);
    if (!m || !n) return !m && !n ? words(p, q) : !m ? -1 : 1;
    return Number(m[1]) - Number(n[1]) || (m[2] === n[2] ? 0 : m[2] < n[2] ? -1 : 1);
  };
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (!x[i]) return pre(y[i]) ? 1 : -1;
    if (!y[i]) return pre(x[i]) ? -1 : 1;
    if (pre(x[i]) !== pre(y[i])) return pre(x[i]) ? -1 : 1;
    const c = part(x[i].text, y[i].text);
    if (c) return c;
  }
  return a === b ? 0 : a < b ? -1 : 1;
}
export interface Workflow { id: string; name: string; repo: string; file: string; defaultRef: string; dispatchable: boolean; buildsImages: boolean; position: number; url: string; }
export type WorkflowInput = Omit<Workflow, 'id' | 'url'>;
export interface FormInput { name: string; description: string; type: string; required: boolean; default?: string | null; options: string[]; filledByIgor: boolean; }
export interface Form { inputs: FormInput[]; branches: string[]; defaultRef: string; }
export interface Run {
  id: string; runId: number; workflowId: string; workflow: string; repo: string; title: string; branch?: string | null; sha?: string | null; event?: string | null;
  actor?: string | null; status: string; conclusion?: string | null; url: string; createdAt: string; updatedAt: string; releaseId?: string | null; attempt: number;
}
export interface Job { name: string; status: string; conclusion?: string | null; url: string; failedSteps: string[]; }
export interface BuildRequest { id: string; workflowId: string; ref: string; releaseId?: string | null; requestedBy: string; createdAt: string; runId?: number | null; }
export interface NotesDraft { markdown: string; since: string; sources: string[]; problems: string[]; }
export interface CiToken { id: string; name: string; channels: Channel[]; createdAt: string; lastUsedAt?: string; token?: string; }

/** How a run is doing, in one word for the page */
export type RunState = 'running' | 'ok' | 'failed' | 'cancelled' | 'waiting';
export function runState(r: Run): RunState {
  if (r.status !== 'completed') return r.status === 'queued' || r.status === 'waiting' || r.status === 'pending' ? 'waiting' : 'running';
  return r.conclusion === 'success' || r.conclusion === 'skipped' ? 'ok' : r.conclusion === 'cancelled' ? 'cancelled' : 'failed';
}

/** Invented, for the demo. */
function example() {
  const f = (id: string, filename: string, device: string, build: string, trashed = false): ReleaseFile =>
    ({ id, filename, name: filename, size: 1_400_000_000, sha256: 'a'.repeat(64), device, build, state: 'READY', trashed });
  const releases: Release[] = [
    { id: 'r1', line: '3.0', version: '3.0.0', channel: 'TESTING', status: 'PUBLISHED', commit: '1f3d41c0a1b2', buildUrl: 'https://github.com/OpenHD/OpenHD-ImageBuilder/actions/runs/2',
      createdBy: 'green', createdAt: '2026-12-01T10:00:00Z', publishedAt: '2026-12-05T18:40:00Z', planned: true, branch: 'dev-release', title: 'Albatros',
      notes: '## What is new\n\n- Faster start on the X20\n- Recording on the Pi 5\n',
      files: [f('f1', 'openhd-x20-3.0.0-b2.img.xz', 'x20', '2-1'), f('f2', 'openhd-pi5-3.0.0-b2.img.xz', 'raspberry-pi-5', '2-1'), f('f0', 'openhd-x20-3.0.0-b1.img.xz', 'x20', '1-1', true)] },
    { id: 'r2', line: '2.6', version: '2.6.5', channel: 'TESTING', status: 'DRAFT', createdBy: 'green', createdAt: '2026-12-09T09:00:00Z', planned: true, branch: 'master', title: 'Fixes for 2.6', notes: '- Scan locks on to the air unit (from 3.0)\n', files: [] },
    { id: 'r3', line: '3.0', version: '3.0.0-dev.20261209', channel: 'NIGHTLY', status: 'PUBLISHED', commit: 'a1b2c3d4e5f6', createdBy: 'ImageBuilder', createdAt: '2026-12-09T03:12:00Z',
      publishedAt: '2026-12-09T03:40:00Z', planned: false, branch: 'dev-release', title: '', notes: '', files: [f('f4', 'openhd-zero3w-20261209.img.xz', 'zero3w', '7-1')] },
    { id: 'r4', line: '3.0', version: '3.0.0-dev.20261208.mesh', channel: 'NIGHTLY', status: 'PUBLISHED', createdBy: 'ImageBuilder', createdAt: '2026-12-08T15:12:00Z',
      publishedAt: '2026-12-08T15:50:00Z', planned: false, branch: 'feature/mesh', title: '', notes: '', files: [f('f5', 'openhd-x20-mesh.img.xz', 'x20', '6-1')] },
    { id: 'r5', line: '2.6', version: '2.6.4', channel: 'RELEASE', status: 'PUBLISHED', createdBy: 'import', createdAt: '2024-12-01T10:00:00Z', publishedAt: '2024-12-01T10:00:00Z',
      planned: false, branch: null, title: '', notes: '', files: [f('f6', 'OpenHD-image-x20-2.6.4.img.xz', 'x20', '')] },
    { id: 'r6', product: 'imagewriter', version: '4.2.118', channel: 'NIGHTLY', status: 'PUBLISHED', commit: 'c0ffee123456', createdBy: 'ImageWriter CI', createdAt: '2026-12-09T12:00:00Z',
      publishedAt: '2026-12-09T12:30:00Z', planned: false, branch: 'dev-release', title: '', notes: '',
      files: [f('f7', 'OpenHD-ImageWriter-4.2.118.exe', 'imagewriter-windows', '118-1'), f('f8', 'OpenHDImageWriter-4.2.118-macOS-arm64.dmg', 'imagewriter-macos-arm64', '118-1')] },
    { id: 'r7', product: 'imagewriter', version: '4.2.110', channel: 'RELEASE', status: 'PUBLISHED', createdBy: 'ImageWriter CI', createdAt: '2026-12-02T12:00:00Z',
      publishedAt: '2026-12-03T09:00:00Z', planned: false, branch: 'dev-release', title: '', notes: '## What is new\n\n- Images come from Igor\n',
      files: [f('f9', 'OpenHD-ImageWriter-4.2.110.exe', 'imagewriter-windows', '110-1'), f('f10', 'openhdimagewriter_4.2.110_amd64.deb', 'imagewriter-ubuntu-noble', '110-1')] },
  ];
  const workflows: Workflow[] = [
    { id: 'w1', name: 'Images', repo: 'OpenHD/OpenHD-ImageBuilder', file: 'update-image.yml', defaultRef: 'dev-release', dispatchable: true, buildsImages: true, position: 10, url: 'https://github.com/OpenHD/OpenHD-ImageBuilder/actions/workflows/update-image.yml' },
    { id: 'w2', name: 'OpenHD checks', repo: 'OpenHD/OpenHD', file: 'checks.yml', defaultRef: 'dev-release', dispatchable: false, buildsImages: false, position: 20, url: 'https://github.com/OpenHD/OpenHD/actions/workflows/checks.yml' },
    { id: 'w3', name: 'Images 2.6', repo: 'OpenHD/OpenHD-ImageBuilder', file: 'eventbuild.yml', defaultRef: 'master', dispatchable: true, buildsImages: true, position: 15, url: 'https://github.com/OpenHD/OpenHD-ImageBuilder/actions/workflows/eventbuild.yml' },
  ];
  const run = (id: string, runId: number, w: Workflow, title: string, branch: string, status: string, conclusion: string | null, at: string, releaseId?: string): Run =>
    ({ id, runId, workflowId: w.id, workflow: w.name, repo: w.repo, title, branch, sha: 'a1b2c3d4e5f6', event: releaseId ? 'workflow_dispatch' : 'push', actor: 'green',
      status, conclusion, url: `https://github.com/${w.repo}/actions/runs/${runId}`, createdAt: at, updatedAt: at, releaseId, attempt: 1 });
  const runs: Run[] = [
    run('c1', 3, workflows[0], 'OpenHD 3.0.0 (openhd-hardware)', 'dev-release', 'in_progress', null, '2026-12-09T15:40:00Z', 'r1'),
    run('c2', 2, workflows[0], 'OpenHD 3.0.0 (all)', 'dev-release', 'completed', 'success', '2026-12-05T17:00:00Z', 'r1'),
    run('c3', 1, workflows[0], 'OpenHD 3.0.0 (all)', 'dev-release', 'completed', 'failure', '2026-12-04T17:00:00Z', 'r1'),
    run('c4', 901, workflows[1], 'Keep the Pico NAND identity', 'dev-release', 'completed', 'failure', '2026-12-09T10:54:00Z'),
    run('c5', 902, workflows[1], 'Settings contract', 'feature/mesh', 'completed', 'success', '2026-12-09T09:12:00Z'),
  ];
  const form: Form = {
    branches: ['dev-release', 'feature/mesh', '2.6-fixes'], defaultRef: 'dev-release', inputs: [
      { name: 'target', description: 'Image set to build', type: 'choice', required: true, default: 'all', options: ['all', 'supported', 'openhd-hardware', 'x86', 'luckfox'], filledByIgor: false },
      { name: 'version', description: 'Version written into the images', type: 'string', required: false, default: null, options: [], filledByIgor: true },
      { name: 'build_only', description: 'Build and verify images without publishing', type: 'boolean', required: false, default: 'false', options: [], filledByIgor: false },
    ],
  };
  const tokens: CiToken[] = [{ id: 't1', name: 'ImageBuilder', channels: ['NIGHTLY', 'TESTING'], createdAt: '2026-12-01T10:00:00Z', lastUsedAt: '2026-12-09T04:02:00Z' }];
  const apps: AppInfo[] = [{ id: 'a1', slug: 'imagewriter', name: 'ImageWriter', repo: 'OpenHD/OpenHD-ImageWriter', description: 'Writes OpenHD images to cards', icon: 'bi-sd-card', position: 10, platforms: [
    { slug: 'imagewriter-windows', label: 'Windows', os: 'windows', arch: 'x86', position: 10 }, { slug: 'imagewriter-macos-arm64', label: 'macOS (Apple silicon)', os: 'macos', arch: 'arm64', position: 20 },
    { slug: 'imagewriter-macos-x64', label: 'macOS (Intel)', os: 'macos', arch: 'x86_64', position: 30 }, { slug: 'imagewriter-ubuntu-noble', label: 'Ubuntu 24.04 (.deb)', os: 'linux', arch: 'amd64', position: 40 },
    { slug: 'imagewriter-ubuntu-jammy', label: 'Ubuntu 22.04 (.deb)', os: 'linux', arch: 'amd64', position: 50 }] }];
  const line = (id: string, slug: string, name: string, status: LineStatus, branch: string | null, extra: Partial<ReleaseLine> = {}): ReleaseLine =>
    ({ id, product: 'openhd', slug, name, prefix: slug, branch, status, supported: status !== 'ENDED', description: '', latest: {}, releases: 0, ...extra });
  const lines: ReleaseLine[] = [
    line('l1', '2.6', '2.6', 'STABLE', 'master', { description: 'What everybody flies today' }),
    line('l2', '3.0', '3.0 Albatros', 'DEVELOPMENT', 'dev-release', { targetDate: '2027-03-01', description: 'New radio stack, X21 and Pi 5' }),
    line('l3', '2.5', '2.5', 'ENDED', null),
  ];
  return { apps, releases, lines, workflows, runs, form, tokens, noteRepos: 'OpenHD/OpenHD\nOpenHD/QOpenHD\nOpenHD/OpenHD-ImageBuilder' };
}

/** Releases, builds and CI: live from Igor, in the demo in this page only. */
@Injectable({ providedIn: 'root' })
export class ReleaseStore {
  private readonly http = inject(HttpClient);
  private readonly api = inject(ConfigService).apiBaseUrl;
  private readonly t = inject(TesterStore);
  private readonly testerLive = inject(TesterLive);
  readonly live = LIVE;
  private demo = example();
  readonly releases = signal<Release[]>([]);
  readonly workflows = signal<Workflow[]>([]);
  readonly runs = signal<Run[]>([]);
  readonly tokens = signal<CiToken[]>([]);
  readonly apps = signal<AppInfo[]>([]);
  readonly lines = signal<ReleaseLine[]>([]);
  readonly error = signal('');
  readonly products = computed<ProductInfo[]>(() => [{ slug: IMAGES, name: 'OpenHD', icon: 'bi-airplane', repo: '', app: false },
    ...this.apps().map(a => ({ slug: a.slug, name: a.name, icon: a.icon || 'bi-app', repo: a.repo, app: true }))]);
  product(slug: string): ProductInfo { return this.products().find(p => p.slug === slug) ?? { slug, name: slug, icon: 'bi-app', repo: '', app: slug !== IMAGES }; }
  /** A platform of any app, for files */
  platform(slug?: string | null): AppPlatform | undefined { return this.apps().flatMap(a => a.platforms).find(p => p.slug === slug); }

  call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    return firstValueFrom(this.http.request<T>(method, `${this.api}${path}`, { body }));
  }
  fail(e: unknown): void {
    const x = e as HttpErrorResponse;
    this.error.set(x.status === 403 && !x.error?.message ? this.t.l('Only admins can do that.', 'Das dürfen nur Admins.')
      : x.error?.message || x.error?.detail || this.t.l('That did not work.', 'Das hat nicht geklappt.'));
  }
  /** Igor first, then shown again */
  async act(demo: () => void, live: () => Promise<unknown>): Promise<boolean> {
    try { if (this.live) await live(); else demo(); this.error.set(''); await this.load(); return true; } catch (e) { this.fail(e); return false; }
  }

  /** After signing out */
  reset(): void {
    this.loads++;
    this.releases.set([]); this.workflows.set([]); this.runs.set([]); this.tokens.set([]); this.apps.set([]); this.lines.set([]); this.error.set(''); this.loaded.set(false);
  }

  /** Each load gets a number; an older one that finishes late does not overwrite a newer one */
  private loads = 0;

  /** The list of releases has been read: an empty list then really is empty */
  readonly loaded = signal(false);

  async load(): Promise<void> {
    if (!this.live) { this.loaded.set(true); this.apps.set(this.demo.apps); this.releases.set(this.demo.releases); this.lines.set(this.demoLines()); this.workflows.set(this.demo.workflows); this.runs.set(this.demo.runs); this.tokens.set(this.demo.tokens); return; }
    // Each on its own: when GitHub's runs cannot be read, the releases are still shown
    const parts: [string, (v: never) => void][] = [['/releases', v => this.releases.set(v)], ['/ci-workflows', v => this.workflows.set(v)],
      ['/ci-runs', v => this.runs.set(v)], ['/ci-tokens', v => this.tokens.set(v)], ['/apps', v => this.apps.set(v)],
      ['/release-lines', v => this.lines.set(v)]];
    const load = ++this.loads;
    const answers = await Promise.allSettled(parts.map(([path]) => this.call<never>('GET', path)));
    if (load !== this.loads) return;
    if (answers[0].status === 'fulfilled') this.loaded.set(true);
    answers.forEach((a, i) => { if (a.status === 'fulfilled') parts[i][1](a.value); });
    const failed = answers.find(a => a.status === 'rejected');
    if (failed) this.fail((failed as PromiseRejectedResult).reason); else this.error.set('');
  }

  /** Only the apps, for pages that name their platforms */
  async loadApps(): Promise<void> {
    if (!this.live) { this.apps.set(this.demo.apps); return; }
    try { this.apps.set(await this.call<AppInfo[]>('GET', '/apps')); } catch { /* the page works without names */ }
  }
  saveApp(a: AppInfo): Promise<boolean> {
    return this.act(() => { this.demo.apps = a.id ? this.demo.apps.map(x => x.id === a.id ? a : x) : [...this.demo.apps, { ...a, id: 'a' + Date.now() }]; },
      () => a.id ? this.call('PUT', `/catalog/apps/${a.id}`, a) : this.call('POST', '/catalog/apps', a));
  }
  removeApp(id: string): Promise<boolean> {
    return this.act(() => { this.demo.apps = this.demo.apps.filter(x => x.id !== id); }, () => this.call('DELETE', `/catalog/apps/${id}`));
  }

  release(id: string): Release | undefined { return this.releases().find(r => r.id === id); }

  // Release lines
  /** The next version to plan in a line: a fix after the newest release, or the next test version of a line in development */
  nextVersion(l: ReleaseLine): string {
    const own = this.releases().filter(x => productOf(x) === l.product && x.line === l.slug).map(x => x.version);
    // Igor keeps a version once per product, whichever line it was moved to
    const taken = new Set(this.releases().filter(x => productOf(x) === l.product).map(x => x.version));
    const released = own.filter(v => /^\d+(\.\d+)*$/.test(v)).sort(compareVersions).at(-1);
    if (l.status !== 'DEVELOPMENT' && released) {
      // The line's prefix stays as written (2.6, 02.06, 2.6.0); only what follows it counts up, exactly like the betas below
      const prefix = l.prefix.replace(/\.$/, ''), ours = released === prefix || released.startsWith(prefix + '.');
      const head = ours ? prefix : '', tail = (ours ? released.slice(prefix.length + 1) : released).split('.').filter(Boolean).map(BigInt);
      if (!tail.length) tail.push(0n);
      for (let n = (head ? head.split('.').length : 0) + tail.length; n < 3; n++) tail.push(0n);
      const name = () => [head, ...tail.map(String)].filter(Boolean).join('.');
      // The next number nobody has planned yet
      do tail[tail.length - 1]++; while (taken.has(name()));
      return name();
    }
    const betas = own.map(v => new RegExp(`^${l.prefix.replace(/[.]/g, '\\.')}.*?beta(\\d+)$`).exec(v)).filter(Boolean).map(m => BigInt(m![1]));
    const base = `${l.prefix}${/\d$/.test(l.prefix) && !/\.\d+\.\d+$/.test(l.prefix) ? '.0' : ''}-beta`;
    // Exact numbers: a mistyped beta9007199254740992 must not stop the count
    let n = betas.reduce((a, b) => b > a ? b : a, 0n) + 1n;
    while (taken.has(base + n)) n++;
    return base + n;
  }
  linesOf(product: Product): ReleaseLine[] { return sortLines(this.lines().filter(l => l.product === product)); }
  line(product: Product, slug?: string | null): ReleaseLine | undefined { return slug ? this.lines().find(l => l.product === product && l.slug === slug) : undefined; }
  lineById(id: string): ReleaseLine | undefined { return this.lines().find(l => l.id === id); }
  /** The demo counts like Igor does */
  private demoLines(): ReleaseLine[] {
    return this.demo.lines.map(l => {
      const own = this.demo.releases.filter(r => productOf(r) === l.product && r.line === l.slug), latest: Partial<Record<Channel, string>> = {};
      for (const r of own.filter(x => x.status === 'PUBLISHED')) if (!latest[r.channel] || compareVersions(r.version, latest[r.channel]!) > 0) latest[r.channel] = r.version;
      return { ...l, latest, releases: own.length, supported: l.status !== 'ENDED' };
    });
  }
  /** What the version's prefix says, as Igor decides it */
  private demoLineFor(product: Product, version: string): string | null {
    const fits = this.demo.lines.filter(l => l.product === product && version.startsWith(l.prefix) && (version.length === l.prefix.length || !/\d/.test(l.prefix.at(-1)!) || !/\d/.test(version[l.prefix.length])));
    return fits.sort((a, b) => b.prefix.length - a.prefix.length)[0]?.slug ?? null;
  }
  /** The team's choice of lines for backports follows at once */
  private async linesChangedTo(done: Promise<boolean>): Promise<boolean> {
    const ok = await done;
    if (ok) void this.testerLive.refreshVersions();
    return ok;
  }
  saveLine(id: string | null, input: LineInput) {
    return this.linesChangedTo(this.act(() => {
      const old = id ? this.demo.lines.find(l => l.id === id) : undefined;
      if (id) this.demo.lines = this.demo.lines.map(l => l.id === id ? { ...l, ...input, prefix: input.prefix || input.slug } : l);
      else this.demo.lines = [...this.demo.lines, { ...input, prefix: input.prefix || input.slug, id: 'l' + Date.now(), supported: input.status !== 'ENDED', latest: {}, releases: 0 }];
      this.demo.releases = this.demo.releases.map(r => old && r.line === old.slug ? { ...r, line: input.slug } : r.line ? r : { ...r, line: this.demoLineFor(productOf(r), r.version) });
    }, () => id ? this.call('PUT', `/release-lines/${id}`, input) : this.call('POST', '/release-lines', input)));
  }
  removeLine(id: string) {
    return this.linesChangedTo(this.act(() => { this.demo.lines = this.demo.lines.filter(l => l.id !== id); }, () => this.call('DELETE', `/release-lines/${id}`)));
  }
  makeStable(id: string, change: StableSwitch) {
    return this.linesChangedTo(this.act(() => {
      const line = this.demo.lines.find(l => l.id === id)!;
      this.demo.lines = this.demo.lines.map(l => l.id === id ? { ...l, status: 'STABLE' as LineStatus, targetDate: null, branch: change.branch ?? l.branch }
        : l.product === line.product && l.status === 'STABLE' ? { ...l, status: change.previous, branch: change.previous === 'ENDED' ? null : change.previousBranch || null } : l);
      if (change.next) this.demo.lines = [...this.demo.lines, { ...change.next, prefix: change.next.prefix || change.next.slug, id: 'l' + Date.now(), supported: true, latest: {}, releases: 0 }];
    }, () => this.call('POST', `/release-lines/${id}/stable`, change)));
  }
  runsOf(id: string): Run[] { return this.runs().filter(r => r.releaseId === id); }

  async plan(edit: ReleaseEdit): Promise<Release | null> {
    let made: Release | null = null;
    const demo = (): void => {
      made = { id: 'r' + Date.now(), product: edit.product ?? IMAGES, version: edit.version ?? '', channel: edit.channel ?? 'TESTING', status: 'DRAFT', createdBy: 'you', createdAt: new Date().toISOString(),
        planned: true, branch: edit.branch || null, title: edit.title ?? '', notes: edit.notes ?? '', files: [],
        line: edit.line !== undefined ? edit.line || null : this.demoLineFor(edit.product ?? IMAGES, edit.version ?? '') };
      this.demo.releases = [made, ...this.demo.releases];
    };
    await this.act(demo, async () => { made = await this.call<Release>('POST', '/releases', edit); });
    // Made is made, even if reading the list again failed
    const m = made as Release | null;
    if (m && !this.release(m.id)) this.releases.update(list => [m, ...list]);
    return made;
  }
  edit(id: string, edit: ReleaseEdit) {
    return this.act(() => { this.demo.releases = this.demo.releases.map(r => r.id === id ? { ...r, ...edit, branch: edit.branch === undefined ? r.branch : edit.branch || null,
      line: edit.line !== undefined ? edit.line || null : edit.version && edit.version !== r.version ? this.demoLineFor(productOf(r), edit.version) : r.line } : r); },
      () => this.call('PUT', `/releases/${id}`, edit));
  }
  promote(id: string, channel: Channel, reason?: string) {
    return this.act(() => { this.demo.releases = this.demo.releases.map(r => r.id === id ? { ...r, channel, overrideReason: reason || r.overrideReason } : r); },
      () => this.call('POST', `/releases/${id}/promote`, { channel, reason }));
  }
  remove(id: string) {
    return this.act(() => { this.demo.releases = this.demo.releases.filter(r => r.id !== id); }, () => this.call('DELETE', `/releases/${id}`));
  }
  async notesDraft(id: string): Promise<NotesDraft | null> {
    if (!this.live) return { markdown: '### OpenHD\n\n- Faster start on the X20 (#1350, @raphael)\n- Pi 5 recording fixed (#1348, @green)\n\n### QOpenHD\n\n- New OSD layout (#801, @someone)', since: '2024-12-01T10:00:00Z', sources: ['OpenHD/OpenHD@dev-release', 'OpenHD/QOpenHD@dev-release'], problems: [] };
    try { this.error.set(''); return await this.call<NotesDraft>('GET', `/releases/${id}/notes-draft`); } catch (e) { this.fail(e); return null; }
  }

  // Workflows and runs
  async form(id: string, ref?: string): Promise<Form | null> {
    if (!this.live) return this.demo.form;
    try { this.error.set(''); return await this.call<Form>('GET', `/ci-workflows/${id}/form${ref ? '?ref=' + encodeURIComponent(ref) : ''}`); } catch (e) { this.fail(e); return null; }
  }
  async dispatch(id: string, ref: string, inputs: Record<string, string>, releaseId?: string): Promise<boolean> {
    const demo = (): void => {
      const w = this.demo.workflows.find(x => x.id === id)!;
      this.demo.runs = [{ id: 'c' + Date.now(), runId: Date.now(), workflowId: id, workflow: w.name, repo: w.repo, title: `${w.name} (${inputs['target'] ?? ref})`, branch: ref,
        event: 'workflow_dispatch', actor: 'you', status: 'queued', conclusion: null, url: w.url, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), releaseId, attempt: 1 }, ...this.demo.runs];
    };
    return this.act(demo, () => this.call('POST', `/ci-workflows/${id}/dispatch`, { ref, inputs, releaseId }));
  }
  async jobs(run: Run): Promise<Job[]> {
    if (!this.live) return [{ name: 'openhd-hardware-x21', status: 'completed', conclusion: 'failure', url: run.url, failedSteps: ['Build image'] }, { name: 'supported-pi-bullseye', status: 'completed', conclusion: 'success', url: run.url, failedSteps: [] }];
    try { return await this.call<Job[]>('GET', `/ci-runs/${run.id}/jobs`); } catch (e) { this.fail(e); return []; }
  }
  async refresh(): Promise<void> {
    if (!this.live) return;
    try { await this.call('POST', '/ci-runs/refresh'); } catch (e) { this.fail(e); }
  }
  saveWorkflow(id: string | null, w: WorkflowInput) {
    return this.act(() => {
      const url = `https://github.com/${w.repo}/actions/workflows/${w.file}`;
      this.demo.workflows = id ? this.demo.workflows.map(x => x.id === id ? { ...x, ...w, url } : x) : [...this.demo.workflows, { ...w, id: 'w' + Date.now(), url }];
    }, () => id ? this.call('PUT', `/ci-workflows/${id}`, w) : this.call('POST', '/ci-workflows', w));
  }
  removeWorkflow(id: string) {
    return this.act(() => { this.demo.workflows = this.demo.workflows.filter(x => x.id !== id); }, () => this.call('DELETE', `/ci-workflows/${id}`));
  }
  async noteRepos(): Promise<string> {
    if (!this.live) return this.demo.noteRepos;
    try { return (await this.call<{ noteRepos: string }>('GET', '/release-settings')).noteRepos; } catch (e) { this.fail(e); return ''; }
  }
  saveNoteRepos(noteRepos: string) {
    return this.act(() => { this.demo.noteRepos = noteRepos; }, () => this.call('PUT', '/release-settings', { noteRepos }));
  }

  // CI tokens
  async createToken(name: string, channels: Channel[]): Promise<CiToken | null> {
    let made: CiToken | null = null;
    const demo = (): void => {
      made = { id: `t${Date.now()}`, name, channels, createdAt: new Date().toISOString(), token: 'igor_example_' + Math.random().toString(36).slice(2) };
      this.demo.tokens = [...this.demo.tokens, { ...made, token: undefined }];
    };
    await this.act(demo, async () => { made = await this.call<CiToken>('POST', '/ci-tokens', { name, channels }); });
    return made;
  }
  revokeToken(id: string) {
    return this.act(() => { this.demo.tokens = this.demo.tokens.filter(x => x.id !== id); }, () => this.call('DELETE', `/ci-tokens/${id}`));
  }
}

/** Markdown as release texts use it: headings, lists, bold, code, links. Everything is escaped first. */
export function markdown(text: string): string {
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inline = (s: string): string => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])#(\d+)\b/g, '$1<span class="a-mono">#$2</span>');
  const out: string[] = []; let list = false;
  for (const line of text.split('\n')) {
    const item = /^\s*[-*]\s+(.*)$/.exec(line), head = /^(#{1,4})\s+(.*)$/.exec(line);
    if (!item && list) { out.push('</ul>'); list = false; }
    if (item) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(item[1])}</li>`); }
    else if (head) out.push(`<h${head[1].length + 2}>${inline(head[2])}</h${head[1].length + 2}>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}
