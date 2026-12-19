import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { LIVE } from '../tester-live';
import { Text } from '../tester-data';
import { TesterStore } from '../tester-store';
import { Channel } from './catalog-store';
import { ReleaseStore, Run, runState } from './release-store';

/**
 * Integrations: Igor as a GitHub App, like SonarCloud or CodeRabbit. The app is installed on the organisation,
 * repositories are connected with one click, workflows are found by reading .github/workflows, GitHub reports
 * runs by webhook, and workflows publish with GitHub's OIDC token instead of a copied secret.
 * Live from Igor; in the demo with invented data.
 */

/** What Igor recognised a workflow as, and why. The same fields as Igor's WorkflowView. */
export type WorkflowRole = 'BUILDS' | 'PUBLISHES' | 'WATCHED';
export interface RepoWorkflow { id: string; file: string; name: string; role: WorkflowRole; reason: string; dispatchable: boolean; watched: boolean; filled: string[]; url: string; }
/** Which branches may publish into which channels; a release is never published directly, it is promoted in Igor */
export interface PublishRule { branch: string; channels: Channel[]; }
/** The same fields as Igor's EventView */
export interface IgorEvent {
  id: string; at: string; repo: string; kind: string;
  title?: string | null; workflow?: string | null; branch?: string | null; version?: string | null; channel?: string | null; how?: string | null;
  files?: number | null; detail?: string | null; link?: string | null; releaseId?: string | null; actor?: string | null;
}
/** The same fields as Igor's RepoView */
export interface Repo {
  id: string; fullName: string; owner: string; name: string; description: string; defaultBranch: string; private: boolean; archived: boolean; available: boolean;
  connected: boolean; product?: string | null; notes: boolean; notesBranch?: string | null; usesToken: boolean; scannedAt?: string | null; scanProblem?: string | null;
  workflows: number; startable: number; rules: PublishRule[];
  /** publishes: has workflows that build or publish; app: an app in Igor comes from it */
  hint?: 'publishes' | 'app' | null;
}
export interface RepoDetail { repo: Repo; workflows: RepoWorkflow[]; uploads: IgorEvent[]; }
/** The same fields as Igor's AppStatus */
export interface AppStatus {
  configured: boolean; appId: string; keyStored: boolean; secretStored: boolean; org: string; slug?: string | null; appUrl?: string | null; installed: boolean;
  installationUrl?: string | null; allRepos?: boolean | null; permissions: Record<string, string>; events: string[]; lastWebhookAt?: string | null;
  lastWebhookEvent?: string | null; webhookUrl: string; problem?: string | null; oidcAudience: string;
}
export interface AppCheck { id: string; ok: boolean | null; label: Text; detail: Text; optional?: boolean; }

const x = (en: string, de: string): Text => ({ en, de });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const W = (file: string, name: string, role: WorkflowRole, reason: string, dispatchable: boolean, watched = true, filled: string[] = []): RepoWorkflow =>
  ({ id: file, file, name, role, reason, dispatchable, watched, filled, url: '' });

