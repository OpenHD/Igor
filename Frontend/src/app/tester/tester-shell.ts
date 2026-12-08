import { Component, ViewEncapsulation, computed, inject, linkedSignal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { TesterStore } from './tester-store';

@Component({
  selector: 'app-tester-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  encapsulation: ViewEncapsulation.None,
  styleUrls: ['./tester.scss', './tester-cockpit.scss', './team/team.scss'],
  template: `
    <div class="tester" [class.t-nonav]="!nav()" [class.t-isteam]="team()" [attr.lang]="store.s().lang">
      @if (nav()) {
        <nav class="t-nav">
          <a class="t-brand" [routerLink]="items()[0].link" [attr.aria-label]="team() ? 'OpenHD Team' : 'OpenHD Test'"><img src="tester/logo.webp" alt="" /><span>OpenHD<small>{{ team() ? 'Team' : 'Test' }}</small></span></a>
          @for (x of items(); track x.link) {
            <a class="t-navitem" [routerLink]="x.link" routerLinkActive="on" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: x.link === '/test' }"><i class="bi {{ x.icon }}" aria-hidden="true"></i><span>{{ x.label }}</span>@if (x.count) { <b class="t-count">{{ x.count }}</b> }</a>
          }
          <a class="t-navitem t-switch" [routerLink]="team() ? '/test' : '/test/team'" [attr.aria-label]="team() ? store.l('Tester view', 'Tester-Ansicht') : store.l('Team view', 'Team-Ansicht')"><i class="bi bi-arrow-left-right" aria-hidden="true"></i><span>{{ team() ? 'Tester' : 'Team' }}<span class="t-long">{{ store.l(' view', '-Ansicht') }}</span></span></a>
        </nav>
      }
      <div class="t-col">
        @if (!team() && nav() && store.alarm(); as a) {
          <section class="t-alarm" role="alert"><i class="bi bi-exclamation-octagon" aria-hidden="true"></i><div><h2>{{ store.l('Do not fly with', 'Nicht fliegen mit') }} {{ store.inline(a.version) }}</h2><p>{{ a.text }}</p></div>
            @if (store.best().id !== a.version) { <a class="t-btn" routerLink="/test" [queryParams]="{ view: 'version' }">{{ store.l('Switch to', 'Wechseln zu') }} {{ store.inline(store.best().id) }}</a> }</section>
        }
        <router-outlet />
        <footer class="t-foot">
          <span>{{ store.l('Preview. Nothing is sent.', 'Vorschau. Es wird nichts gesendet.') }}</span>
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
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(e => e.urlAfterRedirects)), { initialValue: this.router.url });
  readonly team = computed(() => /^\/test\/team(\/|\?|$)/.test(this.url()));
  readonly nav = computed(() => this.team() || !!this.store.s().name && this.store.s().setups.length > 0);
  readonly items = computed(() => {
    const l = this.store.l.bind(this.store);
    return this.team() ? [
      { link: '/test/team/problems', icon: 'bi-inboxes', label: l('Problems', 'Probleme'), count: this.store.all().filter(p => this.store.queue(p) === 'todo').length },
      { link: '/test/team/tasks', icon: 'bi-crosshair', label: l('Requests', 'Aufträge'), count: 0 },
      { link: '/test/team/release', icon: 'bi-rocket-takeoff', label: l('Release', 'Freigabe'), count: 0 },
      { link: '/test/team/values', icon: 'bi-graph-up', label: l('Results', 'Messwerte'), count: 0 },
    ] : [
      { link: '/test', icon: 'bi-compass', label: 'Cockpit', count: this.store.openMissions() },
      { link: '/test/problems', icon: 'bi-exclamation-triangle', label: l('Problems', 'Probleme'), count: 0 },
      { link: '/test/measure', icon: 'bi-speedometer2', label: l('Measure', 'Messen'), count: 0 },
      { link: '/test/setups', icon: 'bi-hdd-network', label: 'Hangar', count: 0 },
    ];
  });
  /** Asked again on every page. */
  readonly sure = linkedSignal({ source: () => this.url(), computation: () => false });
  restart(): void { this.sure.set(false); this.store.reset(); this.router.navigate(['/test/join']); }
}
