import { Component, ElementRef, ViewEncapsulation, afterRenderEffect, computed, effect, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { BUILD_INFO } from '../build-info.generated';
import { AdminStore } from './admin/admin-store';
import { LIVE } from './tester-live';
import { PLACES, Place, WORLDS, placeOf } from './tester-places';
import { Crumb, TeamHere } from './team/team-here';
import { TeamJump } from './team/team-jump';
import { TesterStore } from './tester-store';
import { ModuleStore } from './modules';

@Component({
  selector: 'app-tester-shell',
  imports: [RouterOutlet, RouterLink, TeamJump],
  encapsulation: ViewEncapsulation.None,
  styleUrls: ['./tester.scss', './tester-cockpit.scss', './team/team.scss', './admin/admin.scss', './tester-places.scss', './tester-files.scss', './team/workspace.scss'],
  template: `
    <div class="tester w-{{ place().world }} s-{{ place().topic }}" [class.t-nonav]="!nav()" [attr.lang]="store.s().lang">
      @if (nav()) {
        <div class="t-side">
          <a class="t-brand" [routerLink]="worlds().length ? '/test/team' : '/test'"><img src="tester/logo.webp" alt="" /><span>OpenHD</span></a>
          @if (worlds().length > 1) { <nav class="t-worlds" [attr.aria-label]="store.l('Area', 'Bereich')">
            @for (w of worlds(); track w.id) { <a [routerLink]="w.link" [attr.aria-current]="place().world === w.id ? 'true' : null"><i class="bi {{ w.icon }}" aria-hidden="true"></i><span>{{ store.t(w.label) }}</span></a> }
          </nav> }
          <nav #bar class="t-nav" [attr.aria-label]="store.l('Pages', 'Seiten')">
            @for (x of (place().world === 'tester' && !ready() ? [] : items()); track x.link) {
              <a class="t-navitem n-{{ x.topic }}" [class.on]="x.link === lit()" [class.t-old]="x.old && x.link !== lit()" [attr.aria-current]="x.link === lit() ? 'page' : null" [routerLink]="x.link"><i class="bi {{ x.icon }}" aria-hidden="true"></i><span>{{ store.t(x.label) }}</span>@if (count(x); as n) { <b class="t-count">{{ n }}</b> }</a>
            }
          </nav>
        </div>
      }
      <div class="t-col">
        @if (nav() && place().world !== 'tester') {
          <header class="w-top">
            <a class="w-brand" routerLink="/test/team"><img src="tester/logo.webp" alt="" /><span>OpenHD <b>Igor</b></span></a>
            <app-team-jump />
            <div class="w-menus">
              @if (news().length) {
                <div class="w-menu"><button type="button" class="w-menubtn" [attr.aria-expanded]="menu() === 'new'" (click)="toggle('new', $event)" [attr.aria-label]="store.l('Create', 'Anlegen')"><i class="bi bi-plus-lg" aria-hidden="true"></i><span>{{ store.l('New', 'Neu') }}</span><i class="bi bi-caret-down-fill w-caret" aria-hidden="true"></i></button>
                  @if (menu() === 'new') { <ul class="w-drop w-right" role="menu">@for (n of news(); track n.label) { <li role="none"><a role="menuitem" [routerLink]="n.link" [queryParams]="n.query" (click)="menu.set('')"><i class="bi {{ n.icon }}" aria-hidden="true"></i> {{ n.label }}</a></li> }</ul> }
                </div>
              }
              <div class="w-menu"><button type="button" class="w-menubtn" [attr.aria-expanded]="menu() === 'me'" (click)="toggle('me', $event)" [attr.aria-label]="store.l('You', 'Du')"><i class="bi bi-person-circle" aria-hidden="true"></i><span class="w-who">{{ who() }}</span><i class="bi bi-caret-down-fill w-caret" aria-hidden="true"></i></button>
                @if (menu() === 'me') { <ul class="w-drop w-right" role="menu">
                  <li role="none" class="w-dropname">{{ who() }}@if (role()) { <small>{{ role() }}</small> }</li>
                  <li role="none"><button type="button" role="menuitem" (click)="store.set({ lang: store.s().lang === 'de' ? 'en' : 'de' }); menu.set('')"><i class="bi bi-translate" aria-hidden="true"></i> {{ store.s().lang === 'de' ? 'English' : 'Deutsch' }}</button></li>
                  @if (admin.signedIn()) { <li role="none"><button type="button" role="menuitem" (click)="signOut()"><i class="bi bi-box-arrow-right" aria-hidden="true"></i> {{ store.l('Sign out', 'Abmelden') }}</button></li> }
                  @if (version) { <li role="none" class="w-dropfoot">Igor {{ version }}</li> }
                </ul> }
              </div>
            </div>
          </header>
        }
        @if (nav() && (place().world !== 'tester' || ready())) {
          <header class="t-where">
            <i class="bi {{ icon() }}" aria-hidden="true"></i>
            <div>@if (trail().length) { <p class="t-crumbs">@for (c of trail(); track $index) { @if ($index) { <span aria-hidden="true">/</span> } @if (c.link) { <a [routerLink]="c.link" [queryParams]="c.query">{{ c.label }}</a> } @else { <span>{{ c.label }}</span> } }</p> }
              <h1>{{ title() }}</h1></div>
            @if (!sub() && !hereShown()) { <p class="t-hintline">{{ store.t(place().hint) }}</p> }
          </header>
        }
        @if (place().world === 'tester' && ready() && modules.tester() && store.alarm(); as a) {
          <section class="t-alarm" role="alert"><i class="bi bi-exclamation-octagon" aria-hidden="true"></i><div><h2>{{ store.l('Do not fly with', 'Nicht fliegen mit') }} {{ store.inline(a.version) }}</h2><p>{{ a.text }}</p></div>
            @if (store.best().id !== a.version) { <a class="t-btn" routerLink="/test" [queryParams]="{ view: 'version' }">{{ store.l('Switch to', 'Wechseln zu') }} {{ store.inline(store.best().id) }}</a> }</section>
        }
        <router-outlet />
        <footer class="t-foot">
          @if (!mode) { <span>{{ store.l('Preview. Nothing is sent.', 'Vorschau. Es wird nichts gesendet.') }}</span> }
          @else if (store.live.problem() === 'offline') { <span role="status"><i class="bi bi-cloud-slash" aria-hidden="true"></i> {{ store.l('No connection. We will send it later.', 'Keine Verbindung. Wird später gesendet.') }}</span> }
          @else if (store.live.problem() === 'refused') { <span role="alert">{{ store.l('Something could not be saved. Please tell the team.', 'Etwas konnte nicht gespeichert werden. Bitte sag dem Team Bescheid.') }}</span> }
          @if (place().world === 'tester' || !nav()) { <button type="button" (click)="store.set({ lang: store.s().lang === 'de' ? 'en' : 'de' })">{{ store.s().lang === 'de' ? 'English' : 'Deutsch' }}</button> }
          @if (place().world === 'tester' && store.s().name && modules.tester()) {
            @if (sure()) {
              <span class="t-sure" role="alert">{{ store.l('Delete all your setups and reports?', 'Alle deine Aufbauten und Meldungen löschen?') }}
                <button type="button" class="t-danger" (click)="restart()">{{ store.l('Yes, delete', 'Ja, löschen') }}</button>
                <button type="button" (click)="sure.set(false)">{{ store.l('Cancel', 'Abbrechen') }}</button></span>
            } @else { <button type="button" (click)="sure.set(true)">{{ store.l('Start over', 'Neu anfangen') }}</button> }
          }
        </footer>
      </div>
    </div>`,
  host: { '(document:click)': 'menu.set(\'\')', '(document:keydown.escape)': 'menu.set(\'\')' },
})
export class TesterShell {
  readonly store = inject(TesterStore);
  readonly admin = inject(AdminStore);
  readonly modules = inject(ModuleStore);
  private readonly router = inject(Router);
  private readonly here$ = inject(TeamHere);
  private readonly url = toSignal(this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(e => e.urlAfterRedirects)), { initialValue: this.router.url });
  readonly mode = LIVE;
  /** Which build is running, for the people who run Igor. */
  readonly version = [BUILD_INFO.frontend.commit?.slice(0, 7), BUILD_INFO.frontend.buildTimestamp?.slice(0, 10)].filter(Boolean).join(' · ');
  /** Testers see no other areas; the team sees Team, and Admin once an Igor admin is signed in. */
  readonly worlds = computed(() => {
    const team = !LIVE || this.store.live.team() || this.admin.signedIn();
    return !team ? [] : WORLDS.filter(w => (!w.module || this.modules.on(w.module)) && (w.id !== 'admin' || this.pages('admin').length));
  });
  /** Admin pages need an Igor sign-in; in the demo everything shows */
  private readonly isAdmin = computed(() => !LIVE || this.admin.signedIn());
  private readonly here = computed(() => placeOf(this.url()));
  readonly place = computed(() => this.here().place);
  readonly sub = computed(() => this.here().sub);
  readonly nav = computed(() => this.place().world !== 'tester' ? !this.url().startsWith('/test/admin/login') : (this.ready() && this.modules.tester()) || this.worlds().length > 1);
  /** The tester has a name and a setup; before that the tester pages only lead to the first steps */
  readonly ready = computed(() => !!this.store.s().name && this.store.s().setups.length > 0);
  /** The pages of an area that someone may open; views below a page stay out of the side bar */
  private pages(world: string): Place[] {
    return PLACES.filter(p => p.world === world && !p.parent && (LIVE || !p.live) && (!p.module || this.modules.on(p.module)) && (!p.admin || this.isAdmin()) && (!p.manage || (this.admin.me(), this.admin.canManage())));
  }
  readonly items = computed(() => { this.admin.me(); return this.pages(this.place().world); });
  /** The page lit in the side bar: a view below a page lights that page */
  readonly lit = computed(() => this.place().parent ?? this.place().link);

  /** A page that shows one thing names it; otherwise the tab, the page and what is below it */
  private readonly named = computed(() => { const h = this.here$.now(); return h && h.url === this.url().split(/[?#]/)[0] ? h : null; });
  readonly title = computed(() => this.named()?.title ?? this.store.t(this.sub() ?? this.place().label));
  readonly trail = computed((): Crumb[] => {
    const n = this.named(); if (n) return n.trail;
    const p = this.place(), world = WORLDS.find(w => w.id === p.world)!, parent = p.parent ? PLACES.find(x => x.link === p.parent) : undefined;
    if (p.world === 'tester') return this.sub() ? [{ label: 'Tester' }, { label: this.store.t(p.label), link: p.link }] : [];
    const out: Crumb[] = [{ label: this.store.t(world.label), link: world.link }];
    if (parent) out.push({ label: this.store.t(parent.label), link: parent.link });
    if (this.sub()) out.push({ label: this.store.t(p.label), link: p.link });
    return out;
  });
  readonly icon = computed(() => this.place().icon);
  /** Shown in the header: only when the page itself has no name for it */
  readonly hereShown = computed(() => !!this.named());

  count(p: Place): number { return !this.modules.tester() ? 0 : p.link === '/test' ? this.store.openMissions() : p.link === '/test/team/problems' ? this.store.all().filter(x => this.store.queue(x) === 'todo').length : 0; }
  readonly who = computed(() => this.admin.me()?.username ?? (LIVE ? 'Team' : 'Demo'));
  readonly role = computed(() => { const r = this.admin.me()?.roles ?? []; return r.includes('OWNER') ? 'Owner' : r.includes('ADMIN') ? 'Admin' : r.length ? r[0] : ''; });
  /** What can be made from anywhere */
  readonly news = computed(() => {
    const l = (en: string, de: string) => this.store.l(en, de), out: { label: string; icon: string; link: string; query?: Record<string, string> }[] = [];
    if (this.isAdmin()) out.push(
      { label: l('Plan a release', 'Release planen'), icon: 'bi-box-seam', link: '/test/team/releases', query: { plan: '1' } },
      { label: l('Release line', 'Release-Linie'), icon: 'bi-signpost-split', link: '/test/admin/lines', query: { new: '1' } },
      { label: l('Upload a file', 'Datei hochladen'), icon: 'bi-upload', link: '/test/team/downloads', query: { upload: '1' } });
    if (!this.modules.tester()) return out;
    out.push({ label: l('Problem', 'Problem'), icon: 'bi-exclamation-triangle', link: '/test/team/problems/new' },
      { label: l('Request to testers', 'Auftrag an Tester'), icon: 'bi-crosshair', link: '/test/team/tests' });
    if (LIVE) out.push({ label: l('Invite testers', 'Tester einladen'), icon: 'bi-person-plus', link: '/test/admin/testers' });
    return out;
  });
  readonly menu = signal<'' | 'new' | 'me'>('');
  toggle(m: 'new' | 'me', e: Event): void { e.stopPropagation(); this.menu.set(this.menu() === m ? '' : m); }
  private readonly closeOnMove = effect(() => { this.url(); untracked(() => this.menu.set('')); });
  signOut(): void { this.menu.set(''); this.admin.signOut(); this.store.live.leaveTeam(); void this.router.navigate(['/test/admin/login']); }

  private readonly bar = viewChild<ElementRef<HTMLElement>>('bar');
  /** On phones the bar scrolls sideways: keep the current page in the middle of it. */
  private readonly centre = afterRenderEffect(() => {
    this.place();
    const bar = this.bar()?.nativeElement, on = bar?.querySelector<HTMLElement>('.on');
    if (!bar || !on || bar.scrollWidth <= bar.clientWidth) return;
    bar.scrollTo({ left: on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  /** Asked again on every page. */
  readonly sure = linkedSignal({ source: () => this.url(), computation: () => false });
  async restart(): Promise<void> { this.sure.set(false); if (!await this.store.reset()) { this.store.live.problem.set('offline'); return; } this.router.navigate(['/test/join']); }
}
