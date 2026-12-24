import { Injectable, computed, inject, signal } from '@angular/core';
import { IMAGES, ReleaseStore } from '../admin/release-store';
import { TesterStore } from '../tester-store';
import { LIVE } from '../tester-live';
import { buildStamp, testerVersion } from '../tester-data';

export type RunStatus = 'ok' | 'failed' | 'running' | 'queued' | 'cancelled';
export type Trigger = 'push' | 'manual' | 'igor' | 'pr' | 'upload';
export type StageKind = 'beta' | 'rc' | 'final';
/** planned: only its name exists; failed: its build failed */
/** empty: its build is through, but none of its files came to Igor */
/** ready: built, nobody gets it yet. A final version always waits for a person, a beta or candidate only when devices are missing */
export type StageState = 'planned' | 'building' | 'failed' | 'empty' | 'ready' | 'testing' | 'out' | 'withdrawn';
/** Only a name so far: holds nothing up, can be dropped or built */
export const idle = (s: { state: StageState }) => s.state === 'planned' || s.state === 'empty';
export type TargetState = 'planned' | 'development' | 'released';

export interface RunFile { device: string; file: string; size: number; }
export interface Run {
  id: string; number: number; workflow: string; repo: string; branch: string; commit: string; title: string;
  trigger: Trigger; actor: string; at: number; minutes: number; status: RunStatus; files: RunFile[];
  /** Version written into the images: the dev stamp of an ordinary run, the stage version of a stage build */
  version: string;
  pinned?: boolean;
  /** Feature branches: the branch their pull request goes into, which decides the target */
  base?: string;
  /** Moved to another target by hand */
  target?: string;
  /** Built for this stage (Igor started it) */
  stage?: string;
  failedJob?: string;
  /** On GitHub */
  url?: string;
  /** Image runs: whether Igor has their exact package list (image-manifest); false means a stage cut from it gets the newest packages */
  packages?: boolean;
  /** What it is of; the images when left out */
  product?: string;
  /** A check, a component build or a pull request: makes nothing people get */
  check?: boolean;
  /** The beta or release candidate its title names, for builds started on GitHub */
  names?: { base: string; kind: StageKind; n: number; label: string };
}
/** A beta or release candidate built on GitHub that Igor does not offer */
export interface Outside { kind: StageKind; n: number; label: string; at: number; runs: Run[]; /** The run to take it from: the newest good one that built all images */ from?: Run; }
/** What to do next on a release, in one sentence and one button */
export interface NextStep { text: string; label?: string; icon?: string; query?: Record<string, string | null>; link?: string; wait?: boolean; warn?: boolean; }
export interface Confirmation { device: string; works: number; problems: number; ready?: boolean; }
export interface Stage {
  id: string; target: string; kind: StageKind; n: number; version: string; state: StageState;
  /** Run whose commit it was cut from, and the run that built it */
  from: string; run: string; commit: string; at: number; by: string; notes: string;
  confirmations: Confirmation[]; overrideReason?: string;
  /** Built with the exact packages of its run (image-manifest), not the newest ones */
  pinned?: boolean;
  /** Devices the version before it has files for and this one does not */
  missing?: string[];
  /** Devices it has checked files for */
  devices?: string[];
  /** Its build failed, but some files came: can still be let out */
  releasable?: boolean;
}
/** Can be let out by hand: built, or its build failed but some files came */
export const canGoOut = (s: Stage) => s.state === 'ready' || !!s.releasable;
/** Goes out only with a reason */
export const notWhole = (s: Stage) => s.state === 'failed' || !!s.missing?.length;
export interface Target {
  id: string; version: string; title: string; line: string; branch: string; state: TargetState;
  due?: string; releasedAt?: number; notes: string;
  /** Problems with this fix version (demo only so far) */
  problems?: { open: number; blocking: number; fixed: number };
  /** Bugfix release of a line that is out already */
  fix?: boolean;
  /** Live: highest numbers built on GitHub without Igor; the runs loaded here may not reach back that far */
  named?: Partial<Record<StageKind, number>>;
}
export type LineStatus = 'development' | 'stable' | 'maintenance' | 'ended';
/** A release line such as 3.0: its releases from the first beta to the last bugfix */
export interface Line { slug: string; name: string; status: LineStatus; branch: string; /** What its versions start with; the slug may be a name */ prefix?: string; }
export const LINES: Line[] = [
  { slug: '3.0', name: '3.0 Albatros', status: 'development', branch: 'dev-release' },
  { slug: '2.6', name: '2.6', status: 'stable', branch: 'master' },
  { slug: '3.1', name: '3.1', status: 'development', branch: 'dev-release' },
  { slug: '2.5', name: '2.5', status: 'ended', branch: 'release/2.5' },
];
export interface RetentionRule { id: string; branch: string; keepCount: number; keepDays: number; enabled: boolean; }
export type Keep =
  | { why: 'stage'; stage: string } | { why: 'pinned' } | { why: 'newest'; n: number }
  | { why: 'young'; until: number } | { why: 'running' } | { why: 'tonight' } | { why: 'removed' } | { why: 'nothing' };

