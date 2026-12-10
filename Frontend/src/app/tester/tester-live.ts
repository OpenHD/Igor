import { Injectable, effect, inject, isDevMode, signal, untracked } from '@angular/core';
import { ConfigService } from '../services/config.service';
import { ModuleStore } from './modules';
import { Attachment, Line, Version, goLive, setLines } from './tester-data';
import type { State } from './tester-store';
import { Entry, Kind, TEAM_KINDS, entriesOf, splitKey, teamState, without } from './tester-sync';

/**
 * Live: what testers say is sent to Igor. Demo: example data, nothing is sent. A development server shows the demo.
 * ?demo or ?live at the end of an address switches, for this browser tab.
 */
export const LIVE: boolean = (() => {
  if (typeof window === 'undefined') return false;
  const q = new URLSearchParams(location.search), wish = q.has('demo') ? 'demo' : q.has('live') ? 'live' : '';
  try {
    if (wish) sessionStorage.setItem('igor-tester-mode', wish);
    return (wish || sessionStorage.getItem('igor-tester-mode') || (isDevMode() ? 'demo' : 'live')) === 'live';
  } catch { return (wish || (isDevMode() ? 'demo' : 'live')) === 'live'; }
})();

const TOKEN = 'igor-tester-token', SENT = 'igor-tester-sent', VERSIONS = 'igor-tester-versions', LINES = 'igor-tester-lines';
export interface Invite { id: string; code: string; label: string; expiresAt: string; joined: number; }
/** A diagnostic report, as /api/tester-team/reports gives it */
export interface DiagReport { id: string; code: string; source: string; version: string; board: string; side: string; crash: boolean; signature: string; fingerprint: string;
  state: DiagState; problem: string; fixedIn: string; note: string; tester: string | null; bundleName: string; bundleSize: number; bundleAt: string | null; createdAt: string; similar: number;
  manifest: { text?: string; contact?: string; app?: { name?: string; version?: string }; platform?: Record<string, string>; hardware?: Record<string, string[]>; files?: { name: string; size: number; what: string }[] }; }
export type DiagState = 'NEW' | 'SEEN' | 'LINKED' | 'FIXED' | 'IGNORED';
export interface DiagChange { state?: DiagState; problem?: string; fixedIn?: string; note?: string; }
export interface Member { id: string; name: string; invitedBy: string; createdAt: string; entries: number; }
interface ServerVersion { id: string; stable: boolean; date: string; files: { name: string; imageId: string }[]; build?: string | null; line?: string | null; lineName?: string | null; lineStatus?: string | null; }
interface Connected { get(): State; set(patch: Partial<State>): void; removed(): void; }
const read = (key: string): string => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
const write = (key: string, value: string): void => { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key); } catch { /* private mode */ } };

