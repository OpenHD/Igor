import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AdminStore } from '../admin/admin-store';
import { IMAGES, Release, ReleaseStore, compareVersions, productOf } from '../admin/release-store';
import { LIVE } from '../tester-live';
import { FlowStore, Run, ago, idle } from '../flow/flow-store';
import { TesterStore } from '../tester-store';
import { ModuleStore } from '../modules';

interface Todo { id: string; icon: string; tone: 'do' | 'warn' | 'wait' | 'bad'; title: string; text: string; label?: string; link?: string | string[]; query?: Record<string, string | null>; }
interface Have { version: string; at?: string; link: string[]; }
interface ProductRow { slug: string; name: string; icon: string; link: string; everyone?: Have; testers?: Have; build?: Run; }

/** Two questions: what is there to do, and what do people have right now. Everything else is one click away. */
@Component({
  selector: 'app-team-overview',
  imports: [DatePipe, RouterLink],
  styleUrl: './team-overview.scss',
  template: `
    <main class="w-overview o-page">
      @if (admin()) {
        <section class="t-card w-panel o-todo">
          <h2><i class="bi bi-check2-square" aria-hidden="true"></i> {{ t.l('What to do next', 'Was als Nächstes ansteht') }}</h2>
          @if (r.error() && !r.releases().length) { <p class="t-error" role="alert">{{ r.error() }} <button type="button" class="t-btn t-second" (click)="r.load()">{{ t.l('Try again', 'Nochmal versuchen') }}</button></p> }
          <ul>@for (x of todos(); track x.id) {
            <li [class]="'o-' + x.tone"><i class="bi {{ x.icon }}" aria-hidden="true"></i><span><strong>{{ x.title }}</strong><small>{{ x.text }}</small></span>
              @if (x.label) { <a class="t-btn" [class.t-primary]="x.tone !== 'wait'" [class.t-second]="x.tone === 'wait'" [routerLink]="x.link" [queryParams]="x.query">{{ x.label }}</a> }</li>
          } @empty { @if (r.loaded() && f.loaded()) { <li class="w-empty"><span>{{ t.l('Nothing to do. No release is being worked on.', 'Nichts zu tun. An keinem Release wird gearbeitet.') }}</span>
              <a class="t-btn t-second" routerLink="/test/team/releases" [queryParams]="{ plan: '1' }">{{ t.l('Plan a release', 'Release planen') }}</a></li> } @else if (!r.error()) { <li class="w-empty">{{ t.l('Loading …', 'Lädt …') }}</li> } }</ul>
        </section>

        <section class="t-card w-panel o-have">
          <h2><i class="bi bi-broadcast" aria-hidden="true"></i> {{ t.l('What people have now', 'Was die Leute gerade haben') }} <a routerLink="/test/team/downloads">{{ t.l('All downloads', 'Alle Downloads') }} →</a></h2>
          <div class="o-table" role="table" [attr.aria-label]="t.l('Versions by product', 'Versionen je Produkt')">
            <div role="row" class="o-headrow"><span role="columnheader">{{ t.l('Product', 'Produkt') }}</span><span role="columnheader">{{ t.l('Everyone', 'Alle') }}</span><span role="columnheader">{{ t.l('Testers', 'Tester') }}</span><span role="columnheader">{{ t.l('Newest build', 'Neuester Build') }}</span></div>
            @for (p of products(); track p.slug) {
              <div role="row">
                <span role="rowheader"><a [routerLink]="p.link" [queryParams]="p.slug === images ? {} : { product: p.slug }"><i class="bi {{ p.icon }}" aria-hidden="true"></i> <strong>{{ p.name }}</strong></a></span>
                <span role="cell" class="o-cell" [attr.data-label]="t.l('Everyone', 'Alle')">@if (p.everyone; as v) { <a class="a-mono f-green" [routerLink]="v.link">{{ v.version }}</a><small>{{ v.at | date: 'dd.MM.yyyy' }}</small> } @else { <span class="t-quiet">{{ t.l('nothing yet', 'noch nichts') }}</span> }</span>
                <span role="cell" class="o-cell" [attr.data-label]="t.l('Testers', 'Tester')">@if (p.testers; as v) { <a class="a-mono" [routerLink]="v.link">{{ v.version }}</a><small>{{ v.at | date: 'dd.MM.yyyy' }}</small> } @else { <span class="t-quiet">{{ t.l('nothing newer', 'nichts Neueres') }}</span> }</span>
                <span role="cell" class="o-cell" [attr.data-label]="t.l('Newest build', 'Neuester Build')">@if (p.build; as b) { <a routerLink="/test/team/releases/runs" [queryParams]="p.slug === images ? {} : { product: p.slug }"><i class="bi {{ runIcon(b) }}" aria-hidden="true"></i> {{ b.version || b.names?.label || b.title }}</a><small>{{ ago(b.at) }}</small> } @else { <span class="t-quiet">–</span> }</span>
              </div>
            }
          </div>
        </section>
      }

      @if (m.tester()) {
      <section class="t-card w-panel n-problems">
        <h2><i class="bi bi-exclamation-octagon" aria-hidden="true"></i> {{ t.l('Blocks a release', 'Blockiert ein Release') }} <a routerLink="/test/team/problems">{{ t.l('All problems', 'Alle Probleme') }} →</a></h2>
        <ul>@for (p of blockers(); track p.id) {
          <li><a [routerLink]="['/test/team/problems', p.id]"><strong>{{ t.t(p.text) }}</strong><small>{{ p.devices.join(', ') }}</small></a></li>
        } @empty { <li class="w-empty">{{ t.l('Nothing blocks.', 'Nichts blockiert.') }}</li> }</ul>
      </section>
      <section class="t-card w-panel n-hangar">
        <h2><i class="bi bi-crosshair" aria-hidden="true"></i> {{ t.l('Asked of testers', 'Von Testern erbeten') }} <a routerLink="/test/team/tests">{{ t.l('Requests', 'Aufträge') }} →</a></h2>
        <ul>@for (k of t.tasks().slice(0, 5); track k.id) {
          <li><a routerLink="/test/team/tests"><strong>{{ t.t(k.text) }}</strong><small>{{ k.devices.join(', ') }} · {{ t.versionName(k.version) }}</small></a></li>
        } @empty { <li class="w-empty">{{ t.l('Nothing asked right now.', 'Gerade nichts erbeten.') }}</li> }</ul>
      </section>
      }
    </main>`,
})
export class TeamOverview {
  readonly t = inject(TesterStore);
  readonly m = inject(ModuleStore);
  readonly r = inject(ReleaseStore);
  readonly f = inject(FlowStore);
  private readonly a = inject(AdminStore);
  readonly images = IMAGES;
  readonly admin = computed(() => !LIVE || this.a.signedIn());
  constructor() {
    if (!this.admin()) return;
    void this.f.load(); if (!LIVE) void this.r.load();
    // As on the other release pages: again now and then, so that a finished build shows up by itself
    const timer = setInterval(() => { if (!document.hidden) void this.f.load(); }, 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  readonly blockers = computed(() => this.t.all().filter(p => p.block && this.t.queue(p) !== 'done'));

  /** What needs someone, most pressing first */
  readonly todos = computed<Todo[]>(() => {
    const l = this.t.l.bind(this.t), out: Todo[] = [];
    const problems = this.m.tester() ? this.t.all().filter(p => this.t.queue(p) === 'todo').length : 0;
    for (const x of this.f.targets().filter(x => x.state === 'development')) {
      const n = this.f.nextStep(x); if (!n) continue;
      out.push({ id: x.id, icon: n.wait ? 'bi-hourglass-split' : n.warn ? 'bi-exclamation-triangle' : n.icon ?? 'bi-arrow-right-circle', tone: n.wait ? 'wait' : n.warn ? 'warn' : 'do',
        title: `OpenHD ${x.version}${x.title ? ' – ' + x.title : ''}`, text: n.text, label: n.label ?? l('Open', 'Öffnen'), link: n.link ?? ['/test/team/targets', x.id], query: n.link ? undefined : n.query });
    }
    for (const x of this.f.targets().filter(x => x.state !== 'released')) for (const s of this.f.stagesOf(x.id).filter(idle))
      out.push({ id: s.id, icon: 'bi-clipboard-x', tone: 'wait', title: s.version, text: s.state === 'empty' ? l('Its build is through, but none of its files came to Igor. Drop it, or build it again.', 'Der Build ist durch, aber keine Datei kam bei Igor an. Verwirf es oder baue neu.')
          : l(`Planned ${this.ago(s.at)}, but never built. Drop it if it is no longer wanted.`, `${this.ago(s.at)} geplant, aber nie gebaut. Verwirf es, wenn es keiner mehr braucht.`),
        label: l('Look at it', 'Ansehen'), link: ['/test/team/targets', x.id], query: { stage: s.id } });
    for (const p of this.products()) if (p.build?.status === 'failed')
      out.push({ id: 'b' + p.slug, icon: 'bi-x-octagon', tone: 'bad', title: `${p.name}: ${l('the newest build failed', 'der neueste Build ist fehlgeschlagen')}`, text: `${p.build.title} · ${p.build.branch} · ${this.ago(p.build.at)}`,
        label: l('To the build', 'Zum Build'), link: '/test/team/releases/runs', query: p.slug === IMAGES ? { open: p.build.id } : { product: p.slug, open: p.build.id } });
    // Uploads of a build that never finished: a day later nobody is sending any more
    for (const x of this.r.releases()) {
      const stuck = x.files.filter(y => !y.trashed && (y.state === 'UPLOADING' || y.state === 'FAILED') && Date.now() - Date.parse(y.createdAt ?? x.createdAt) > 86_400_000).length;
      if (stuck) out.push({ id: 'u' + x.id, icon: 'bi-cloud-slash', tone: 'warn', title: this.name(x),
        text: l(`${stuck} ${stuck === 1 ? 'file' : 'files'} did not arrive completely`, `${stuck} ${stuck === 1 ? 'Datei ist' : 'Dateien sind'} nicht vollständig angekommen`), label: l('Clean up', 'Aufräumen'), link: '/test/team/downloads', query: { q: x.version } });
    }
    if (problems) out.push({ id: 'problems', icon: 'bi-chat-left-text', tone: 'do', title: `${problems} ${l(problems === 1 ? 'report from testers' : 'reports from testers', problems === 1 ? 'Meldung von Testern' : 'Meldungen von Testern')}`,
      text: l('Not looked at yet', 'Noch nicht angesehen'), label: l('Go through them', 'Durchgehen'), link: '/test/team/problems' });
    const rank = { bad: 0, warn: 1, do: 2, wait: 3 };
    return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
  });

  readonly products = computed<ProductRow[]>(() => this.r.products().map(p => {
    // A withdrawn one stays published, but its files are in the trash: nobody gets it
    const own = this.r.releases().filter(x => productOf(x) === p.slug && x.status === 'PUBLISHED' && x.files.some(y => !y.trashed && (y.state ?? 'READY') === 'READY'));
    const newest = (channel: string): Release | undefined => own.filter(x => x.channel === channel).sort((a, b) => compareVersions(b.version, a.version))[0];
    const have = (x?: Release): Have | undefined => x && { version: x.version, at: x.publishedAt ?? x.createdAt, link: ['/test/team/releases', x.id] };
    const everyone = newest('RELEASE'), testing = newest('TESTING');
    return { slug: p.slug, name: p.name, icon: p.icon, link: p.slug === IMAGES ? '/test/team/releases' : '/test/team/versions', everyone: have(everyone),
      // What went out to everyone since is no longer news for testers
      testers: have(testing && (!everyone || compareVersions(testing.version, everyone.version) > 0) ? testing : undefined),
      build: this.f.runs().filter(r => !r.check && r.status !== 'cancelled' && (r.product ?? IMAGES) === p.slug).sort((a, b) => b.at - a.at)[0] };
  }));

  name(x: Release): string { const p = this.r.product(productOf(x)); return `${p.name} ${x.version}${x.title ? ' – ' + x.title : ''}`; }
  ago(at: number): string { return ago(at, Date.now(), this.t.s().lang === 'de'); }
  runIcon(r: Run): string { return { running: 'bi-arrow-repeat f-amber', queued: 'bi-hourglass f-amber', ok: 'bi-check-circle-fill f-green', failed: 'bi-x-circle-fill f-red', cancelled: 'bi-slash-circle' }[r.status]; }
}