const H = 3600_000, D = 24 * H;
export const DEVICES = ['raspberry-pi-2-4', 'raspberry-pi-5', 'x20', 'rock5b', 'zero3w', 'x86'];
export const DEVICE_NAMES: Record<string, string> = {
  'raspberry-pi-2-4': 'Raspberry Pi 2–4', 'raspberry-pi-5': 'Raspberry Pi 5', x20: 'Runcam WiFiLink (X20)', rock5b: 'Radxa Rock 5B', zero3w: 'Radxa Zero 3W', x86: 'x86 (Laptop)',
};
export const WORKFLOWS = [
  { id: 'images-3', name: 'Images 3.0', repo: 'OpenHD/OpenHD-ImageBuilder', file: 'update-image.yml', branches: ['dev-release', 'feature/mesh', 'feature/pi5-encoder'] },
  { id: 'images-2', name: 'Images 2.6', repo: 'OpenHD/OpenHD-ImageBuilder', file: 'eventbuild.yml', branches: ['master', 'release/2.6'] },
];
const COMMITS: [string, string, string][] = [
  ['9f3e1a2', 'Pi 5: hardware encoder for 1080p60', 'raphael'], ['77c0b41', 'Mesh: second ground station joins', 'consti'],
  ['c41d9e0', 'X20: faster start, no more black screen', 'raphael'], ['0ab55f3', 'Merge #1361: telemetry over USB', 'green'],
  ['e12c7aa', 'Rock 5B: recording to SD card', 'consti'], ['5d9b2c1', 'Update QOpenHD to 3.0.0-beta', 'green'],
  ['a3f0e88', 'Fix WiFi card detection on Zero 3W', 'raphael'], ['b72e119', 'Bump wfb-ng', 'green'],
  ['44aa0d3', 'OSD: new layout', 'someone'], ['d0c3b57', 'Logs: send diagnostics to Igor', 'green'],
  ['f8e21c4', 'Pi 4: lower latency profile', 'raphael'], ['19b7d02', 'Merge #1352: config cleanup', 'consti'],
];

function files(version: string, devices = DEVICES): RunFile[] {
  return devices.map((d, i) => ({ device: d, file: `openhd-${d}-${version}.img.xz`, size: 1.1e9 + i * 1.7e8 }));
}

function example(now: number) {
  const runs: Run[] = [];
  let n = 431;
  const add = (r: Partial<Run> & { branch: string; at: number; c: number }): Run => {
    const [commit, title, actor] = COMMITS[r.c % COMMITS.length];
    const wf = WORKFLOWS.find(w => w.branches.includes(r.branch)) ?? WORKFLOWS[0];
    const number = n--, status = r.status ?? 'ok';
    const base = wf.id === 'images-3' ? '3.0.0' : '2.6.5';
    const version = r.version ?? `${base}-dev.${number}`;
    const run: Run = { id: 'run' + number, number, workflow: wf.name, repo: wf.repo, branch: r.branch, commit, title, trigger: r.trigger ?? 'push', actor: r.actor ?? actor,
      at: r.at, minutes: r.minutes ?? 38 + (number % 9), status, files: status === 'ok' ? files(version, wf.id === 'images-3' ? DEVICES : ['raspberry-pi-2-4', 'x86', 'zero3w']) : [], version,
      pinned: r.pinned, stage: r.stage, base: r.base, packages: r.packages ?? status === 'ok', failedJob: status === 'failed' ? (r.failedJob ?? 'build (rock5b)') : undefined };
    runs.push(run); return run;
  };
  add({ branch: 'dev-release', at: now - 6 * 60_000, c: 0, status: 'running', minutes: 0 });
  add({ branch: 'dev-release', at: now - 3 * H, c: 1 });
  add({ branch: 'feature/pi5-encoder', base: 'dev-release', at: now - 5 * H, c: 0, trigger: 'pr', actor: 'raphael' });
  add({ branch: 'dev-release', at: now - 9 * H, c: 2, status: 'failed', failedJob: 'build (x20)' });
  const beta2run = add({ branch: 'dev-release', at: now - 26 * H, c: 3, trigger: 'igor', actor: 'green', version: '3.0.0-beta2', stage: 's-b2' });
  const beta2from = add({ branch: 'dev-release', at: now - 30 * H, c: 3 });
  add({ branch: 'master', at: now - 2 * D, c: 6 });
  add({ branch: 'feature/mesh', base: 'dev-release', at: now - 3 * D, c: 1, trigger: 'manual', actor: 'consti', pinned: true, packages: false });
  add({ branch: 'dev-release', at: now - 3.5 * D, c: 4 });
  add({ branch: 'dev-release', at: now - 4 * D, c: 5, status: 'cancelled' });
  add({ branch: 'feature/mesh', base: 'dev-release', at: now - 6 * D, c: 7 });
  for (let i = 0; i < 8; i++) add({ branch: 'dev-release', at: now - (5 + i * 1.3) * D, c: 8 + i, status: i === 3 ? 'failed' : 'ok' });
  const beta1run = add({ branch: 'dev-release', at: now - 15 * D, c: 9, trigger: 'igor', actor: 'green', version: '3.0.0-beta1', stage: 's-b1' });
  const beta1from = add({ branch: 'dev-release', at: now - 15.2 * D, c: 9 });
  add({ branch: 'master', at: now - 12 * D, c: 10 });
  add({ branch: 'feature/old-osd', at: now - 21 * D, c: 8 });
  add({ branch: 'feature/old-osd', at: now - 24 * D, c: 2 });
  const r264 = add({ branch: 'master', at: now - 370 * D, c: 11, trigger: 'igor', actor: 'green', version: '2.6.4', stage: 's-264' });
  const r264rc = add({ branch: 'master', at: now - 384 * D, c: 11, trigger: 'igor', actor: 'green', version: '2.6.4-rc1', stage: 's-264rc' });
  const r263 = add({ branch: 'master', at: now - 470 * D, c: 7, trigger: 'igor', actor: 'raphael', version: '2.6.3', stage: 's-263' });
  const r253 = add({ branch: 'release/2.5', at: now - 640 * D, c: 4, trigger: 'igor', actor: 'raphael', version: '2.5.3', stage: 's-253' });

  const ok = (works: number, problems = 0) => DEVICES.map((d, i) => ({ device: d, works: Math.max(0, works - (i % 3)), problems: i === 2 ? problems : 0 }));
  const stages: Stage[] = [
    { id: 's-b2', target: 't-300', kind: 'beta', n: 2, version: '3.0.0-beta2', state: 'testing', from: beta2from.id, run: beta2run.id, commit: beta2run.commit, at: now - 25 * H, by: 'green',
      notes: '### What changed since beta1\n\n- Telemetry over USB (#1361, @green)\n- X20 starts faster (#1358, @raphael)\n- Rock 5B records to the SD card (#1355, @consti)', confirmations: ok(3, 1), pinned: true },
    { id: 's-b1', target: 't-300', kind: 'beta', n: 1, version: '3.0.0-beta1', state: 'testing', from: beta1from.id, run: beta1run.id, commit: beta1run.commit, at: now - 15 * D, by: 'green',
      notes: '### First beta of Albatros\n\n- New ground station stack\n- QOpenHD 3.0\n- Diagnostics to Igor', confirmations: ok(5), pinned: true },
    { id: 's-264', target: 't-264', kind: 'final', n: 0, version: '2.6.4', state: 'out', from: r264rc.id, run: r264.id, commit: r264.commit, at: now - 370 * D, by: 'green',
      notes: '### Fixes\n\n- Zero 3W WiFi card detection\n- Lower latency on the Pi 4', confirmations: ok(4) },
    { id: 's-264rc', target: 't-264', kind: 'rc', n: 1, version: '2.6.4-rc1', state: 'out', from: r264rc.id, run: r264rc.id, commit: r264rc.commit, at: now - 384 * D, by: 'green',
      notes: '### Fixes\n\n- Zero 3W WiFi card detection\n- Lower latency on the Pi 4', confirmations: ok(4) },
    { id: 's-263', target: 't-263', kind: 'final', n: 0, version: '2.6.3', state: 'out', from: r263.id, run: r263.id, commit: r263.commit, at: now - 470 * D, by: 'raphael',
      notes: '### Fixes\n\n- Recording on the Pi 4', confirmations: ok(4) },
    { id: 's-253', target: 't-253', kind: 'final', n: 0, version: '2.5.3', state: 'out', from: r253.id, run: r253.id, commit: r253.commit, at: now - 640 * D, by: 'raphael',
      notes: '### Last 2.5 release', confirmations: ok(4) },
  ];
  const targets: Target[] = [
    { id: 't-300', version: '3.0.0', title: 'Albatros', line: '3.0', branch: 'dev-release', state: 'development', due: '2027-02-15',
      notes: '## Albatros\n\nThe new ground station, QOpenHD 3.0 and much more.', problems: { open: 7, blocking: 2, fixed: 23 } },
    { id: 't-265', version: '2.6.5', title: 'Fixes for 2.6', line: '2.6', branch: 'master', state: 'development', fix: true,
      notes: '', problems: { open: 2, blocking: 0, fixed: 4 } },
    { id: 't-264', version: '2.6.4', title: '', line: '2.6', branch: 'master', state: 'released', releasedAt: now - 370 * D, fix: true,
      notes: '', problems: { open: 0, blocking: 0, fixed: 6 } },
    { id: 't-263', version: '2.6.3', title: '', line: '2.6', branch: 'master', state: 'released', releasedAt: now - 470 * D, fix: true,
      notes: '', problems: { open: 0, blocking: 0, fixed: 3 } },
    { id: 't-253', version: '2.5.3', title: '', line: '2.5', branch: 'release/2.5', state: 'released', releasedAt: now - 640 * D, fix: true,
      notes: '', problems: { open: 0, blocking: 0, fixed: 2 } },
    { id: 't-310', version: '3.1.0', title: '', line: '3.1', branch: 'dev-release', state: 'planned', notes: '', problems: { open: 0, blocking: 0, fixed: 0 } },
  ];
  const rules: RetentionRule[] = [
    { id: 'k1', branch: 'dev-release', keepCount: 6, keepDays: 0, enabled: true },
    { id: 'k2', branch: 'master', keepCount: 5, keepDays: 0, enabled: true },
    { id: 'k3', branch: 'release/*', keepCount: 5, keepDays: 0, enabled: true },
    { id: 'k4', branch: '*', keepCount: 2, keepDays: 14, enabled: true },
  ];
  return { runs, stages, targets, rules };
}

