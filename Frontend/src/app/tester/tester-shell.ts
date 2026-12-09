import { Component, ElementRef, ViewEncapsulation, afterRenderEffect, computed, inject, linkedSignal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { BUILD_INFO } from '../build-info.generated';
import { AdminStore } from './admin/admin-store';
import { LIVE } from './tester-live';
import { PLACES, Place, WORLDS, placeOf } from './tester-places';
import { TesterStore } from './tester-store';

@Component({
  selector: 'app-tester-shell',
  imports: [RouterOutlet, RouterLink],
  encapsulation: ViewEncapsulation.None,
  styleUrls: ['./tester.scss', './tester-cockpit.scss', './team/team.scss', './admin/admin.scss', './tester-places.scss', './tester-files.scss'],
  template: `
    <div class="tester w-{{ place().world }} s-{{ place().topic }}" [class.t-nonav]="!nav()" [attr.lang]="store.s().lang">
      @if (nav()) {
        <div class="t-side">
          <div class="t-brand"><img src="tester/logo.webp" alt="" /><span>OpenHD</span></div>
          @if (worlds().length) { <nav class="t-worlds" [attr.aria-label]="store.l('Area', 'Bereich')">
            @for (w of worlds(); track w.id) { <a [routerLink]="w.link" [attr.aria-current]="place().world === w.id ? 'true' : null"><i class="bi {{ w.icon }}" aria-hidden="true"></i><span>{{ store.t(w.label) }}</span></a> }
          </nav> }
          <nav #bar class="t-nav" [attr.aria-label]="store.l('Pages', 'Seiten')">
            @for (x of items(); track x.link) {
              <a class="t-navitem n-{{ x.topic }}" [class.on]="x === place()" [class.t-old]="x.old && x !== place()" [attr.aria-current]="x === place() ? 'page' : null" [routerLink]="x.link"><i class="bi {{ x.icon }}" aria-hidden="true"></i><span>{{ store.t(x.label) }}</span>@if (count(x); as n) { <b class="t-count">{{ n }}</b> }</a>
            }
          </nav>
        </div>
      }
      <div class="t-col">
        @if (nav()) {
          <header class="t-where">
            <i class="bi {{ place().icon }}" aria-hidden="true"></i>
            <div><p class="t-crumbs">{{ worldName() }}@if (sub()) { <span aria-hidden="true">›</span> <a [routerLink]="place().link">{{ store.t(place().label) }}</a> }</p>
              <h1>{{ store.t(sub() ?? place().label) }}</h1></div>
            @if (!sub()) { <p class="t-hintline">{{ store.t(place().hint) }}</p> }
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
          @if (place().world === 'admin' && version) { <span class="t-version">Igor {{ version }}</span> }
          <button type="button" (click)="store.set({ lang: store.s().lang === 'de' ? 'en' : 'de' })">{{ store.s().lang === 'de' ? 'English' : 'Deutsch' }}</button>
          @if (store.s().name) {
            @if (sure()) {
              <span class="t-sure" role="alert">{{ store.l('Delete all your setups and reports?', 'Alle deine Aufbauten und Meldungen löschen?') }}
                <button type="button" class="t-danger" (click)="restart()">{{ store.l('Yes, delete', 'Ja, löschen') }}</button>
                <button type="button" (click)="sure.set(false)">{{ store.l('Cancel', 'Abbrechen') }}</button></span>
            } @else { <button type="button" (click)="sure.set(true)">{{ store.l('Start over', 'Neu anfangen') }}</button> }
          }
        </footer>
      </div>
    </div>`,
})
export class TesterShell {
  readonly store = inject(TesterStore);
  private readonly admin = inject(AdminStore);
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(e => e.urlAfterRedirects)), { initialValue: this.router.url });
  readonly mode = LIVE;
  /** Which build is running, for the people who run Igor. */
  readonly version = [BUILD_INFO.frontend.commit?.slice(0, 7), BUILD_INFO.frontend.buildTimestamp?.slice(0, 10)].filter(Boolean).join(' · ');
  /** Testers see no other areas. */
  readonly worlds = computed(() => !LIVE || this.store.live.team() || this.admin.me() ? WORLDS : []);
  private readonly here = computed(() => placeOf(this.url()));
  readonly place = computed(() => this.here().place);
  readonly sub = computed(() => this.here().sub);
  readonly worldName = computed(() => this.store.t(WORLDS.find(w => w.id === this.place().world)!.label));
  readonly nav = computed(() => this.place().world === 'admin' ? !this.url().startsWith('/test/admin/login') : this.place().world !== 'tester' || !!this.store.s().name && this.store.s().setups.length > 0);
  readonly items = computed(() => PLACES.filter(p => p.world === this.place().world && (LIVE || !p.live) && (p.link !== '/test/admin/users' || this.admin.canManage())));
  count(p: Place): number {
    return p.link === '/test' ? this.store.openMissions() : p.link === '/test/team/problems' ? this.store.all().filter(x => this.store.queue(x) === 'todo').length : 0;
  }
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