/** Invented, for the demo */
function demo() {
  const repo = (name: string, p: Partial<Repo>): Repo => ({ id: name, fullName: `OpenHD/${name}`, owner: 'OpenHD', name, description: '', defaultBranch: 'dev-release', private: false,
    archived: false, available: true, connected: false, notes: false, usesToken: false, workflows: 0, startable: 0, rules: [], ...p });
  const workflows: Record<string, RepoWorkflow[]> = {
    'OpenHD-ImageBuilder': [
      W('update-image.yml', 'Images 3.0', 'BUILDS', 'workflow_dispatch: version, channel, igor_request · uses OpenHD/Igor/ci', true, true, ['version', 'channel', 'igor_request']),
      W('eventbuild.yml', 'Images 2.6', 'BUILDS', 'workflow_dispatch: version, channel · uses OpenHD/Igor/ci', true, true, ['version', 'channel', 'igor_request']),
      W('emmc.yml', 'eMMC images', 'WATCHED', 'on push, workflow_dispatch', false),
      W('stale.yml', 'Close stale issues', 'WATCHED', 'on schedule', false, false),
    ],
    'OpenHD-ImageWriter': [W('build.yml', 'Build', 'PUBLISHES', 'sends IGOR_TOKEN', true)],
    'OpenHD': [W('build_components.yml', 'Build components', 'WATCHED', 'on push', false), W('checks.yml', 'Checks', 'WATCHED', 'on pull_request, push', false)],
    'QOpenHD': [W('build_package_rpi.yml', 'Pi package', 'WATCHED', 'on push', false), W('build_android.yml', 'Android', 'WATCHED', 'on push', false), W('build_windows.yml', 'Windows', 'WATCHED', 'on push', false)],
    'OpenHD-SysUtils': [W('build.yml', 'Build', 'PUBLISHES', 'uses OpenHD/Igor/ci', false)],
    'OpenHD-Website': [W('deploy.yml', 'Deploy', 'WATCHED', 'on push', false)],
  };
  const repos: Repo[] = [
    repo('OpenHD-ImageBuilder', { description: 'Builds the OpenHD images', connected: true, product: 'openhd', notes: true,
      rules: [{ branch: 'dev-release', channels: ['NIGHTLY'] }, { branch: 'release/**', channels: ['NIGHTLY', 'TESTING'] }, { branch: 'feature/*', channels: ['NIGHTLY'] }, { branch: 'master', channels: ['NIGHTLY', 'TESTING'] }] }),
    repo('OpenHD-ImageWriter', { description: 'Writes images to SD cards', connected: true, product: 'imagewriter', usesToken: true, rules: [{ branch: 'dev-release', channels: ['NIGHTLY'] }, { branch: 'release', channels: ['NIGHTLY', 'TESTING'] }] }),
    repo('OpenHD', { description: 'The OpenHD air and ground software', connected: true, notes: true }),
    repo('QOpenHD', { description: 'Ground station app', connected: true, notes: true }),
    repo('OpenHD-SysUtils', { description: 'System utilities on the images', hint: 'publishes' }),
    repo('OpenHD-Website', { description: 'openhdfpv.org', defaultBranch: 'main' }),
    repo('Igor', { description: 'This server', defaultBranch: 'main' }),
    repo('OpenHD-Wiki', { description: 'Documentation', defaultBranch: 'main' }),
  ].map(r => ({ ...r, workflows: workflows[r.name]?.length ?? 0, startable: workflows[r.name]?.filter(w => w.dispatchable).length ?? 0 }));
  const run = (id: string, runId: number, repo: string, workflow: string, title: string, branch: string, status: string, conclusion: string | null, min: number, releaseId?: string, actor = 'green'): Run =>
    ({ id, runId, workflowId: workflow, workflow, repo: `OpenHD/${repo}`, title, branch, sha: 'a1b2c3d4e5f6', event: releaseId ? 'workflow_dispatch' : 'push', actor,
      status, conclusion, url: `https://github.com/OpenHD/${repo}/actions/runs/${runId}`, createdAt: ago(min), updatedAt: ago(min), releaseId, attempt: 1 });
  const runs: Run[] = [
    run('k1', 31, 'OpenHD-ImageBuilder', 'Images 3.0', 'OpenHD 3.0.0 (all) · started by green in Igor', 'dev-release', 'in_progress', null, 12, 'r1', 'openhd-igor[bot]'),
    run('k2', 30, 'OpenHD-ImageBuilder', 'Images 3.0', 'Nightly 3.0.0-dev.20261209', 'dev-release', 'completed', 'success', 75),
    run('k3', 29, 'OpenHD-ImageBuilder', 'Images 3.0', 'Mesh test images', 'feature/mesh', 'completed', 'failure', 320),
    run('k4', 12, 'OpenHD-ImageBuilder', 'Images 2.6', 'Nightly 2.6.5-dev.12', 'master', 'completed', 'success', 800),
    run('k5', 118, 'OpenHD-ImageWriter', 'Build', 'Merge pull request #34', 'dev-release', 'completed', 'success', 110),
    run('k6', 901, 'OpenHD', 'Checks', 'Keep the Pico NAND identity', 'dev-release', 'completed', 'failure', 46),
    run('k7', 900, 'OpenHD', 'Checks', 'Settings contract', 'dev-release', 'completed', 'failure', 190),
    run('k8', 899, 'OpenHD', 'Build components', 'Settings contract', 'dev-release', 'completed', 'success', 190),
    run('k9', 902, 'OpenHD', 'Checks', 'Mesh: route table', 'feature/mesh', 'completed', 'success', 240),
    run('k10', 77, 'QOpenHD', 'Pi package', 'Fix OSD scaling', 'dev-release', 'completed', 'success', 600),
    run('k11', 78, 'QOpenHD', 'Android', 'Fix OSD scaling', 'dev-release', 'completed', 'cancelled', 600),
  ];
  const ev = (id: string, min: number, repo: string, kind: string, p: Partial<IgorEvent>): IgorEvent => ({ id, at: ago(min), repo: `OpenHD/${repo}`, kind, ...p });
  const events: IgorEvent[] = [
    ev('e1', 12, 'OpenHD-ImageBuilder', 'run-started', { workflow: 'Images 3.0', title: 'OpenHD 3.0.0 (all)', branch: 'dev-release', actor: 'green', releaseId: 'r1', link: 'https://github.com/OpenHD/OpenHD-ImageBuilder/actions/runs/31' }),
    ev('e2', 38, 'OpenHD-ImageBuilder', 'published', { version: '3.0.0-dev.20261209', channel: 'NIGHTLY', branch: 'dev-release', how: 'oidc', files: 11, releaseId: 'r3' }),
    ev('e3', 46, 'OpenHD', 'run-failed', { workflow: 'Checks', title: 'Keep the Pico NAND identity', branch: 'dev-release', link: 'https://github.com/OpenHD/OpenHD/actions/runs/901' }),
    ev('e4', 300, 'OpenHD-ImageBuilder', 'rejected', { version: '3.0.0-dev.mesh.4', channel: 'TESTING', branch: 'feature/mesh', how: 'oidc', detail: 'feature/mesh may only publish nightly (rule feature/*)' }),
    ev('e5', 320, 'OpenHD-ImageBuilder', 'run-failed', { workflow: 'Images 3.0', title: 'Mesh test images', branch: 'feature/mesh', link: 'https://github.com/OpenHD/OpenHD-ImageBuilder/actions/runs/29' }),
    ev('e6', 800, 'OpenHD-ImageBuilder', 'run-ok', { workflow: 'Images 2.6', title: 'Nightly 2.6.5-dev.12', branch: 'master' }),
    ev('e7', 1500, 'OpenHD-ImageBuilder', 'published', { version: '3.0.0', channel: 'TESTING', branch: 'dev-release', how: 'oidc', files: 11, releaseId: 'r1' }),
  ];
  const app: AppStatus = { configured: true, appId: '6157437', keyStored: true, secretStored: true, org: 'OpenHD', slug: 'openhd-igor', appUrl: 'https://github.com/apps/openhd-igor',
    installed: true, installationUrl: 'https://github.com/organizations/OpenHD/settings/installations/191424642', allRepos: true,
    permissions: { actions: 'write', contents: 'read', metadata: 'read', members: 'read' }, events: ['workflow_run', 'push', 'repository'], lastWebhookAt: ago(2), lastWebhookEvent: 'workflow_run',
    webhookUrl: 'https://igor.openhdfpv.org/api/github/webhook', oidcAudience: 'https://igor.openhdfpv.org' };
  return { repos, workflows, runs, events, app };
}

