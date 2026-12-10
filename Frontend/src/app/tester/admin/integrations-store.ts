import { Injectable, computed, signal } from '@angular/core';
import { Channel } from './catalog-store';
import { Run, runState } from './release-store';

/**
 * Integrations: Igor as a GitHub App, like SonarCloud or CodeRabbit. The app is installed on the organisation,
 * repositories are connected with one click, workflows are found by reading .github/workflows, GitHub reports
 * runs by webhook, and workflows publish with GitHub's OIDC token instead of a copied secret.
 *
 * For now only a preview with invented data; nothing is sent.
 */

/** What Igor recognised a workflow as, and why */
export type WorkflowRole = 'builds' | 'publishes' | 'watched';
export interface RepoWorkflow {
  file: string; name: string; role: WorkflowRole;
  /** Why Igor thinks so, e.g. "workflow_dispatch with version and channel" */
  reason: string;
  /** May be started from a release page */
  startable: boolean;
  /** Runs show up in Igor */
  watched: boolean;
  /** Inputs Igor fills itself */
  filled: string[];
}
/** Which branches may publish into which channels; a release is never published directly, it is promoted in Igor */
export interface PublishRule { branch: string; channels: Channel[]; line?: string; }
/** One upload from CI, accepted or not */
export interface Upload { at: string; branch: string; version: string; channel: Channel; files: number; how: 'oidc' | 'token'; ok: boolean; why?: string; releaseId?: string; }
export interface Repo {
  name: string; owner: string; description: string; defaultBranch: string; private: boolean;
  connected: boolean;
  /** What it delivers to Igor: images, an app, or nothing (only watched) */
  product?: string;
  /** Merged pull requests appear in suggested release texts */
  notes: boolean; notesBranch?: string;
  workflows: RepoWorkflow[];
  rules: PublishRule[];
  uploads: Upload[];
  /** Still publishes with a copied CI token */
  usesToken?: boolean;
  /** Not connected yet, but Igor found something worth it */
  hint?: { en: string; de: string };
}
export interface AppCheck { id: string; ok: boolean | null; label: { en: string; de: string }; detail: { en: string; de: string }; optional?: boolean; }
/** Something that happened, newest first */
export interface Activity { at: string; repo: string; kind: 'run-ok' | 'run-failed' | 'run-started' | 'published' | 'rejected' | 'connected'; text: { en: string; de: string }; link?: string; releaseId?: string; }

const x = (en: string, de: string) => ({ en, de });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

