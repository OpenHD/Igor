import { Injectable, computed, signal } from '@angular/core';

/**
 * Preview of the new release flow, with invented data only (nothing is sent):
 * runs (every CI build, kept by retention rules) are apart from releases; a release is a target such as 3.0.0
 * with stages (beta1, rc1 … final), each cut from the commit of a run and built with its version written in.
 */
export type RunStatus = 'ok' | 'failed' | 'running' | 'queued' | 'cancelled';
export type Trigger = 'push' | 'manual' | 'igor' | 'pr';
export type StageKind = 'beta' | 'rc' | 'final';
export type StageState = 'building' | 'testing' | 'out' | 'withdrawn';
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
}
export interface Confirmation { device: string; works: number; problems: number; }
export interface Stage {
  id: string; target: string; kind: StageKind; n: number; version: string; state: StageState;
  /** Run whose commit it was cut from, and the run that built it */
  from: string; run: string; commit: string; at: number; by: string; notes: string;
  confirmations: Confirmation[]; overrideReason?: string;
}
export interface Target {
  id: string; version: string; title: string; line: string; branch: string; state: TargetState;
  due?: string; releasedAt?: number; notes: string; problems: { open: number; blocking: number; fixed: number };
  /** Bugfix release of a line that is out already */
  fix?: boolean;
}
export type LineStatus = 'development' | 'stable' | 'maintenance' | 'ended';
/** A release line such as 3.0: its releases from the first beta to the last bugfix */
export interface Line { slug: string; name: string; status: LineStatus; branch: string; }
export const LINES: Line[] = [
  { slug: '3.0', name: '3.0 Albatros', status: 'development', branch: 'dev-release' },
  { slug: '2.6', name: '2.6', status: 'stable', branch: 'master' },
  { slug: '3.1', name: '3.1', status: 'development', branch: 'dev-release' },
  { slug: '2.5', name: '2.5', status: 'ended', branch: 'release/2.5' },
];
export interface RetentionRule { id: string; branch: string; keepCount: number; keepDays: number; enabled: boolean; }
export type Keep =
  | { why: 'stage'; stage: string } | { why: 'pinned' } | { why: 'newest'; n: number }
  | { why: 'young'; until: number } | { why: 'running' } | { why: 'tonight' };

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
      pinned: r.pinned, stage: r.stage, base: r.base, failedJob: status === 'failed' ? (r.failedJob ?? 'build (rock5b)') : undefined };
    runs.push(run); return run;
  };
  add({ branch: 'dev-release', at: now - 6 * 60_000, c: 0, status: 'running', minutes: 0 });
  add({ branch: 'dev-release', at: now - 3 * H, c: 1 });
  add({ branch: 'feature/pi5-encoder', base: 'dev-release', at: now - 5 * H, c: 0, trigger: 'pr', actor: 'raphael' });
  add({ branch: 'dev-release', at: now - 9 * H, c: 2, status: 'failed', failedJob: 'build (x20)' });
  const beta2run = add({ branch: 'dev-release', at: now - 26 * H, c: 3, trigger: 'igor', actor: 'green', version: '3.0.0-beta2', stage: 's-b2' });
  const beta2from = add({ branch: 'dev-release', at: now - 30 * H, c: 3 });
  add({ branch: 'master', at: now - 2 * D, c: 6 });
  add({ branch: 'feature/mesh', base: 'dev-release', at: now - 3 * D, c: 1, trigger: 'manual', actor: 'consti', pinned: true });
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
      notes: '### What changed since beta1\n\n- Telemetry over USB (#1361, @green)\n- X20 starts faster (#1358, @raphael)\n- Rock 5B records to the SD card (#1355, @consti)', confirmations: ok(3, 1) },
    { id: 's-b1', target: 't-300', kind: 'beta', n: 1, version: '3.0.0-beta1', state: 'testing', from: beta1from.id, run: beta1run.id, commit: beta1run.commit, at: now - 15 * D, by: 'green',
      notes: '### First beta of Albatros\n\n- New ground station stack\n- QOpenHD 3.0\n- Diagnostics to Igor', confirmations: ok(5) },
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
    { id: 'k1', branch: 'dev-release', keepCount: 10, keepDays: 0, enabled: true },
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

export function compareStage(a: Stage, b: Stage): number {
  const rank = { beta: 0, rc: 1, final: 2 };
  return rank[a.kind] - rank[b.kind] || a.n - b.n;
}

