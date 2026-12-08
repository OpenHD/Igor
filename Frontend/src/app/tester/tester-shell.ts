import { Component, ViewEncapsulation, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TesterStore } from './tester-store';

@Component({
  selector: 'app-tester-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './tester.scss',
  template: `
    <div class="tester" [class.t-nonav]="!nav()" [attr.lang]="store.s().lang">
      @if (nav()) {
        <nav class="t-nav">
          <a class="t-brand" routerLink="/test" [attr.aria-label]="store.l('OpenHD test, overview', 'OpenHD Test, Übersicht')"><img src="tester/logo.webp" alt="" /><span>OpenHD<small>Test</small></span></a>
          @for (x of items(); track x.link) {
            <a class="t-navitem" [routerLink]="x.link" routerLinkActive="on" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: x.link === '/test' }"><i class="bi {{ x.icon }}" aria-hidden="true"></i><span>{{ x.label }}</span></a>
          }
        </nav>
      }
      <div class="t-col">
        <router-outlet />
        <footer class="t-foot">
          <span>{{ store.l('Preview. Nothing is sent.', 'Vorschau. Es wird nichts gesendet.') }}</span>
          <button type="button" (click)="store.set({ lang: store.s().lang === 'de' ? 'en' : 'de' })">{{ store.s().lang === 'de' ? 'English' : 'Deutsch' }}</button>
          @if (nav()) {
            <button type="button" [attr.aria-pressed]="store.s().team" (click)="store.set({ team: !store.s().team })">{{ store.s().team ? store.l('Back to tester view', 'Zurück zur Tester-Ansicht') : store.l('Team view', 'Team-Ansicht') }}</button>
          }
          @if (store.s().name) {
            <button type="button" (click)="restart()">{{ store.l('Start over', 'Neu anfangen') }}</button>
          }
        </footer>
      </div>
    </div>`,
})
export class TesterShell {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly nav = computed(() => !!this.store.s().name && this.store.s().setups.length > 0);
  readonly items = computed(() => [
    { link: '/test', icon: 'bi-grid-1x2', label: this.store.l('Overview', 'Übersicht') },
    { link: '/test/problem', icon: 'bi-exclamation-triangle', label: this.store.l('Problem', 'Problem') },
    { link: '/test/measure', icon: 'bi-speedometer2', label: this.store.l('Measure', 'Messen') },
    { link: '/test/setups', icon: 'bi-hdd-network', label: this.store.l('Setups', 'Aufbauten') },
  ]);
  restart(): void { this.store.reset(); this.router.navigate(['/test/join']); }
}