function demo() {
  const repos: Repo[] = [
    { name: 'OpenHD-ImageBuilder', owner: 'OpenHD', description: 'Builds the OpenHD images', defaultBranch: 'dev-release', private: false, connected: true, product: 'openhd', notes: true,
      workflows: [
        { file: 'update-image.yml', name: 'Images 3.0', role: 'builds', reason: 'workflow_dispatch: version, channel, igor_request · uses OpenHD/Igor/ci', startable: true, watched: true, filled: ['version', 'channel', 'igor_request'] },
        { file: 'eventbuild.yml', name: 'Images 2.6', role: 'builds', reason: 'workflow_dispatch: version, channel · uses OpenHD/Igor/ci', startable: true, watched: true, filled: ['version', 'channel', 'igor_request'] },
        { file: 'emmc.yml', name: 'eMMC images', role: 'watched', reason: 'no upload to Igor', startable: false, watched: true, filled: [] },
        { file: 'stale.yml', name: 'Close stale issues', role: 'watched', reason: 'only on schedule', startable: false, watched: false, filled: [] },
      ],
      rules: [{ branch: 'dev-release', channels: ['NIGHTLY'], line: '3.0' }, { branch: 'release/**', channels: ['NIGHTLY', 'TESTING'] }, { branch: 'feature/*', channels: ['NIGHTLY'] }, { branch: 'master', channels: ['NIGHTLY', 'TESTING'], line: '2.6' }],
      uploads: [
        { at: ago(38), branch: 'dev-release', version: '3.0.0-dev.20261209', channel: 'NIGHTLY', files: 11, how: 'oidc', ok: true, releaseId: 'r3' },
        { at: ago(300), branch: 'feature/mesh', version: '3.0.0-dev.mesh.4', channel: 'TESTING', files: 3, how: 'oidc', ok: false, why: 'feature/mesh may only publish nightlies (rule feature/*)' },
        { at: ago(1500), branch: 'dev-release', version: '3.0.0', channel: 'TESTING', files: 11, how: 'oidc', ok: true, releaseId: 'r1' },
      ] },
    { name: 'OpenHD-ImageWriter', owner: 'OpenHD', description: 'Writes images to SD cards', defaultBranch: 'dev-release', private: false, connected: true, product: 'imagewriter', notes: false, usesToken: true,
      workflows: [{ file: 'build.yml', name: 'Build', role: 'publishes', reason: 'uses OpenHD/Igor/ci with product imagewriter', startable: true, watched: true, filled: [] }],
      rules: [{ branch: 'dev-release', channels: ['NIGHTLY'] }, { branch: 'release', channels: ['NIGHTLY', 'TESTING'] }],
      uploads: [{ at: ago(95), branch: 'dev-release', version: '4.2.118', channel: 'NIGHTLY', files: 5, how: 'token', ok: true, releaseId: 'r6' }] },
    { name: 'OpenHD', owner: 'OpenHD', description: 'The OpenHD air and ground software', defaultBranch: 'dev-release', private: false, connected: true, notes: true,
      workflows: [
        { file: 'build_components.yml', name: 'Build components', role: 'watched', reason: 'builds packages for Cloudsmith, no upload to Igor', startable: false, watched: true, filled: [] },
        { file: 'checks.yml', name: 'Checks', role: 'watched', reason: 'pull requests and pushes', startable: false, watched: true, filled: [] },
      ], rules: [], uploads: [] },
    { name: 'QOpenHD', owner: 'OpenHD', description: 'Ground station app', defaultBranch: 'dev-release', private: false, connected: true, notes: true,
      workflows: [
        { file: 'build_package_rpi.yml', name: 'Pi package', role: 'watched', reason: 'builds packages for Cloudsmith', startable: false, watched: true, filled: [] },
        { file: 'build_android.yml', name: 'Android', role: 'watched', reason: 'artifact only', startable: false, watched: true, filled: [] },
        { file: 'build_windows.yml', name: 'Windows', role: 'watched', reason: 'artifact only', startable: false, watched: true, filled: [] },
      ], rules: [], uploads: [], hint: x('Android and Windows builds could be published as an app', 'Android- und Windows-Builds könnten als App veröffentlicht werden') },
    { name: 'OpenHD-Website', owner: 'OpenHD', description: 'openhdfpv.org', defaultBranch: 'main', private: false, connected: false, notes: false, workflows: [{ file: 'deploy.yml', name: 'Deploy', role: 'watched', reason: '', startable: false, watched: false, filled: [] }], rules: [], uploads: [] },
    { name: 'OpenHD-SysUtils', owner: 'OpenHD', description: 'System utilities on the images', defaultBranch: 'dev-release', private: false, connected: false, notes: false, hint: x('Part of every image: add to release texts?', 'Teil jedes Images: in die Release-Texte aufnehmen?'),
      workflows: [{ file: 'build.yml', name: 'Build', role: 'watched', reason: '', startable: false, watched: false, filled: [] }], rules: [], uploads: [] },
    { name: 'Igor', owner: 'OpenHD', description: 'This server', defaultBranch: 'main', private: false, connected: false, notes: false, workflows: [], rules: [], uploads: [] },
    { name: 'OpenHD-Wiki', owner: 'OpenHD', description: 'Documentation', defaultBranch: 'main', private: false, connected: false, notes: false, workflows: [], rules: [], uploads: [] },
  ];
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
  const activity: Activity[] = [
    { at: ago(12), repo: 'OpenHD-ImageBuilder', kind: 'run-started', text: x('green started "Images 3.0" for 3.0.0', 'green hat „Images 3.0“ für 3.0.0 gestartet'), releaseId: 'r1' },
    { at: ago(38), repo: 'OpenHD-ImageBuilder', kind: 'published', text: x('Nightly 3.0.0-dev.20261209 published, 11 images', 'Nightly 3.0.0-dev.20261209 veröffentlicht, 11 Images'), releaseId: 'r3' },
    { at: ago(46), repo: 'OpenHD', kind: 'run-failed', text: x('Checks failed on dev-release: "build (x86)"', 'Checks auf dev-release rot: „build (x86)“'), link: 'https://github.com/OpenHD/OpenHD/actions/runs/901' },
    { at: ago(95), repo: 'OpenHD-ImageWriter', kind: 'published', text: x('Nightly 4.2.118 published, 5 files', 'Nightly 4.2.118 veröffentlicht, 5 Dateien'), releaseId: 'r6' },
    { at: ago(300), repo: 'OpenHD-ImageBuilder', kind: 'rejected', text: x('Upload refused: feature/mesh may only publish nightlies', 'Upload abgelehnt: feature/mesh darf nur Nightlies veröffentlichen') },
    { at: ago(320), repo: 'OpenHD-ImageBuilder', kind: 'run-failed', text: x('"Mesh test images" failed on feature/mesh', '„Mesh test images“ auf feature/mesh fehlgeschlagen'), link: 'https://github.com/OpenHD/OpenHD-ImageBuilder/actions/runs/29' },
    { at: ago(800), repo: 'OpenHD-ImageBuilder', kind: 'run-ok', text: x('Nightly 2.6.5-dev.12 built', 'Nightly 2.6.5-dev.12 gebaut') },
  ];
  return { repos, runs, activity };
}