@Injectable({ providedIn: 'root' })
export class FlowStore {
  readonly now = Date.now();
  private readonly data = example(this.now);
  readonly runs = signal<Run[]>(this.data.runs);
  readonly stages = signal<Stage[]>(this.data.stages);
  readonly targets = signal<Target[]>(this.data.targets);
  readonly rules = signal<RetentionRule[]>(this.data.rules);
  /** Kept forever, whatever the rules say */
  readonly keepStages = signal(true);
  readonly keepPinned = signal(true);

  readonly lines = signal<Line[]>(LINES);
  line(slug: string): Line { return this.lines().find(l => l.slug === slug) ?? { slug, name: slug, status: 'development', branch: '' }; }
  target(id: string): Target | undefined { return this.targets().find(t => t.id === id); }
  run(id: string): Run | undefined { return this.runs().find(r => r.id === id); }
  stagesOf(target: string): Stage[] { return this.stages().filter(s => s.target === target).sort(compareStage); }
  /**
   * The target a run belongs to, and how that is known:
   * stage: Igor started it for a stage (its number is in the run title); hand: moved by someone;
   * branch: the target being worked on from its branch at that time; base: a feature branch, by the branch its pull request goes into.
   */
  targetOf(run: Run): { target?: Target; how: 'stage' | 'hand' | 'branch' | 'base' | 'none' } {
    const ts = this.targets();
    if (run.stage) { const s = this.stages().find(x => x.id === run.stage); return { target: ts.find(t => t.id === s?.target), how: 'stage' }; }
    if (run.target) return { target: ts.find(t => t.id === run.target), how: 'hand' };
    const pick = (branch: string) => ts.filter(t => t.branch === branch && (t.state !== 'released' || (t.releasedAt ?? 0) >= run.at))
      // The oldest one not yet out when the run was made: 2.6.5 before 2.6.6, 3.0.0 before 3.1.0
      .sort((a, b) => (a.state === 'released' ? 0 : 1) - (b.state === 'released' ? 0 : 1) || a.version.localeCompare(b.version, undefined, { numeric: true }))[0];
    const own = pick(run.branch); if (own) return { target: own, how: 'branch' };
    const base = run.base ? pick(run.base) : undefined; if (base) return { target: base, how: 'base' };
    return { how: 'none' };
  }
  move(run: Run, target: string | null): void { this.patchRun(run.id, { target: target ?? undefined }); }
  stageOfRun(run: Run): Stage | undefined { return this.stages().find(s => s.run === run.id || s.from === run.id); }

  /** The first active rule that fits the branch */
  ruleFor(branch: string): RetentionRule | undefined { return this.rules().find(r => r.enabled && branchFits(r.branch, branch)); }

