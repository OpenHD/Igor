import { Component, ElementRef, ViewEncapsulation, afterRenderEffect, computed, effect, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { BUILD_INFO } from '../build-info.generated';
import { AdminStore } from './admin/admin-store';
import { LIVE } from './tester-live';
import { PLACES, Place, TABS, placeOf } from './tester-places';
import { Crumb, TeamHere } from './team/team-here';
import { TeamJump } from './team/team-jump';
import { TesterStore } from './tester-store';

@Component({
  selector: 'app-tester-shell',
  imports: [RouterOutlet, RouterLink, TeamJump],
  encapsulation: ViewEncapsulation.None,
  styleUrls: ['./tester.scss', './tester-cockpit.scss', './team/team.scss', './admin/admin.scss', './tester-places.scss', './tester-files.scss', './team/workspace.scss'],
  template: `
    <div class="tester w-{{ place().world }} s-{{ place().topic }}" [class.t-nonav]="!nav()" [attr.lang]="store.s().lang">
      @if (nav() && place().world === 'tester') {
        <div class="t-side">
          <div class="t-brand"><img src="tester/logo.webp" alt="" /><span>OpenHD</span></div>
          @if (teamToo()) { <nav class="t-worlds" [attr.aria-label]="store.l('Area', 'Bereich')">
            <a routerLink="/test" aria-current="true"><i class="bi bi-airplane" aria-hidden="true"></i><span>Tester</span></a>
            <a routerLink="/test/team"><i class="bi bi-people" aria-hidden="true"></i><span>Team</span></a>
          </nav> }
          <nav #bar class="t-nav" [attr.aria-label]="store.l('Pages', 'Seiten')">
            @for (x of items(); track x.link) {
              <a class="t-navitem n-{{ x.topic }}" [class.on]="x === place()" [attr.aria-current]="x === place() ? 'page' : null" [routerLink]="x.link"><i class="bi {{ x.icon }}" aria-hidden="true"></i><span>{{ store.t(x.label) }}</span>@if (count(x); as n) { <b class="t-count">{{ n }}</b> }</a>
            }
          </nav>
        </div>
      }
      @if (nav() && place().world === 'team') {
        <header class="w-top">
          <a class="w-brand" routerLink="/test/team"><img src="tester/logo.webp" alt="" /><span>OpenHD <b>Igor</b></span></a>
          <app-team-jump />
          <div class="w-menus">
            @if (news().length) {
              <div class="w-menu"><button type="button" class="w-menubtn" [attr.aria-expanded]="menu() === 'new'" (click)="toggle('new', $event)" [attr.aria-label]="store.l('Create', 'Anlegen')"><i class="bi bi-plus-lg" aria-hidden="true"></i><span>{{ store.l('New', 'Neu') }}</span><i class="bi bi-caret-down-fill w-caret" aria-hidden="true"></i></button>
                @if (menu() === 'new') { <ul class="w-drop" role="menu">@for (n of news(); track n.label) { <li role="none"><a role="menuitem" [routerLink]="n.link" [queryParams]="n.query" (click)="menu.set('')"><i class="bi {{ n.icon }}" aria-hidden="true"></i> {{ n.label }}</a></li> }</ul> }
              </div>
            }
            <a class="w-menubtn w-gear" routerLink="/test/team/settings" [class.on]="place().tab === 'settings'" [attr.aria-label]="store.l('Settings', 'Einstellungen')"><i class="bi bi-gear" aria-hidden="true"></i></a>
            <div class="w-menu"><button type="button" class="w-menubtn" [attr.aria-expanded]="menu() === 'me'" (click)="toggle('me', $event)" [attr.aria-label]="store.l('You', 'Du')"><i class="bi bi-person-circle" aria-hidden="true"></i><span class="w-who">{{ who() }}</span><i class="bi bi-caret-down-fill w-caret" aria-hidden="true"></i></button>
              @if (menu() === 'me') { <ul class="w-drop w-right" role="menu">
                <li role="none" class="w-dropname">{{ who() }}@if (role()) { <small>{{ role() }}</small> }</li>
                <li role="none"><a role="menuitem" routerLink="/test" (click)="menu.set('')"><i class="bi bi-airplane" aria-hidden="true"></i> {{ store.l('What testers see', 'Was Tester sehen') }}</a></li>
                <li role="none"><button type="button" role="menuitem" (click)="store.set({ lang: store.s().lang === 'de' ? 'en' : 'de' }); menu.set('')"><i class="bi bi-translate" aria-hidden="true"></i> {{ store.s().lang === 'de' ? 'English' : 'Deutsch' }}</button></li>
                @if (admin.signedIn()) { <li role="none"><button type="button" role="menuitem" (click)="signOut()"><i class="bi bi-box-arrow-right" aria-hidden="true"></i> {{ store.l('Sign out', 'Abmelden') }}</button></li> }
                @if (version) { <li role="none" class="w-dropfoot">Igor {{ version }}</li> }
              </ul> }
            </div>
          </div>
        </header>
        <nav #bar class="w-tabs" [attr.aria-label]="store.l('Workspace', 'Arbeitsbereich')">
          @for (x of tabs(); track x.id) {
            <a class="w-tab n-{{ x.topic }}" [class.w-settab]="x.id === 'settings'" [class.on]="x.id === place().tab" [attr.aria-current]="x.id === place().tab ? 'page' : null" [routerLink]="x.link"><i class="bi {{ x.icon }}" aria-hidden="true"></i><span>{{ store.t(x.label) }}</span>@if (tabCount(x.id); as n) { <b class="t-count">{{ n }}</b> }</a>
          }
        </nav>
      }
      <div class="t-col">
        @if (nav()) {
          <header class="t-where">
            <i class="bi {{ icon() }}" aria-hidden="true"></i>
            <div>@if (trail().length) { <p class="t-crumbs">@for (c of trail(); track $index) { @if ($index) { <span aria-hidden="true">/</span> } @if (c.link) { <a [routerLink]="c.link" [queryParams]="c.query">{{ c.label }}</a> } @else { <span>{{ c.label }}</span> } }</p> }
              <h1>{{ title() }}</h1></div>
            @if (!sub() && !hereShown()) { <p class="t-hintline">{{ store.t(place().hint) }}</p> }
          </header>
        }
        @if (place().world === 'tester' && nav() && store.alarm(); as a) {
          <section class="t-alarm" role="alert"><i class="bi bi-exclamation-octagon" aria-hidden="true"></i><div><h2>{{ store.l('Do not fly with', 'Nicht fliegen mit') }} {{ store.inline(a.version) }}</h2><p>{{ a.text }}</p></div>
            @if (store.best().id !== a.version) { <a class="t-btn" routerLink="/test" [queryParams]="{ view: 'version' }">{{ store.l('Switch to', 'Wechseln zu') }} {{ store.inline(store.best().id) }}</a> }</section>
        }
        <router-outlet />
        <footer class="t-foot">
          @if (!mode) { <span>{{ store.l('Preview. Nothing is sent.', 'Vorschau. Es wird nichts gesendet.') }}</span> }
          @else if (store.live.problem() === 'offline') { <span role="status"><i class="bi bi-cloud-slash" aria-hidden="true"></i> {{ store.l('No connection. We will send it later.', 'Keine Verbindung. Wird später gesendet.') }}</span> }
          @else if (store.live.problem() === 'refused') { <span role="alert">{{ store.l('Something could not be saved. Please tell the team.', 'Etwas konnte nicht gespeichert werden. Bitte sag dem Team Bescheid.') }}</span> }
          @if (place().world === 'tester' || !nav()) { <button type="button" (click)="store.set({ lang: store.s().lang === 'de' ? 'en' : 'de' })">{{ store.s().lang === 'de' ? 'English' : 'Deutsch' }}</button> }
          @if (place().world === 'tester' && store.s().name) {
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
  private readonly router = inject(Router);
  private readonly here$ = inject(TeamHere);
  private readonly url = toSignal(this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(e => e.urlAfterRedirects)), { initialValue: this.router.url });
  readonly mode = LIVE;
  /** Which build is running, for the people who run Igor. */
  readonly version = [BUILD_INFO.frontend.commit?.slice(0, 7), BUILD_INFO.frontend.buildTimestamp?.slice(0, 10)].filter(Boolean).join(' · ');
  /** Testers see no team pages; the team can switch. */
  readonly teamToo = computed(() => !LIVE || this.store.live.team() || !!this.admin.me());
  /** Admin pages need an Igor sign-in; in the demo everything shows */
  private readonly isAdmin = computed(() => !LIVE || this.admin.signedIn());
  private readonly here = computed(() => placeOf(this.url()));
  readonly place = computed(() => this.here().place);
  readonly sub = computed(() => this.here().sub);
  readonly nav = computed(() => this.place().world === 'team' ? !this.url().startsWith('/test/admin/login') : !!this.store.s().name && this.store.s().setups.length > 0);
  readonly items = computed(() => PLACES.filter(p => p.world === 'tester'));
  readonly tabs = computed(() => TABS.filter(x => this.isAdmin() || !x.admin));

  /** A page that shows one thing names it; otherwise the tab, the page and what is below it */
  private readonly named = computed(() => { const h = this.here$.now(); return h && h.url === this.url().split(/[?#]/)[0] ? h : null; });
  readonly title = computed(() => this.named()?.title ?? this.store.t(this.sub() ?? this.place().label));
  readonly trail = computed((): Crumb[] => {
    const n = this.named(); if (n) return n.trail;
    const p = this.place(), tab = TABS.find(x => x.id === p.tab);
    if (p.world === 'tester') return this.sub() ? [{ label: 'Tester' }, { label: this.store.t(p.label), link: p.link }] : [];
    const out: Crumb[] = [];
    if (tab && tab.link !== p.link) out.push({ label: this.store.t(tab.label), link: tab.link });
    if (this.sub()) out.push({ label: this.store.t(p.label), link: p.link });
    return out;
  });
  readonly icon = computed(() => this.place().icon);
  /** Shown in the header: only when the page itself has no name for it */
  readonly hereShown = computed(() => !!this.named());

  count(p: Place): number { return p.link === '/test' ? this.store.openMissions() : 0; }
  tabCount(tab: string): number { return tab === 'problems' ? this.store.all().filter(x => this.store.queue(x) === 'todo').length : 0; }
  readonly who = computed(() => this.admin.me()?.username ?? (LIVE ? 'Team' : 'Demo'));
  readonly role = computed(() => { const r = this.admin.me()?.roles ?? []; return r.includes('OWNER') ? 'Owner' : r.includes('ADMIN') ? 'Admin' : r.length ? r[0] : ''; });
  /** What can be made from anywhere */
  readonly news = computed(() => {
    const l = (en: string, de: string) => this.store.l(en, de), out: { label: string; icon: string; link: string; query?: Record<string, string> }[] = [];
    if (this.isAdmin()) out.push(
      { label: l('Plan a release', 'Release planen'), icon: 'bi-box-seam', link: '/test/team/releases', query: { plan: '1' } },
      { label: l('Release line', 'Release-Linie'), icon: 'bi-signpost-split', link: '/test/team/lines', query: { new: '1' } },
      { label: l('Upload a file', 'Datei hochladen'), icon: 'bi-upload', link: '/test/team/downloads', query: { upload: '1' } });
    out.push({ label: l('Problem', 'Problem'), icon: 'bi-exclamation-triangle', link: '/test/team/problems/new' },
      { label: l('Request to testers', 'Auftrag an Tester'), icon: 'bi-crosshair', link: '/test/team/tests' });
    if (LIVE) out.push({ label: l('Invite testers', 'Tester einladen'), icon: 'bi-person-plus', link: '/test/team/settings/testers' });
    return out;
  });
  readonly menu = signal<'' | 'new' | 'me'>('');
  toggle(m: 'new' | 'me', e: Event): void { e.stopPropagation(); this.menu.set(this.menu() === m ? '' : m); }
  private readonly closeOnMove = effect(() => { this.url(); untracked(() => this.menu.set('')); });
  signOut(): void { this.menu.set(''); this.admin.signOut(); this.store.live.team.set(false); void this.router.navigate(['/test/admin/login']); }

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