@Injectable({ providedIn: 'root' })
export class IntegrationsStore {
  private readonly d = demo();
  readonly repos = signal<Repo[]>(this.d.repos);
  readonly runs = signal<Run[]>(this.d.runs);
  readonly activity = signal<Activity[]>(this.d.activity);
  readonly app = { slug: 'openhd-igor', org: 'OpenHD', allRepos: true, lastWebhook: ago(2), installUrl: 'https://github.com/organizations/OpenHD/settings/installations/191424642', appUrl: 'https://github.com/apps/openhd-igor' };
  /** Phase 3 is optional; shown so admins see what is missing */
  readonly checks = signal<AppCheck[]>([
    { id: 'installed', ok: true, label: x('App installed', 'App installiert'), detail: x('openhd-igor on OpenHD, all repositories', 'openhd-igor auf OpenHD, alle Repositories') },
    { id: 'key', ok: true, label: x('Private key stored', 'Private Key hinterlegt'), detail: x('Igor acts as the app, no admin needs to be signed in', 'Igor handelt als App, kein Admin muss angemeldet sein') },
    { id: 'webhook', ok: true, label: x('Webhooks arrive', 'Webhooks kommen an'), detail: x('last one 2 minutes ago; Igor also checks every 10 minutes in case one is lost', 'zuletzt vor 2 Minuten; Igor sieht außerdem alle 10 Minuten nach, falls einer verloren geht') },
    { id: 'actions', ok: true, label: x('May start workflows', 'Darf Workflows starten'), detail: x('Actions: read and write', 'Actions: lesen und schreiben') },
    { id: 'checks', ok: null, optional: true, label: x('Report back on GitHub', 'Rückmeldung auf GitHub'), detail: x('Checks: write is missing. Optional: an "Igor" check on commits and pull requests.', 'Checks: write fehlt. Optional: ein Check „Igor“ an Commits und Pull Requests.') },
  ]);
  readonly connected = computed(() => this.repos().filter(r => r.connected));
  readonly others = computed(() => this.repos().filter(r => !r.connected).sort((a, b) => +!!b.hint - +!!a.hint || a.name.localeCompare(b.name)));