/** dev-release fits dev-release; release/* fits release/2.6; * fits all */
export function branchFits(pattern: string, branch: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('*')) return branch.startsWith(pattern.slice(0, -1));
  return pattern === branch;
}

/** First x.y.z of a line by its prefix: 3.0.0 for 3.0 and 3.0.0, 4.0.0 for 4 */
export function firstVersion(prefix: string): string {
  const parts = prefix.split('.').filter(Boolean);
  return [...parts, '0', '0'].slice(0, Math.max(3, parts.length)).join('.');
}

export const RANK: Record<StageKind, number> = { beta: 0, rc: 1, final: 2 };
export function compareStage(a: Stage, b: Stage): number {
  return RANK[a.kind] - RANK[b.kind] || a.n - b.n;
}

/** As Igor sends them, see Runs.kt and Targets.kt */
interface ApiRun { key: string; runId: number | null; workflow: string | null; repo: string | null; title: string; branch: string | null; base: string | null;
  sha: string | null; event: string | null; actor: string | null; status: string; conclusion: string | null; url: string | null; createdAt: string; updatedAt: string;
  product: string; version: string | null; releaseId: string | null; files: { id: string; device: string | null; filename: string; size: number; trashed: boolean }[];
  pinned: boolean; targetId: string | null; assignedBy: 'STAGE' | 'HAND' | 'NAME' | 'BRANCH' | 'BASE' | 'NONE'; stageId: string | null; stageVersion: string | null;
  keep: { why: string; n: number | null; until: string | null; stage: string | null }; packages?: boolean | null;
  delivers?: boolean; names?: { base: string; kind: 'BETA' | 'RC'; number: number; label: string } | null; }
interface ApiStage { id: string; kind: 'BETA' | 'RC' | 'FINAL'; number: number; version: string; state: 'PLANNED' | 'BUILDING' | 'FAILED' | 'EMPTY' | 'READY' | 'TESTING' | 'OUT' | 'WITHDRAWN'; commit: string | null;
  fromRun: string | null; createdBy: string; createdAt: string; publishedAt: string | null; notes: string; overrideReason: string | null; files: number; withdrawnAt: string | null; buildRun: string | null; pinned?: boolean;
  missing?: string[]; devices?: string[]; releasable?: boolean; }