  /** Why each run stays, or that it goes tonight */
  readonly keep = computed(() => {
    const out = new Map<string, Keep>(), stages = this.stages(), byBranch = new Map<string, Run[]>();
    for (const r of [...this.runs()].sort((a, b) => b.at - a.at)) byBranch.set(r.branch, [...(byBranch.get(r.branch) ?? []), r]);
    for (const [branch, list] of byBranch) {
      const rule = this.ruleFor(branch);
      let finished = 0;
      for (const r of list) {
        const stage = stages.find(s => s.run === r.id || s.from === r.id);
        if (r.status === 'running' || r.status === 'queued') { out.set(r.id, { why: 'running' }); continue; }
        finished++;
        if (stage && this.keepStages()) { out.set(r.id, { why: 'stage', stage: stage.version }); continue; }
        if (r.pinned && this.keepPinned()) { out.set(r.id, { why: 'pinned' }); continue; }
        if (!rule) { out.set(r.id, { why: 'newest', n: Infinity }); continue; }
        if (finished <= rule.keepCount) { out.set(r.id, { why: 'newest', n: rule.keepCount }); continue; }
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
        if (r.branch === t.branch && r.status === 'ok' && !r.stage) { if (!out.has(t.branch)) out.set(t.branch, r); break; }
    return out;
  });

  /** Next free version of a kind, e.g. 3.0.0-beta3 or 3.0.0-rc1 */
  nextVersion(t: Target, kind: StageKind): string {
    if (kind === 'final') return t.version;
    const n = Math.max(0, ...this.stagesOf(t.id).filter(s => s.kind === kind).map(s => s.n)) + 1;
    return `${t.version}-${kind}${n}`;
  }
  /** The kind a team most likely cuts next */
  nextKind(t: Target): StageKind {
    const s = this.stagesOf(t.id);
    if (t.fix && !s.length) return 'rc';
    return s.some(x => x.kind === 'rc') ? 'final' : s.length >= 2 ? 'rc' : 'beta';
  }
  /** Good runs a stage can be cut from, newest first */
  candidates(t: Target): Run[] { return this.runs().filter(r => r.branch === t.branch && r.status === 'ok' && !r.stage).sort((a, b) => b.at - a.at); }
  /** Commits between two runs on the same branch (invented: by run number) */
  commitsBetween(older: Run, newer: Run): number { return Math.max(0, Math.round((newer.number - older.number) * 1.5)); }

  // --- Actions (preview: only in this page) ---
  start(workflow: string, branch: string, actor = 'green'): Run {
    const wf = WORKFLOWS.find(w => w.id === workflow) ?? WORKFLOWS[0];
    const number = Math.max(...this.runs().map(r => r.number)) + 1, [commit, title] = COMMITS[number % COMMITS.length];
    const base = wf.id === 'images-3' ? '3.0.0' : '2.6.5';
    const run: Run = { id: 'run' + number, number, workflow: wf.name, repo: wf.repo, branch, commit, title, trigger: 'manual', actor, at: Date.now(), minutes: 0, status: 'queued', files: [], version: `${base}-dev.${number}` };
    this.runs.update(rs => [run, ...rs]);
    setTimeout(() => this.patchRun(run.id, { status: 'running' }), 1200);
    return run;
  }
  private patchRun(id: string, p: Partial<Run>): void { this.runs.update(rs => rs.map(r => r.id === id ? { ...r, ...p } : r)); }
  pin(run: Run): void { this.patchRun(run.id, { pinned: !run.pinned }); }

  /** Cut a stage: Igor builds the commit of [from] again, with the stage version written into the images */
  cut(t: Target, kind: StageKind, from: Run, notes: string, overrideReason?: string): Stage {
    const version = this.nextVersion(t, kind), n = kind === 'final' ? 0 : +version.replace(/.*\D/, '');
    const number = Math.max(...this.runs().map(r => r.number)) + 1, wf = WORKFLOWS.find(w => w.branches.includes(t.branch)) ?? WORKFLOWS[0];
    const id = 's' + Date.now();
    const run: Run = { id: 'run' + number, number, workflow: wf.name, repo: wf.repo, branch: from.branch, commit: from.commit, title: from.title, trigger: 'igor', actor: 'green',
      at: Date.now(), minutes: 0, status: 'running', files: [], version, stage: id };
    const stage: Stage = { id, target: t.id, kind, n, version, state: 'building', from: from.id, run: run.id, commit: from.commit, at: Date.now(), by: 'green', notes,
      confirmations: DEVICES.map(d => ({ device: d, works: 0, problems: 0 })), overrideReason };
    this.runs.update(rs => [run, ...rs]);
    this.stages.update(ss => [...ss, stage]);
    // The demo build takes a few seconds
    setTimeout(() => {
      this.patchRun(run.id, { status: 'ok', minutes: 41, files: files(version, wf.id === 'images-3' ? DEVICES : ['raspberry-pi-2-4', 'x86', 'zero3w']) });
      this.stages.update(ss => ss.map(s => s.id === id ? { ...s, state: kind === 'final' ? 'out' : 'testing' } : s));
      if (kind === 'final') this.targets.update(ts => ts.map(x => x.id === t.id ? { ...x, state: 'released', releasedAt: Date.now() } : x));
    }, 2500);
    if (t.state === 'planned') this.targets.update(ts => ts.map(x => x.id === t.id ? { ...x, state: 'development' } : x));
    return stage;
  }
  withdraw(s: Stage): void { this.stages.update(ss => ss.map(x => x.id === s.id ? { ...x, state: 'withdrawn' } : x)); }

  plan(version: string, title: string, branch: string, due: string): Target {
    const t: Target = { id: 't' + Date.now(), version, title, line: version.split('.').slice(0, 2).join('.'), branch, state: 'planned', due: due || undefined,
      notes: '', problems: { open: 0, blocking: 0, fixed: 0 }, fix: !/\.0$/.test(version) };
    this.targets.update(ts => [...ts, t]);
    return t;
  }
  saveNotes(t: Target, notes: string): void { this.targets.update(ts => ts.map(x => x.id === t.id ? { ...x, notes } : x)); }

  saveRule(rule: RetentionRule): void {
    this.rules.update(rs => rs.some(r => r.id === rule.id) ? rs.map(r => r.id === rule.id ? rule : r) : [...rs.filter(r => r.branch !== '*'), rule, ...rs.filter(r => r.branch === '*')]);
  }
  removeRule(id: string): void { this.rules.update(rs => rs.filter(r => r.id !== id)); }
  moveRule(id: string, by: number): void {
    this.rules.update(rs => {
      const i = rs.findIndex(r => r.id === id), j = i + by; if (i < 0 || j < 0 || j >= rs.length) return rs;
      const out = [...rs]; [out[i], out[j]] = [out[j], out[i]]; return out;
    });
  }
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
