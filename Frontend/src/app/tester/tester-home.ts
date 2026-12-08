import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NEWEST, TesterStore } from './tester-store';
import { VERSIONS } from './tester-data';

@Component({
  selector: 'app-tester-home',
  imports: [RouterLink],
  template: `
    <header class="t-top">
      <span>{{ store.l('Hi', 'Hallo') }} {{ store.s().name }}</span>
    </header>
    <a class="t-row t-current" routerLink="/test/setups">
      <span><small>{{ store.l('You are testing with', 'Du testest mit') }}</small>{{ store.setupName(store.setup()) }}<small>{{ store.versionsText(store.used()!) }}</small></span>
      <b>{{ store.l('Switch', 'Wechseln') }}</b>
    </a>
    <main>
      <section class="t-version">
        <p class="t-quiet">{{ outdated() ? store.l('New version available', 'Neue Version verfügbar') : store.l('You have the newest version', 'Du hast die neueste Version') }}</p>
        <h1>{{ store.t(newest.label) }}</h1>
        <p class="t-date">{{ store.t(newest.date) }}</p>
        <ul>@for (n of newest.news; track n.en) { <li>{{ store.t(n) }}</li> }</ul>
        <div class="t-loads">
          @for (d of downloads(); track d) {
            <button type="button" class="t-btn t-outline" (click)="loaded.set(d)"><i class="bi bi-download" aria-hidden="true"></i> {{ d }}</button>
          }
        </div>
        <p class="t-note" aria-live="polite">@if (loaded()) { {{ store.l('The download would start now.', 'Jetzt würde der Download starten.') }} }</p>
        @if (outdated()) {
          <button type="button" class="t-btn t-primary" (click)="store.installed()">{{ store.l('I installed it on both units', 'Auf beiden Geräten installiert') }}</button>
        }
      </section>

      <section>
        <h2>{{ store.l('How is it going?', 'Wie läuft es?') }}</h2>
        <div class="t-two">
          <button type="button" class="t-big t-good" [class.on]="store.works()" [attr.aria-pressed]="store.works()" (click)="store.toggleWorks()">
            <i class="bi" [class.bi-hand-thumbs-up]="!store.works()" [class.bi-check-lg]="store.works()" aria-hidden="true"></i>{{ store.l('Works', 'Läuft') }}
          </button>
          <a class="t-big t-bad" routerLink="/test/problem"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>{{ store.l('Problem', 'Problem') }}</a>
        </div>
        <p class="t-note" aria-live="polite">@if (store.works()) { {{ store.l('Thanks! Tap again to undo.', 'Danke! Nochmal tippen zum Zurücknehmen.') }} }</p>
        <a class="t-row" routerLink="/test/measure"><span><i class="bi bi-speedometer" aria-hidden="true"></i> {{ store.l('Add a measurement', 'Messwert eintragen') }}</span><i class="bi bi-chevron-right" aria-hidden="true"></i></a>
      </section>

      @if (showHint()) {
        <aside class="t-hint">
          <p>{{ store.l('Your access only works in this browser. Later you can keep it with an account.', 'Dein Zugang gilt nur in diesem Browser. Später kannst du ihn mit einem Konto sichern.') }}</p>
          <button type="button" (click)="store.set({ hintClosed: true })">{{ store.l('Got it', 'Verstanden') }}</button>
        </aside>
      }

      @for (p of checks(); track p.id) {
        <section class="t-check">
          <h2>{{ store.l('Is this fixed?', 'Ist das behoben?') }}</h2>
          <p>{{ store.t(p.question!) }}</p>
          @if (store.check(p); as a) {
            <p class="t-answer"><i class="bi bi-check-lg" aria-hidden="true"></i> {{ a === 'yes' ? store.l('You said yes. Thanks!', 'Du sagst: Ja. Danke!') : store.l('You said no. We will look again.', 'Du sagst: Nein. Wir sehen nochmal nach.') }}
              <button type="button" class="t-link" (click)="store.answer(p)">{{ store.l('Undo', 'Zurücknehmen') }}</button></p>
          } @else {
            <div class="t-two">
              <button type="button" class="t-btn t-outline" (click)="store.answer(p, 'yes')">{{ store.l('Yes', 'Ja') }}</button>
              <button type="button" class="t-btn t-outline" (click)="store.answer(p, 'no')">{{ store.l('No', 'Nein') }}</button>
            </div>
          }
        </section>
      }

      <section>
        <h2>{{ store.l('Known problems', 'Bekannte Probleme') }}</h2>
        <ul class="t-known">
          @for (r of store.myReports(); track r.id) {
            <li><span>{{ r.text || r.file }}</span><span class="t-tag">{{ store.l('From you', 'Von dir') }}</span></li>
          }
          @for (p of open(); track p.id) {
            <li><span>{{ store.t(p.text) }}</span>
              <button type="button" class="t-me" [class.on]="store.isMeToo(p)" [attr.aria-pressed]="store.isMeToo(p)" (click)="store.toggleMeToo(p)">
                @if (store.isMeToo(p)) { <i class="bi bi-check-lg" aria-hidden="true"></i> }{{ store.l('Me too', 'Ich auch') }}</button></li>
          }
        </ul>
      </section>

    </main>`,
})
export class TesterHome {
  readonly store = inject(TesterStore);
  readonly newest = VERSIONS[0];
  readonly loaded = signal('');
  readonly downloads = computed(() => [...new Set([this.store.used()!.air.device, this.store.used()!.ground.device])]);
  readonly outdated = computed(() => [this.store.used()!.air, this.store.used()!.ground].some(x => x.version !== NEWEST));
  readonly checks = computed(() => this.store.problems().filter(p => this.store.hasFix(p)));
  readonly open = computed(() => this.store.problems().filter(p => !this.store.hasFix(p)));
  readonly showHint = computed(() => this.store.contributed() && !this.store.s().hintClosed);
}