interface ApiTarget { id: string; product: string; version: string; title: string; line: string | null; branch: string | null; state: 'PLANNED' | 'DEVELOPMENT' | 'RELEASED';
  dueDate: string | null; notes: string; releasedAt: string | null; createdAt: string; fix: boolean; stages: ApiStage[];
  named?: Partial<Record<'BETA' | 'RC', number>>; }
interface ApiRetention { keepStageRuns: boolean; keepPinnedRuns: boolean; rules: { id: string | null; branch: string; keepCount: number; keepDays: number; enabled: boolean }[]; }
export interface FlowWorkflow { id: string; name: string; repo: string; branches: string[]; }
export type How = 'stage' | 'hand' | 'name' | 'branch' | 'base' | 'none';

const runStatus = (r: ApiRun): RunStatus => r.status !== 'completed' ? (['queued', 'waiting', 'requested', 'pending'].includes(r.status) ? 'queued' : 'running')
  : !r.conclusion || r.conclusion === 'success' ? 'ok' : ['cancelled', 'skipped', 'neutral'].includes(r.conclusion) ? 'cancelled' : 'failed';

/**
 * The release flow: runs (every CI build, kept by retention rules) apart from releases; a release is a target such as 3.0.0
 * with stages (beta1, rc1 … final), each cut from the commit of a run and built with its version written in.
 * Live from Igor; in the demo (development server) with invented data, in this page only.
 */
@Injectable({ providedIn: 'root' })
export class FlowStore {
  private readonly rs = inject(ReleaseStore);
  private readonly ts = inject(TesterStore);
  readonly live = LIVE;
  readonly now = Date.now();
  private readonly data = example(this.now);
  readonly runs = signal<Run[]>(this.live ? [] : this.data.runs);
  readonly stages = signal<Stage[]>(this.live ? [] : this.data.stages);
  readonly targets = signal<Target[]>(this.live ? [] : this.data.targets);
  readonly rules = signal<RetentionRule[]>(this.live ? [] : this.data.rules);
  /** Kept forever, whatever the rules say */
  readonly keepStages = signal(true);
  readonly keepPinned = signal(true);
  readonly error = signal('');
  readonly loaded = signal(!this.live);
  /** Also runs that make nothing people get: checks, component builds, pull requests */
  readonly checks = signal(false);
  showChecks(on: boolean): void { this.checks.set(on); void this.load(); }
  /** Live: what Igor says about each run */
  private readonly told = signal(new Map<string, { target?: string; how: How; keep: Keep }>());
  private readonly demoLines = signal<Line[]>(LINES);
  readonly lines = computed<Line[]>(() => !this.live ? this.demoLines() : this.rs.linesOf(IMAGES)
    .map(l => ({ slug: l.slug, name: l.name, status: l.status.toLowerCase() as LineStatus, branch: l.branch ?? '', prefix: l.prefix })));
  /** Workflows that may be started, with the branches seen */
  readonly workflows = computed<FlowWorkflow[]>(() => !this.live ? WORKFLOWS : this.rs.workflows().filter(w => w.dispatchable && w.buildsImages).map(w => ({
    id: w.id, name: w.name, repo: w.repo,
    branches: [...new Set([w.defaultRef, ...this.runs().filter(r => r.workflow === w.name).map(r => r.branch).filter(Boolean)])] })));

  /** Each load gets a number; an older one that finishes late does not overwrite a newer one */
  private loads = 0;
  /** Whether it worked; if not, [error] says why */
  async load(): Promise<boolean> {
    if (!this.live) return true;
    const load = ++this.loads;
    try {
      const [runs, targets, retention] = await Promise.all([
        this.rs.call<ApiRun[]>('GET', '/runs?checks=' + this.checks()), this.rs.call<ApiTarget[]>('GET', '/release-targets?product=' + IMAGES),
        this.rs.call<ApiRetention>('GET', '/run-retention'), this.rs.load()]);
      if (load !== this.loads) return true;
      this.runs.set(runs.map(r => this.toRun(r)));
      this.told.set(new Map(runs.map(r => [r.key, { target: r.targetId ?? undefined, how: r.assignedBy.toLowerCase() as How, keep: this.toKeep(r.keep) }])));
      this.targets.set(targets.map(t => ({ id: t.id, version: t.version, title: t.title, line: t.line ?? t.version.split('.').slice(0, 2).join('.'), branch: t.branch ?? '',
        state: t.state.toLowerCase() as TargetState, due: t.dueDate ?? undefined, releasedAt: t.releasedAt ? Date.parse(t.releasedAt) : undefined, notes: t.notes, fix: t.fix, named: t.named && { beta: t.named.BETA ?? 0, rc: t.named.RC ?? 0 } })));
      this.stages.set(targets.flatMap(t => t.stages.map(s => ({ id: s.id, target: t.id, kind: s.kind.toLowerCase() as StageKind, n: s.number, version: s.version,
        state: s.state.toLowerCase() as StageState, from: s.fromRun ?? '', run: s.buildRun ?? '', commit: (s.commit ?? '').slice(0, 7), at: Date.parse(s.publishedAt ?? s.createdAt),
        by: s.createdBy, notes: s.notes, confirmations: [], overrideReason: s.overrideReason ?? undefined, pinned: !!s.pinned,
        missing: s.missing ?? [], devices: s.devices ?? [], releasable: s.releasable }))));
      this.keepStages.set(retention.keepStageRuns); this.keepPinned.set(retention.keepPinnedRuns);
      this.rules.set(retention.rules.map((r, i) => ({ id: r.id ?? 'k' + i, branch: r.branch, keepCount: r.keepCount, keepDays: r.keepDays, enabled: r.enabled })));
      this.error.set(''); this.loaded.set(true);
      return true;
    } catch (e) { if (load !== this.loads) return true; this.rs.fail(e); this.error.set(this.rs.error()); return false; }
  }
  private toRun(r: ApiRun): Run {
    const created = Date.parse(r.createdAt), status = runStatus(r);
    return { id: r.key, number: r.runId ?? NaN, workflow: r.workflow ?? this.ts.l('Upload', 'Upload'), repo: r.repo ?? '', branch: r.branch ?? '', commit: (r.sha ?? '').slice(0, 7),
      title: r.title, trigger: !r.event ? 'upload' : r.event === 'push' ? 'push' : r.event.startsWith('pull_request') ? 'pr' : r.stageId ? 'igor' : 'manual', actor: r.actor ?? '',
      at: created, minutes: status === 'running' || status === 'queued' ? 0 : Math.max(0, Math.round((Date.parse(r.updatedAt) - created) / 60_000)), status,
      files: r.files.filter(f => !f.trashed).map(f => ({ device: f.device ?? '', file: f.filename, size: f.size })), version: r.version ?? '', pinned: r.pinned, packages: r.packages ?? undefined,
      base: r.base ?? undefined, target: r.assignedBy === 'HAND' ? r.targetId ?? undefined : undefined, stage: r.stageId ?? undefined, url: r.url ?? undefined,
      product: r.product, check: r.delivers === false, names: r.names ? { base: r.names.base, kind: r.names.kind.toLowerCase() as StageKind, n: r.names.number, label: r.names.label } : undefined };
  }
  private toKeep(k: ApiRun['keep']): Keep {
    switch (k.why) {
      case 'STAGE': return { why: 'stage', stage: k.stage ?? '' };
      case 'PINNED': return { why: 'pinned' };
      case 'NEWEST': return { why: 'newest', n: k.n ?? Infinity };
      case 'YOUNG': return { why: 'young', until: Date.parse(k.until ?? '') };
      case 'TONIGHT': return { why: 'tonight' };
      case 'REMOVED': return { why: 'removed' };
      case 'RUNNING': return { why: 'running' };
      case 'KEPT': return { why: 'newest', n: Infinity };
      default: return { why: 'nothing' };
    }
  }