/** The connection between the tester pages and Igor. Does nothing in the demo. */
@Injectable({ providedIn: 'root' })
export class TesterLive {
  private readonly config = inject(ConfigService);
  private readonly modules = inject(ModuleStore);
  /** What other testers said. */
  readonly others = signal<Entry[]>([]);
  /** Logged in to Igor as an admin. */
  readonly team = signal(false);
  /** Signed in, but Igor could not say whether this is the team (it failed, it did not refuse) */
  readonly teamUnknown = signal(false);
  /** Signed out: neither team nor unknown */
  leaveTeam(): void { this.team.set(false); this.teamUnknown.set(false); }
  readonly problem = signal<'' | 'offline' | 'refused'>('');
  private token = read(TOKEN);
  /** What Igor has, as it was sent. Own entries are kept for the next visit. */
  private sent = new Map<string, string>();
  /** What the team said has been loaded once. Before that, a copy from the last visit must not be sent. */
  private teamLoaded = false;
  private store?: Connected;
  private started?: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    // Switched on again (here or by another owner): connect, and take the versions and lines as they are now
    let was = this.modules.tester();
    effect(() => {
      const on = this.modules.tester();
      if (on && !was && LIVE) untracked(() => void this.start().then(() => Promise.all([this.refreshVersions(), this.refresh()])));
      was = on;
    });
  }

  connect(store: Connected): void { this.store = store; }
  /** Once, before the first page is shown; with the tester module off only once it is switched on */
  start(): Promise<void> {
    if (!LIVE) return Promise.resolve();
    if (!this.modules.tester()) return Promise.resolve();
    return this.started ??= this.begin();
  }
  private async begin(): Promise<void> {
    this.loadSent();
    await Promise.all([this.versions(), this.lineList(), this.refresh()]);
    setInterval(() => document.visibilityState === 'visible' && this.modules.tester() && this.refresh(), 30_000);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.modules.tester() && this.refresh());
  }
  /** After a change of the lines in the admin pages: versions and lines again, without reloading the page */
  refreshVersions(): Promise<void> { return LIVE && this.modules.tester() ? Promise.all([this.versions(), this.lineList()]).then(() => undefined) : Promise.resolve(); }
  private async lineList(): Promise<void> {
    try { const r = await this.call('GET', '/tester/lines'); if (r.ok) write(LINES, JSON.stringify(await r.json())); } catch { /* the last known ones */ }
    try { setLines(JSON.parse(read(LINES) || '[]') as Line[]); } catch { /* none yet */ }
  }
  private async versions(): Promise<void> {
    try { const r = await this.call('GET', '/tester/versions'); if (r.ok) write(VERSIONS, JSON.stringify(await r.json())); } catch { /* the last known ones */ }
    let list: ServerVersion[] = [];
    try { list = JSON.parse(read(VERSIONS) || '[]'); } catch { /* none yet */ }
    const day = (d: string, lang: string) => new Date(d).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' });
    goLive(list.map((v): Version => ({ id: v.id, stable: v.stable, news: [], label: { en: `${v.stable ? 'Stable' : 'Test version'} ${v.id}`, de: `${v.stable ? 'Stabil' : 'Testversion'} ${v.id}` },
      date: { en: day(v.date, 'en-GB'), de: day(v.date, 'de') }, files: v.files.map(f => ({ name: f.name, url: `${this.config.baseUrl}/download/image/id/${f.imageId}` })), build: v.build ?? undefined,
      line: v.line ?? undefined, lineName: v.lineName ?? undefined, lineStatus: (v.lineStatus ?? undefined) as Version['lineStatus'] })));
  }

  /** Not HttpClient: its interceptor would send a tester without access to the login of Igor. */
  private call(method: string, path: string, body?: object, login = path.startsWith('/tester-team')): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }, jwt = login ? read('auth_token') : '';
    if (this.token) headers['X-Igor-Tester'] = this.token;
    if (jwt) headers['Authorization'] = `Bearer ${jwt}`;
    return fetch(this.config.apiBaseUrl + path, { method, headers, body: body && JSON.stringify(body) });
  }
  async join(code: string, name: string): Promise<'ok' | 'code' | 'name' | 'later'> {
    try {
      const r = await this.call('POST', '/tester/join', { code, name });
      if (!r.ok) return r.status === 404 ? 'code' : r.status === 400 ? 'name' : 'later';
      this.forget();
      this.token = (await r.json()).token; write(TOKEN, this.token);
      return 'ok';
    } catch { return 'later'; }
  }
  /** Deletes everything this tester ever sent. */
  async leave(): Promise<boolean> {
    try {
      // After what is still on its way, so that nothing arrives later.
      return await this.run(async () => {
        const r = this.token ? await this.call('DELETE', '/tester/me') : null;
        if (r && !r.ok && r.status !== 401) return false;
        this.forget();
        return true;
      });
    } catch { return false; }
  }
  private forget(): void { this.token = ''; write(TOKEN, ''); for (const k of this.sent.keys()) if (!this.byTeam(k)) this.sent.delete(k); this.saveSent(); }
  private byTeam(key: string): boolean { return TEAM_KINDS.includes(splitKey(key)[0]); }
  private loadSent(): void { try { this.sent = new Map(JSON.parse(read(SENT) || '[]')); } catch { this.sent = new Map(); } }
  private saveSent(): void { write(SENT, JSON.stringify([...this.sent].filter(([k]) => !this.byTeam(k)))); }
  /** Another tab of this browser sent something. */
  otherTab(): void { const team = [...this.sent].filter(([k]) => this.byTeam(k)); this.token = read(TOKEN); this.loadSent(); for (const [k, v] of team) this.sent.set(k, v); }

  /** One after the other. */
  private run<T>(job: () => Promise<T>): Promise<T> { const next = this.queue.then(job, job); this.queue = next.catch(() => undefined); return next; }
  /** Something has changed here. */
  changed(): void { if (LIVE && !this.modules.tester()) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.run(() => this.flush()), 300); }
  refresh(): Promise<void> { return this.run(() => this.fetchAll()); }

  private pending(): [string, string | null][] {
    const want = entriesOf(this.store!.get(), this.sent), may = (k: string) => this.byTeam(k) ? this.team() : !!this.token;
    return [...[...want].filter(([k, v]) => this.sent.get(k) !== v), ...[...this.sent.keys()].filter(k => !want.has(k)).map((k): [string, null] => [k, null])].filter(([k]) => may(k));
  }
  /** Sends what Igor does not have yet. False if something is still waiting. */
  private async flush(): Promise<boolean> {
    for (const [key, body] of this.pending()) {
      const [kind, ref] = splitKey(key), base = this.byTeam(key) ? '/tester-team/entries' : '/tester/entries';
      let r: Response;
      try {
        r = body === null ? await this.call('DELETE', `${base}?${new URLSearchParams({ kind, ref })}`) : await this.call('PUT', base, { kind, ref, body: JSON.parse(body) });
      } catch { this.problem.set('offline'); return false; }
      if (r.status === 401 || r.status === 403 && this.byTeam(key)) { this.denied(this.byTeam(key)); return false; }
      // Switched off meanwhile: Igor did not take it, so it waits here until the module is on again
      if (r.status === 404 && await this.moduleOff(r)) return false;
      if (r.status === 429 || r.status >= 500) { this.problem.set('offline'); return false; }
      // Anything else will not get better by trying again.
      if (!r.ok) { console.warn('Igor refused', key, r.status); this.problem.set('refused'); }
      else if (this.problem() === 'offline') this.problem.set('');
      if (body === null) this.sent.delete(key); else this.sent.set(key, body);
      this.saveSent();
    }
    return true;
  }
  private async moduleOff(r: Response): Promise<boolean> {
    try { if ((await r.clone().json())?.error !== 'module_off') return false; } catch { return false; }
    this.modules.switchedOff('tester');
    return true;
  }
  private denied(team: boolean): void {
    if (team) { this.team.set(false); return; }
    // Removed by the team
    this.forget(); this.others.set([]); this.store!.removed();
  }
  private async fetchAll(): Promise<void> {
    // Off: nothing is sent or read; what was written waits here
    if (LIVE && !this.modules.tester()) return;
    if (!await this.flush()) return;
    let all: Entry[] | undefined;
    try {
      if (read('auth_token')) {
        const r = await this.call('GET', '/tester-team/entries');
        if (r.status === 404 && await this.moduleOff(r)) return;
        // Only a refusal says "not team"; a failure (e.g. 503) leaves it open until Igor answers again
        if (r.ok || r.status === 401 || r.status === 403) { this.team.set(r.ok); this.teamUnknown.set(false); }
        else { this.teamUnknown.set(true); this.problem.set('offline'); }
        if (r.ok) all = await r.json();
      } else { this.team.set(false); this.teamUnknown.set(false); }
      if (!all && this.token) {
        const r = await this.call('GET', '/tester/entries');
        if (r.status === 404 && await this.moduleOff(r)) return;
        if (r.status === 401) { this.denied(false); return; }
        if (r.ok) all = await r.json();
      }
    } catch { this.problem.set('offline'); return; }
    if (!all) return;
    if (this.problem() === 'offline') this.problem.set('');
    // Something was changed meanwhile: that goes first.
    if (this.pending().some(([k]) => !this.byTeam(k) || this.teamLoaded)) { this.changed(); return; }
    const mine = new Set(all.filter(e => e.mine).map(e => `${e.kind} ${e.ref}`));
    const gone = this.token ? [...this.sent.keys()].filter(k => !this.byTeam(k) && !mine.has(k)) : [];
    gone.forEach(k => this.sent.delete(k)); this.saveSent();
    const s = this.store!.get();
    const left = { ...s, ...(gone.length ? without(s, gone) : {}) };
    const next = { ...left, ...teamState(all, left) };
    for (const k of [...this.sent.keys()]) if (this.byTeam(k)) this.sent.delete(k);
    for (const [k, v] of entriesOf(next, this.sent)) if (this.byTeam(k)) this.sent.set(k, v);
    this.teamLoaded = true;
    if (JSON.stringify(next) !== JSON.stringify(s)) this.store!.set(next);
    this.others.set(all.filter(e => !e.mine && !TEAM_KINDS.includes(e.kind)));
  }
  fileSettings(): Promise<{ enabled: boolean; maxSize: number }> { return this.call('GET', '/tester/files').then(r => { if (!r.ok) throw new Error(); return r.json(); }); }
  async file(id: string): Promise<Blob> {
    // The team may see everything, a tester what is theirs or for all.
    const r = await this.call('GET', (this.team() ? '/tester-team/files/' : '/tester/files/') + encodeURIComponent(id));
    if (!r.ok) throw new Error(`${r.status}`);
    return r.blob();
  }
  /** Not fetch, which cannot tell how far it is. */
  upload(blob: Blob, name: string, progress: (percent: number) => void): Promise<Attachment> {
    return new Promise((done, fail) => {
      const x = new XMLHttpRequest();
      x.open('POST', `${this.config.apiBaseUrl}/tester/files?${new URLSearchParams({ name })}`);
      x.setRequestHeader('Content-Type', 'application/octet-stream'); x.setRequestHeader('X-Igor-Tester', this.token);
      x.upload.onprogress = e => e.lengthComputable && progress(Math.floor(e.loaded / e.total * 100));
      x.onload = () => x.status === 200 ? done(JSON.parse(x.responseText)) : fail(x.status === 413 ? 'size' : 'failed');
      x.onerror = x.onabort = () => fail('failed');
      x.send(blob);
    });
  }

  // Invitations, for the team
  private async ask<T>(method: string, path: string, body?: object): Promise<T> {
    const r = await this.call(method, '/tester-team/' + path, body);
    if (!r.ok) throw new Error(`${r.status}`);
    return (r.status === 204 ? undefined : await r.json()) as T;
  }
  invites(): Promise<Invite[]> { return this.ask('GET', 'invites'); }
  invite(label: string): Promise<Invite> { return this.ask('POST', 'invites', { label }); }
  removeInvite(id: string): Promise<void> { return this.ask('DELETE', 'invites/' + id); }
  members(): Promise<Member[]> { return this.ask('GET', 'testers'); }
  async removeMember(id: string): Promise<void> { await this.ask('DELETE', 'testers/' + id); await this.refresh(); }

  // Diagnostic reports, for the team
  reports(): Promise<DiagReport[]> { return this.ask('GET', 'reports'); }
  /** [all]: the same for every report of the same fault */
  changeReport(id: string, change: DiagChange, all: boolean): Promise<DiagReport> { return this.ask('PATCH', `reports/${id}?all=${all}`, change); }
  removeReport(id: string): Promise<void> { return this.ask('DELETE', 'reports/' + id); }
  async reportBundle(id: string): Promise<Blob> {
    const r = await this.call('GET', `/tester-team/reports/${id}/bundle`);
    if (!r.ok) throw new Error(`${r.status}`);
    return r.blob();
  }
}