  repo(name: string): Repo | undefined { return this.repos().find(r => r.name === name); }
  runsOf(name: string): Run[] { return this.runs().filter(r => r.repo === `OpenHD/${name}`); }
  /** The newest finished run on the default branch, per workflow; red if any is red */
  health(r: Repo): 'ok' | 'failed' | 'running' | 'none' {
    const own = this.runsOf(r.name).filter(x => x.branch === r.defaultBranch);
    if (own.some(x => runState(x) === 'running' || runState(x) === 'waiting')) return 'running';
    const latest = new Map<string, Run>();
    for (const x of own) if (x.status === 'completed' && !latest.has(x.workflow)) latest.set(x.workflow, x);
    if (!latest.size) return 'none';
    return [...latest.values()].some(x => runState(x) === 'failed') ? 'failed' : 'ok';
  }
  /** What needs someone, most urgent first */
  readonly attention = computed(() => {
    const out: { repo: string; icon: string; tone: 'no' | 'wait'; text: { en: string; de: string }; tab?: string }[] = [];
    for (const r of this.connected()) {
      if (this.health(r) === 'failed') {
        const red = this.runsOf(r.name).filter(x => x.branch === r.defaultBranch && x.status === 'completed');
        const streak = red.findIndex(x => runState(x) !== 'failed');
        const n = streak < 0 ? red.length : streak;
        out.push({ repo: r.name, icon: 'bi-x-octagon', tone: 'no', tab: 'runs', text: x(`${r.defaultBranch} is red${n > 1 ? ` for ${n} runs` : ''}`, `${r.defaultBranch} ist rot${n > 1 ? ` seit ${n} Läufen` : ''}`) });
      }
      const refused = r.uploads.find(u => !u.ok);
      if (refused && r.uploads.indexOf(refused) < 3) out.push({ repo: r.name, icon: 'bi-shield-x', tone: 'no', tab: 'publish', text: x(`Upload refused (${refused.branch})`, `Upload abgelehnt (${refused.branch})`) });
      if (r.usesToken) out.push({ repo: r.name, icon: 'bi-key', tone: 'wait', tab: 'publish', text: x('Still publishes with a copied token: switch to OIDC', 'Veröffentlicht noch mit kopiertem Schlüssel: auf OIDC umstellen') });
      if (r.hint) out.push({ repo: r.name, icon: 'bi-lightbulb', tone: 'wait', text: r.hint });
    }
    return out;
  });

  private change(name: string, f: (r: Repo) => Repo): void { this.repos.update(list => list.map(r => r.name === name ? f(r) : r)); }
  connect(name: string): void {
    this.change(name, r => ({ ...r, connected: true, workflows: r.workflows.map(w => ({ ...w, watched: true })) }));
    this.activity.update(a => [{ at: new Date().toISOString(), repo: name, kind: 'connected', text: x(`${name} connected`, `${name} verbunden`) }, ...a]);
  }
  disconnect(name: string): void { this.change(name, r => ({ ...r, connected: false, notes: false })); }
  setWorkflow(name: string, file: string, p: Partial<RepoWorkflow>): void { this.change(name, r => ({ ...r, workflows: r.workflows.map(w => w.file === file ? { ...w, ...p } : w) })); }
  setNotes(name: string, on: boolean, branch?: string): void { this.change(name, r => ({ ...r, notes: on, notesBranch: branch ?? r.notesBranch })); }
  setProduct(name: string, product: string | undefined): void { this.change(name, r => ({ ...r, product })); }
  setRules(name: string, rules: PublishRule[]): void { this.change(name, r => ({ ...r, rules })); }
  switchedToOidc(name: string): void { this.change(name, r => ({ ...r, usesToken: false })); }
}

/** The snippet a workflow needs to publish into Igor, without any secret */
export function snippet(product: string | undefined): string {
  return `permissions:
  id-token: write   # lets Igor see which repository and branch is uploading
  contents: read

steps:
  # … build …
  - uses: OpenHD/Igor/ci@main
    with:
      url: https://igor.openhdfpv.org
      version: \${{ inputs.version || format('3.0.0-dev.{0}', github.run_number) }}
      channel: \${{ inputs.channel || 'nightly' }}${product && product !== 'openhd' ? `\n      product: ${product}\n      device: <platform>` : `\n      device: <device>`}
      files: |
        deploy/*.img.xz`;
}