  line(slug: string): Line { return this.lines().find(l => l.slug === slug) ?? { slug, name: slug, status: 'development', branch: '' }; }
  target(id: string): Target | undefined { return this.targets().find(t => t.id === id); }
  run(id: string): Run | undefined { return this.runs().find(r => r.id === id); }
  stagesOf(target: string): Stage[] { return this.stages().filter(s => s.target === target).sort(compareStage); }
  /** What testers confirmed per device for a stage; live from the tester module, for the builds it holds now */
  confirmations(s: Stage): Confirmation[] {
    if (!this.live) return s.confirmations;
    const files = this.rs.releases().find(r => r.id === s.id)?.files ?? [];
    return this.ts.readiness(testerVersion(s.version), buildStamp(files)).map(x => ({ device: x.device, works: x.works, problems: x.blockers.length, ready: x.ready }));
  }
  confirmed(c: Confirmation): boolean { return c.ready ?? (c.works >= 3 && !c.problems); }
  /**
   * The target a run belongs to, and how that is known:
   * stage: Igor started it for a stage (its number is in the run title); hand: moved by someone;
   * branch: the target being worked on from its branch at that time; base: a feature branch, by the branch its pull request goes into.
   */
  targetOf(run: Run): { target?: Target; how: How } {
    const ts = this.targets();
    if (this.live) { const x = this.told().get(run.id); return x ? { target: x.target ? ts.find(t => t.id === x.target) : undefined, how: x.target ? x.how : 'none' } : { how: 'none' }; }
    if (run.stage) { const s = this.stages().find(x => x.id === run.stage); return { target: ts.find(t => t.id === s?.target), how: 'stage' }; }
    if (run.target) return { target: ts.find(t => t.id === run.target), how: 'hand' };
    const pick = (branch: string) => ts.filter(t => t.branch === branch && (t.state !== 'released' || (t.releasedAt ?? 0) >= run.at))
      // The oldest one not yet out when the run was made: 2.6.5 before 2.6.6, 3.0.0 before 3.1.0
      .sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }))[0];
    const own = pick(run.branch); if (own) return { target: own, how: 'branch' };
    const base = run.base ? pick(run.base) : undefined; if (base) return { target: base, how: 'base' };
    return { how: 'none' };
  }
  stageOfRun(run: Run): Stage | undefined { return this.stages().find(s => s.run === run.id || s.from === run.id); }

  /** The first active rule that fits the branch */
  ruleFor(branch: string): RetentionRule | undefined { return this.rules().find(r => r.enabled && branchFits(r.branch, branch)); }

  /** Why each run stays, or that it goes tonight; live as Igor says (after saving the rules) */
  readonly keep = computed(() => {
    const out = new Map<string, Keep>();
    if (this.live) { for (const [k, v] of this.told()) out.set(k, v.keep); return out; }
    const stages = this.stages(), byBranch = new Map<string, Run[]>();
    for (const r of [...this.runs()].sort((a, b) => b.at - a.at)) byBranch.set(r.branch, [...(byBranch.get(r.branch) ?? []), r]);
    for (const [branch, list] of byBranch) {
      const rule = this.ruleFor(branch);
      let counted = 0;
      for (const r of list) {
        const stage = stages.find(s => s.run === r.id || s.from === r.id);
        if (r.status === 'running' || r.status === 'queued') { out.set(r.id, { why: 'running' }); continue; }
        if (r.stage) { out.set(r.id, { why: 'stage', stage: r.version }); continue; }
        if (!r.files.length) { out.set(r.id, { why: 'nothing' }); continue; }
        if (stage && this.keepStages()) { out.set(r.id, { why: 'stage', stage: stage.version }); continue; }
        if (r.pinned && this.keepPinned()) { out.set(r.id, { why: 'pinned' }); continue; }
        if (!rule) { out.set(r.id, { why: 'newest', n: Infinity }); continue; }
        if (++counted <= rule.keepCount) { out.set(r.id, { why: 'newest', n: rule.keepCount }); continue; }
        const until = r.at + rule.keepDays * D;
        out.set(r.id, until > this.now ? { why: 'young', until } : { why: 'tonight' });
      }
    }
    return out;
  });
  readonly goingTonight = computed(() => this.runs().filter(r => this.keep().get(r.id)?.why === 'tonight'));

  /** What testers on "development" get: the newest good run of the branch of a target in development */
  readonly devRun = computed(() => {
    const out = new Map<string, Run>();
    for (const t of this.targets().filter(x => x.state === 'development'))
      for (const r of [...this.runs()].sort((a, b) => b.at - a.at))
        if (this.ofImages(r) && r.branch === t.branch && r.status === 'ok' && !r.stage && r.files.length) { if (!out.has(t.branch)) out.set(t.branch, r); break; }
    return out;
  });

  /** A run that built images people can get */
  ofImages(r: Run): boolean { return (r.product ?? IMAGES) === IMAGES && !r.check; }
  /** Betas and release candidates of a release that were built on GitHub and are not in Igor, in order */
  outside(t: Target): Outside[] {
    const have = new Set(this.stagesOf(t.id).filter(s => !idle(s)).map(s => s.kind + s.n)), found = new Map<string, Outside>();
    for (const r of [...this.runs()].sort((a, b) => b.at - a.at)) {
      const x = r.names; if (!x || r.stage || x.base !== t.version || have.has(x.kind + x.n)) continue;
      const o = found.get(x.kind + x.n) ?? { kind: x.kind, n: x.n, label: x.label, at: r.at, runs: [] };
      o.runs.push(r); found.set(x.kind + x.n, o);
    }
    for (const o of found.values()) { const good = o.runs.filter(r => r.status === 'ok'); o.from = good.find(r => r.title.includes('(all)')) ?? good[0]; }
    return [...found.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind] || a.n - b.n);
  }
  /** Next version of a kind, e.g. 3.0.0-beta3 or 3.0.0-rc1. As Igor counts (Targets.kt): those built on GitHub count too; taken from one of them it keeps its number. */
  nextVersion(t: Target, kind: StageKind, from?: Run): string {
    if (kind === 'final') return t.version;
    const taken = this.stagesOf(t.id).filter(s => s.kind === kind && !idle(s)).map(s => s.n);
    const own = from?.names?.base === t.version && from.names.kind === kind ? from.names.n : undefined;
    const n = own !== undefined && !taken.includes(own) ? own : Math.max(0, ...taken, ...t.named ? [t.named[kind] ?? 0] : this.runs().filter(r => !r.stage && r.names?.base === t.version && r.names.kind === kind).map(r => r.names!.n)) + 1;
    return `${t.version}-${kind}${n}`;
  }
  /** The kind a team most likely builds next */
  nextKind(t: Target): StageKind {
    const s = this.stagesOf(t.id).filter(x => x.state !== 'withdrawn' && !idle(x));
    if (s.some(x => x.kind === 'rc' && x.state === 'testing')) return 'final';
    if ((t.fix && !s.length) || s.some(x => x.kind === 'rc') || this.outside(t).some(x => x.kind === 'rc')) return 'rc';
    return s.length >= 2 ? 'rc' : 'beta';
  }
  /** One sentence on where a release stands, and the one button that brings it on */
  nextStep(t: Target): NextStep | null {
    if (t.state === 'released') return null;
    const l = this.ts.l.bind(this.ts), de = this.ts.s().lang === 'de', when = (at: number) => ago(at, Date.now(), de);
    const stages = this.stagesOf(t.id).filter(s => s.state !== 'withdrawn');
    const failed = stages.find(s => s.state === 'failed'), building = stages.find(s => s.state === 'building'), ready = stages.find(s => s.state === 'ready'), testing = stages.filter(s => s.state === 'testing').at(-1);
    if (failed) return { warn: true, text: l(`The build of ${failed.version} failed. Withdraw it, then build it again.`, `Der Build von ${failed.version} ist fehlgeschlagen. Zieh ihn zurück und baue neu.`),
      label: l('Look at it', 'Ansehen'), icon: 'bi-wrench', query: { stage: failed.id } };
    if (building) return { wait: true, text: building.kind === 'final'
      ? l(`${building.version} is being built since ${when(building.at)}. Nobody gets it before you release it.`, `${building.version} wird gebaut (${when(building.at)} gestartet). Niemand bekommt es, bevor du es freigibst.`)
      : l(`${building.version} is being built since ${when(building.at)}. Testers get it once all images are here and checked.`, `${building.version} wird gebaut (${when(building.at)} gestartet). Tester bekommen es, sobald alle Images da und geprüft sind.`) };
    if (ready) {
      const names = (ready.missing ?? []).map(d => DEVICE_NAMES[d] ?? d).join(', '), look = { label: l('Look at it', 'Ansehen'), icon: 'bi-eye', query: { stage: ready.id } };
      if (names) return { ...look, warn: true, text: l(`${ready.version} is built, but there is nothing for ${names}. Decide whether it goes out anyway.`, `${ready.version} ist gebaut, aber für ${names} fehlt etwas. Entscheide, ob es trotzdem rausgeht.`) };
      if (ready.kind !== 'final') return { wait: true, text: l(`${ready.version} is built and complete. Testers get it in a moment.`, `${ready.version} ist gebaut und vollständig. Tester bekommen es gleich.`) };
      return { ...look, label: l(`Check and release ${ready.version}`, `${ready.version} prüfen und freigeben`), icon: 'bi-rocket-takeoff', text: l(`${ready.version} is built and complete. Nobody has it yet: you release it.`, `${ready.version} ist gebaut und vollständig. Noch hat es niemand: Du gibst es frei.`) };
    }
    const out = this.outside(t).filter(x => x.from).at(-1);
    if (out && (!testing || RANK[out.kind] > RANK[testing.kind] || (out.kind === testing.kind && out.n > testing.n))) {
      const v = this.nextVersion(t, out.kind, out.from);
      return { warn: true, text: l(`${out.label} was built on GitHub ${when(out.at)}, but Igor does not offer it: testers cannot get it here.`, `${out.label} wurde ${when(out.at)} auf GitHub gebaut, aber Igor bietet es nicht an: Tester bekommen es hier nicht.`),
        label: l(`Build ${v} for testers`, `${v} für Tester bauen`), icon: 'bi-people', query: { cut: out.kind, from: out.from!.id } };
    }
    const kind = this.nextKind(t), v = this.nextVersion(t, kind);
    if (kind === 'final') return { text: l(`Testers have ${testing!.version} since ${when(testing!.at)}. When it holds, build the final version from it.`, `Tester haben ${testing!.version} (${when(testing!.at)}). Wenn es sich bewährt, bau daraus die finale Version.`),
      label: l(`Build the final ${v}`, `Finale ${v} bauen`), icon: 'bi-hammer', query: { cut: kind } };
    const newest = this.candidates(t)[0];
    if (!newest) return { text: l(`No finished build from ${t.branch || 'its branch'} yet.`, `Noch kein fertiger Build aus ${t.branch || 'seinem Branch'}.`), label: l('To the builds', 'Zu den Builds'), icon: 'bi-hammer', link: '/test/team/releases/runs' };
    return { text: testing ? l(`Testers have ${testing.version}; the newest build is from ${when(newest.at)}.`, `Tester haben ${testing.version}; der neueste Build ist ${when(newest.at)} fertig geworden.`)
      : l(`Testers have nothing of it yet; the newest build is from ${when(newest.at)}.`, `Tester haben noch nichts davon; der neueste Build ist ${when(newest.at)} fertig geworden.`),
      label: l(`Build ${v} for testers`, `${v} für Tester bauen`), icon: 'bi-people', query: { cut: kind } };
  }
  /** Good runs a stage can be made from, newest first: of the release's branch, and feature branches that belong to it */
  candidates(t: Target): Run[] {
    return this.runs().filter(r => this.ofImages(r) && r.status === 'ok' && !r.stage && !!r.commit && (r.branch === t.branch || this.targetOf(r).target?.id === t.id)).sort((a, b) => b.at - a.at);
  }
  /** Commits between two runs on the same branch; only known in the demo (invented: by run number) */
  commitsBetween(older: Run, newer: Run): number { return this.live ? -1 : Math.max(0, Math.round((newer.number - older.number) * 1.5)); }

  private async act(demo: () => void, live: () => Promise<unknown>): Promise<boolean> {
    try { if (this.live) { await live(); await this.load(); } else { demo(); this.error.set(''); } return true; }
    catch (e) { this.rs.fail(e); this.error.set(this.rs.error()); return false; }
  }

  // --- Actions ---
  async start(workflow: string, branch: string): Promise<boolean> {
    return this.act(() => {
      const wf = WORKFLOWS.find(w => w.id === workflow) ?? WORKFLOWS[0];
      const number = Math.max(...this.runs().map(r => r.number)) + 1, [commit, title] = COMMITS[number % COMMITS.length];
      const base = wf.id === 'images-3' ? '3.0.0' : '2.6.5';
      const run: Run = { id: 'run' + number, number, workflow: wf.name, repo: wf.repo, branch, commit, title, trigger: 'manual', actor: 'green', at: Date.now(), minutes: 0, status: 'queued', files: [], version: `${base}-dev.${number}` };
      this.runs.update(rs => [run, ...rs]);
      setTimeout(() => this.patchRun(run.id, { status: 'running' }), 1200);
    }, async () => { await this.rs.call('POST', `/ci-workflows/${workflow}/dispatch`, { ref: branch, inputs: {} }); await this.rs.call('POST', '/ci-runs/refresh'); });
  }
  private patchRun(id: string, p: Partial<Run>): void { this.runs.update(rs => rs.map(r => r.id === id ? { ...r, ...p } : r)); }
  pin(run: Run): Promise<boolean> {
    return this.act(() => this.patchRun(run.id, { pinned: !run.pinned }), () => this.rs.call('POST', `/runs/${encodeURIComponent(run.id)}/pin`, { pinned: !run.pinned }));
  }
  move(run: Run, target: string | null): Promise<boolean> {
    return this.act(() => this.patchRun(run.id, { target: target ?? undefined }), () => this.rs.call('POST', `/runs/${encodeURIComponent(run.id)}/target`, { targetId: target }));
  }

  /** Cut a stage: Igor builds the images again with the exact packages of [from] (the final one: of the last release candidate), with the stage version written in. Returns the stage and what happens. */
  async cut(t: Target, kind: StageKind, from: Run | undefined, notes: string, overrideReason?: string): Promise<{ id: string; message: string } | null> {
    if (this.live) {
      try {
        const r = await this.rs.call<{ stage: ApiStage; started: boolean; message: string }>('POST', `/release-targets/${t.id}/stages`,
          { kind: kind.toUpperCase(), fromRun: kind === 'final' ? null : from?.id, notes, overrideReason: overrideReason || null });
        await this.load();
        return { id: r.stage.id, message: r.message };
      } catch (e) { this.rs.fail(e); this.error.set(this.rs.error()); return null; }
    }
    if (!from) return null;
    const version = this.nextVersion(t, kind), n = kind === 'final' ? 0 : +version.replace(/.*\D/, '');
    const number = Math.max(...this.runs().map(r => r.number)) + 1, wf = WORKFLOWS.find(w => w.branches.includes(t.branch)) ?? WORKFLOWS[0];
    const id = 's' + Date.now();
    const run: Run = { id: 'run' + number, number, workflow: wf.name, repo: wf.repo, branch: from.branch, commit: from.commit, title: from.title, trigger: 'igor', actor: 'green',
      at: Date.now(), minutes: 0, status: 'running', files: [], version, stage: id };
    const stage: Stage = { id, target: t.id, kind, n, version, state: 'building', from: from.id, run: run.id, commit: from.commit, at: Date.now(), by: 'green', notes,
      confirmations: DEVICES.map(d => ({ device: d, works: 0, problems: 0 })), overrideReason, pinned: true };
    this.runs.update(rs => [run, ...rs]);
    this.stages.update(ss => [...ss, stage]);
    // The demo build takes a few seconds
    setTimeout(() => {
      this.patchRun(run.id, { status: 'ok', minutes: 41, files: files(version, wf.id === 'images-3' ? DEVICES : ['raspberry-pi-2-4', 'x86', 'zero3w']) });
      this.stages.update(ss => ss.map(s => s.id === id ? { ...s, state: kind === 'final' ? 'ready' : 'testing' } : s));
    }, 2500);
    if (t.state === 'planned') this.targets.update(ts => ts.map(x => x.id === t.id ? { ...x, state: 'development' } : x));
    return { id, message: '' };
  }
  /** Lets a built stage out: the final version to everyone, others to testers. Not whole: with a reason */
  letOut(s: Stage, reason?: string): Promise<boolean> {
    return this.act(() => {
      this.stages.update(ss => ss.map(x => x.id === s.id ? { ...x, state: s.kind === 'final' ? 'out' : 'testing', overrideReason: reason || x.overrideReason } : x));
      if (s.kind === 'final') this.targets.update(ts => ts.map(x => x.id === s.target ? { ...x, state: 'released', releasedAt: Date.now() } : x));
    }, () => this.rs.call('POST', `/release-targets/${s.target}/stages/${s.id}/release`, { reason: reason || null }));
  }
  withdraw(s: Stage): Promise<boolean> {
    return this.act(() => this.stages.update(ss => ss.map(x => x.id === s.id ? { ...x, state: 'withdrawn' } : x)),
      () => this.rs.call('POST', `/release-targets/${s.target}/stages/${s.id}/withdraw`));
  }

  async plan(version: string, title: string, branch: string, due: string): Promise<string | null> {
    if (this.live) {
      try {
        const t = await this.rs.call<ApiTarget>('POST', '/release-targets', { product: IMAGES, version, title, branch, dueDate: due || null });
        await this.load(); return t.id;
      } catch (e) { this.rs.fail(e); this.error.set(this.rs.error()); return null; }
    }
    const t: Target = { id: 't' + Date.now(), version, title, line: version.split('.').slice(0, 2).join('.'), branch, state: 'planned', due: due || undefined,
      notes: '', problems: { open: 0, blocking: 0, fixed: 0 }, fix: !/\.0$/.test(version) };
    this.targets.update(ts => [...ts, t]);
    return t.id;
  }
  saveNotes(t: Target, notes: string): Promise<boolean> {
    return this.act(() => this.targets.update(ts => ts.map(x => x.id === t.id ? { ...x, notes } : x)), () => this.rs.call('PUT', `/release-targets/${t.id}`, { notes }));
  }
  remove(t: Target): Promise<boolean> {
    return this.act(() => this.targets.update(ts => ts.filter(x => x.id !== t.id)), () => this.rs.call('DELETE', `/release-targets/${t.id}`));
  }

  // Retention: changed here, then saved as a whole (live)
  private persist(): Promise<boolean> {
    return this.act(() => undefined, () => this.rs.call('PUT', '/run-retention', { keepStageRuns: this.keepStages(), keepPinnedRuns: this.keepPinned(),
      rules: this.rules().map(r => ({ branch: r.branch, keepCount: r.keepCount, keepDays: r.keepDays, enabled: r.enabled })) }));
  }
  setKeepStages(on: boolean): Promise<boolean> { this.keepStages.set(on); return this.persist(); }
  setKeepPinned(on: boolean): Promise<boolean> { this.keepPinned.set(on); return this.persist(); }
  saveRule(rule: RetentionRule): Promise<boolean> {
    this.rules.update(rs => rs.some(r => r.id === rule.id) ? rs.map(r => r.id === rule.id ? rule : r) : [...rs.filter(r => r.branch !== '*'), rule, ...rs.filter(r => r.branch === '*')]);
    return this.persist();
  }
  /** The usual rules, for a start */
  useSuggestion(): Promise<boolean> { this.rules.set(example(this.now).rules); return this.persist(); }
  removeRule(id: string): Promise<boolean> { this.rules.update(rs => rs.filter(r => r.id !== id)); return this.persist(); }
  moveRule(id: string, by: number): Promise<boolean> {
    this.rules.update(rs => {
      const i = rs.findIndex(r => r.id === id), j = i + by; if (i < 0 || j < 0 || j >= rs.length) return rs;
      const out = [...rs]; [out[i], out[j]] = [out[j], out[i]]; return out;
    });
    return this.persist();
  }
  /** Live: what goes tonight, now */
  applyRetention(): Promise<boolean> { return this.act(() => this.runs.update(rs => rs.filter(r => this.keep().get(r.id)?.why !== 'tonight')), () => this.rs.call('POST', '/run-retention/apply')); }
}

export function ago(at: number, now: number, de: boolean): string {
  const m = Math.round((now - at) / 60_000);
  if (m < 1) return de ? 'gerade eben' : 'just now';
  if (m < 60) return de ? `vor ${m} Min.` : `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return de ? `vor ${h} Std.` : `${h} h ago`;
  const d = Math.round(h / 24); if (d === 1) return de ? 'gestern' : 'yesterday';
  if (d < 60) return de ? `vor ${d} Tagen` : `${d} days ago`;
  return new Date(at).toISOString().slice(0, 10);
}
export function gb(bytes: number): string { return (bytes / 1e9).toFixed(1) + ' GB'; }