@Injectable({ providedIn: 'root' })
export class IntegrationsStore {
  private readonly http = inject(HttpClient);
  private readonly api = inject(ConfigService).apiBaseUrl;
  private readonly t = inject(TesterStore);
  private readonly r = inject(ReleaseStore);
  readonly live = LIVE;
  private d = demo();
  readonly app = signal<AppStatus | null>(null);
  readonly repos = signal<Repo[]>([]);
  readonly events = signal<IgorEvent[]>([]);
  readonly detail = signal<RepoDetail | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly loaded = signal(false);
  /** Runs: Igor's list of CI runs (ReleaseStore) */
  readonly runs = computed(() => this.live ? this.r.runs() : this.d.runs);

  private call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    return firstValueFrom(this.http.request<T>(method, `${this.api}/integrations${path}`, { body }));
  }
  private fail(e: unknown): void {
    const x = e as HttpErrorResponse;
    this.error.set(x.status === 403 && !x.error?.message ? this.t.l('Only owners can do that.', 'Das dürfen nur Owner.') : x.error?.message || this.t.l('That did not work.', 'Das hat nicht geklappt.'));
  }
  private async run<T>(what: () => Promise<T>): Promise<T | undefined> {
    this.busy.set(true);
    try { const v = await what(); this.error.set(''); return v; } catch (e) { this.fail(e); return undefined; } finally { this.busy.set(false); }
  }

  async load(): Promise<void> {
    void this.r.load();
    if (!this.live) { this.app.set(this.d.app); this.repos.set(this.d.repos); this.events.set(this.d.events); this.loaded.set(true); return; }
    await this.run(async () => {
      const [o, a] = await Promise.all([this.call<{ app: AppStatus; repos: Repo[] }>('GET', ''), this.call<IgorEvent[]>('GET', '/activity')]);
      this.app.set(o.app); this.repos.set(o.repos); this.events.set(a); this.loaded.set(true);
    });
  }
  async sync(): Promise<void> {
    if (!this.live) return;
    const o = await this.run(() => this.call<{ app: AppStatus; repos: Repo[] }>('POST', '/sync'));
    if (o) { this.app.set(o.app); this.repos.set(o.repos); void this.r.load(); }
  }
  async saveApp(appId: string, privateKey: string): Promise<boolean> {
    if (!this.live) return true;
    const o = await this.run(() => this.call<{ app: AppStatus; repos: Repo[] }>('PUT', '/app', { appId, privateKey: privateKey || null }));
    if (o) { this.app.set(o.app); this.repos.set(o.repos); }
    return !!o;
  }

  async setUpWebhook(): Promise<void> {
    if (!this.live) return;
    const o = await this.run(() => this.call<{ app: AppStatus; repos: Repo[] }>('POST', '/app/webhook'));
    if (o) { this.app.set(o.app); this.repos.set(o.repos); }
  }

  // One repository
  /** The one last opened: a late answer for another one is not shown */
  private opened = '';
  async open(name: string): Promise<void> {
    this.opened = name;
    if (!this.live) { this.demoDetail(name); return; }
    if (!this.loaded()) await this.load();
    if (this.opened !== name) return;
    const r = this.repos().find(x => x.name === name);
    if (!r) { this.detail.set(null); return; }
    if (this.detail()?.repo.id !== r.id) this.detail.set(null);
    const d = await this.run(() => this.call<RepoDetail>('GET', `/repos/${r.fullName}`));
    if (d && this.opened === name) this.detail.set(d);
  }
  private demoDetail(name: string): void {
    if (!this.loaded()) { this.app.set(this.d.app); this.repos.set(this.d.repos); this.events.set(this.d.events); this.loaded.set(true); void this.r.load(); }
    const repo = this.d.repos.find(x => x.name === name);
    this.detail.set(repo ? { repo, workflows: this.d.workflows[name] ?? [], uploads: this.d.events.filter(e => e.repo === repo.fullName && ['published', 'rejected'].includes(e.kind)) } : null);
  }
  private async change(name: string, live: (r: Repo) => Promise<RepoDetail>, demo: (r: Repo) => void): Promise<boolean> {
    const r = this.repos().find(x => x.name === name); if (!r) return false;
    if (!this.live) {
      demo(r);
      this.d.repos = this.d.repos.map(x => ({ ...x, workflows: this.d.workflows[x.name]?.length ?? 0, startable: this.d.workflows[x.name]?.filter(w => w.dispatchable).length ?? 0 }));
      this.repos.set(this.d.repos); this.events.set(this.d.events); this.demoDetail(name); return true;
    }
    const d = await this.run(() => live(r));
    if (d) {
      if (this.opened === name) this.detail.set(d);
      this.repos.update(list => list.map(x => x.id === d.repo.id ? d.repo : x)); void this.r.load();
      void this.call<IgorEvent[]>('GET', '/activity').then(a => this.events.set(a)).catch(() => undefined);
    }
    return !!d;
  }
  private patchDemo(name: string, p: Partial<Repo>): void { this.d.repos = this.d.repos.map(x => x.name === name ? { ...x, ...p } : x); }

  connect(name: string, on = true): Promise<boolean> {
    return this.change(name, r => this.call('PUT', `/repos/${r.fullName}`, { connected: on }), r => {
      this.patchDemo(name, { connected: on, hint: null, notes: on && r.notes });
      if (on) this.d.events = [{ id: 'c' + Date.now(), at: new Date().toISOString(), repo: r.fullName, kind: 'connected' }, ...this.d.events];
    });
  }
  setProduct(name: string, product: string | null): Promise<boolean> {
    return this.change(name, r => this.call('PUT', `/repos/${r.fullName}`, product ? { product } : { clearProduct: true }),
      r => this.patchDemo(name, { product, rules: product && !r.rules.length ? [{ branch: r.defaultBranch, channels: ['NIGHTLY'] }] : r.rules }));
  }
  setNotes(name: string, notes: boolean, notesBranch?: string): Promise<boolean> {
    return this.change(name, r => this.call('PUT', `/repos/${r.fullName}`, { notes, notesBranch: notesBranch ?? r.notesBranch ?? '' }),
      r => this.patchDemo(name, { notes, notesBranch: notesBranch ?? r.notesBranch ?? null }));
  }
  setWorkflow(name: string, file: string, p: { watched?: boolean; startable?: boolean }): Promise<boolean> {
    return this.change(name, r => this.call('PUT', `/repos/${r.fullName}/workflows/${encodeURIComponent(file)}`, p), () => {
      this.d.workflows[name] = (this.d.workflows[name] ?? []).map(w => w.file === file ? { ...w, watched: p.watched ?? w.watched, dispatchable: p.startable ?? w.dispatchable } : w);
    });
  }
  setRules(name: string, rules: PublishRule[]): Promise<boolean> {
    return this.change(name, r => this.call('PUT', `/repos/${r.fullName}/rules`, rules), () => this.patchDemo(name, { rules }));
  }
  rescan(name: string): Promise<boolean> {
    return this.change(name, r => this.call('POST', `/repos/${r.fullName}/scan`), () => undefined);
  }

  readonly connected = computed(() => this.repos().filter(r => r.connected));
  readonly others = computed(() => this.repos().filter(r => !r.connected && r.available && !r.archived).sort((a, b) => +!!b.hint - +!!a.hint || a.name.localeCompare(b.name)));

  runsOf(r: Repo): Run[] { return this.runs().filter(x => x.repo.toLowerCase() === r.fullName.toLowerCase()); }
  /** The newest finished run on the default branch, per workflow; red if any is red */
  health(r: Repo): 'ok' | 'failed' | 'running' | 'none' {
    const own = this.runsOf(r).filter(x => x.branch === r.defaultBranch);
    if (own.some(x => runState(x) === 'running' || runState(x) === 'waiting')) return 'running';
    const latest = new Map<string, Run>();
    for (const x of own) if (x.status === 'completed' && !latest.has(x.workflow)) latest.set(x.workflow, x);
    if (!latest.size) return 'none';
    return [...latest.values()].some(x => runState(x) === 'failed') ? 'failed' : 'ok';
  }
  /** The newest upload of a repository, from the activity */
  lastUpload(r: Repo): IgorEvent | undefined { return this.events().find(e => e.repo === r.fullName && (e.kind === 'published' || e.kind === 'rejected')); }

  /** What the app can do, as a check list */
  readonly checks = computed<AppCheck[]>(() => {
    const a = this.app(); if (!a) return [];
    const p = a.permissions, seen = a.lastWebhookAt ? Date.now() - Date.parse(a.lastWebhookAt) : null;
    const when = seen == null ? '' : seen < 3_600_000 ? `${Math.max(1, Math.round(seen / 60_000))} min` : seen < 172_800_000 ? `${Math.round(seen / 3_600_000)} h` : `${Math.round(seen / 86_400_000)} d`;
    return [
      { id: 'installed', ok: a.installed, label: x('App installed', 'App installiert'),
        detail: a.installed ? x(`${a.slug} on ${a.org}, ${a.allRepos ? 'all repositories' : 'chosen repositories'}`, `${a.slug} auf ${a.org}, ${a.allRepos ? 'alle Repositories' : 'ausgewählte Repositories'}`)
          : x(`Install the app on ${a.org}`, `Die App auf ${a.org} installieren`) },
      { id: 'key', ok: a.keyStored, label: x('Private key stored', 'Private Key hinterlegt'),
        detail: a.keyStored ? x('Igor acts as the app, no admin needs to be signed in', 'Igor handelt als App, kein Admin muss angemeldet sein') : x('Generate one in the app settings on GitHub', 'In den App-Einstellungen auf GitHub erzeugen') },
      { id: 'webhook', ok: a.secretStored && seen != null && seen < 7 * 86_400_000, label: x('Webhooks arrive', 'Webhooks kommen an'),
        detail: !a.secretStored ? x('Webhook secret missing', 'Webhook-Secret fehlt') : seen == null ? x('None yet. In the app settings on GitHub, Active must be ticked under Webhook', 'Noch keiner. In den App-Einstellungen auf GitHub muss unter Webhook „Active“ angehakt sein')
          : x(`last one ${when} ago (${a.lastWebhookEvent}); Igor also checks every 10 minutes`, `zuletzt vor ${when} (${a.lastWebhookEvent}); Igor sieht außerdem alle 10 Minuten nach`) },
      { id: 'actions', ok: p['actions'] === 'write', label: x('May start workflows', 'Darf Workflows starten'), detail: x(`Actions: ${p['actions'] ?? 'none'} (needs write)`, `Actions: ${p['actions'] ?? 'keine'} (braucht write)`) },
      { id: 'events', ok: a.events.includes('workflow_run'), label: x('Hears about runs', 'Erfährt von Läufen'),
        detail: a.events.includes('workflow_run') ? x(`Events: ${a.events.join(', ')}`, `Events: ${a.events.join(', ')}`) : x('Subscribe to "Workflow run" in the app settings', 'In den App-Einstellungen „Workflow run“ abonnieren') },
      { id: 'checks', ok: p['checks'] === 'write' ? true : null, optional: true, label: x('Report back on GitHub', 'Rückmeldung auf GitHub'),
        detail: p['checks'] === 'write' ? x('Checks: write', 'Checks: write') : x('Checks: write is missing. Optional, for an "Igor" check on commits later.', 'Checks: write fehlt. Optional, für einen Check „Igor“ an Commits später.') },
    ];
  });

  /** What needs someone, most urgent first */
  readonly attention = computed(() => {
    const out: { repo: string; icon: string; tone: 'no' | 'wait'; text: Text; tab?: string }[] = [];
    const a = this.app();
    if (a?.configured && a.problem) out.push({ repo: '', icon: 'bi-github', tone: 'no', text: x(a.problem, a.problem) });
    for (const r of this.connected()) {
      if (this.health(r) === 'failed') {
        const done = this.runsOf(r).filter(x => x.branch === r.defaultBranch && x.status === 'completed');
        const streak = done.findIndex(x => runState(x) !== 'failed'), n = streak < 0 ? done.length : streak;
        out.push({ repo: r.name, icon: 'bi-x-octagon', tone: 'no', tab: 'runs', text: x(`${r.defaultBranch} is red${n > 1 ? ` for ${n} runs` : ''}`, `${r.defaultBranch} ist rot${n > 1 ? ` seit ${n} Läufen` : ''}`) });
      }
      const refused = this.events().find(e => e.repo === r.fullName && e.kind === 'rejected' && Date.now() - Date.parse(e.at) < 3 * 86_400_000);
      if (refused) out.push({ repo: r.name, icon: 'bi-shield-x', tone: 'no', tab: 'publish', text: x(`Upload refused (${refused.branch ?? '?'})`, `Upload abgelehnt (${refused.branch ?? '?'})`) });
      if (r.scanProblem) out.push({ repo: r.name, icon: 'bi-exclamation-triangle', tone: 'no', tab: 'workflows', text: x(`Workflows could not be read: ${r.scanProblem}`, `Workflows nicht lesbar: ${r.scanProblem}`) });
      if (r.usesToken) out.push({ repo: r.name, icon: 'bi-key', tone: 'wait', tab: 'publish', text: x('Still publishes with a copied token: switch to OIDC', 'Veröffentlicht noch mit kopiertem Schlüssel: auf OIDC umstellen') });
      if (!r.available) out.push({ repo: r.name, icon: 'bi-eye-slash', tone: 'no', text: x('The app no longer sees it', 'Die App sieht es nicht mehr') });
    }
    return out;
  });

  /** One line for the activity */
  text(e: IgorEvent): Text {
    const ch = (c?: string | null) => c === 'TESTING' ? 'Testing' : c === 'RELEASE' ? 'Release' : 'Nightly';
    switch (e.kind) {
      case 'run-started': return x(`${e.actor} started "${e.workflow}": ${e.title}`, `${e.actor} hat „${e.workflow}“ gestartet: ${e.title}`);
      case 'run-ok': return x(`"${e.workflow}" succeeded on ${e.branch}: ${e.title}`, `„${e.workflow}“ auf ${e.branch} grün: ${e.title}`);
      case 'run-failed': return x(`"${e.workflow}" failed on ${e.branch}: ${e.title}`, `„${e.workflow}“ auf ${e.branch} rot: ${e.title}`);
      case 'published': return x(`${ch(e.channel)} ${e.version} published${e.files ? `, ${e.files} files` : ''}`, `${ch(e.channel)} ${e.version} veröffentlicht${e.files ? `, ${e.files} Dateien` : ''}`);
      case 'rejected': return x(`Upload refused (${e.branch ?? '?'}): ${e.detail}`, `Upload abgelehnt (${e.branch ?? '?'}): ${e.detail}`);
      case 'connected': return x('connected', 'verbunden');
      case 'replaced': return x('a new repository has this name: connect it again if it may publish', 'ein neues Repository trägt diesen Namen: neu verbinden, wenn es veröffentlichen darf');
      default: return x(e.kind, e.kind);
    }
  }
}

/** The snippet a workflow needs to publish into Igor, without any secret */
export function snippet(product: string | null | undefined, url: string): string {
  return `permissions:
  id-token: write   # lets Igor see which repository and branch is uploading
  contents: read

steps:
  # … build …
  - uses: OpenHD/Igor/ci@main
    with:
      url: ${url}
      version: \${{ inputs.version || format('3.0.0-dev.{0}', github.run_number) }}
      channel: \${{ inputs.channel || 'nightly' }}${product && product !== 'openhd' ? `\n      product: ${product}\n      device: <platform>` : `\n      device: <device>`}
      files: |
        deploy/*.img.xz`;
}
