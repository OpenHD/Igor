import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from './tester-store';
import { VERSIONS } from './tester-data';

@Component({
  selector: 'app-tester-home',
  imports: [RouterLink],
  template: `
    <header class="t-top">
      <span>{{ store.l('Hi', 'Hallo') }} {{ store.s().name }}</span>
      <a routerLink="/test/device" class="t-chip">{{ store.s().device }} <span>{{ store.l('change', 'ändern') }}</span></a>
    </header>
    <main>
      <section class="t-version">
        <p class="t-quiet">{{ isNewest() ? store.l('Newest for your device', 'Neueste für dein Gerät') : store.l('You are using an earlier version', 'Du nutzt eine frühere Version') }}</p>
        <h1>{{ store.t(store.version().label) }}</h1>
        <p class="t-date">{{ store.t(store.version().date) }}</p>
        @if (store.version().news.length) {
          <ul>@for (n of store.version().news; track n.en) { <li>{{ store.t(n) }}</li> }</ul>
        }
        <button type="button" class="t-btn t-outline" (click)="loaded.set(true)"><i class="bi bi-download" aria-hidden="true"></i> {{ store.l('Download', 'Herunterladen') }}</button>
        <p class="t-note" aria-live="polite">@if (loaded()) { {{ store.l('The download would start now.', 'Jetzt würde der Download starten.') }} }</p>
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

      <details>
        <summary>{{ store.l('I use a different version', 'Ich nutze eine andere Version') }}</summary>
        <div class="t-list">
          @for (v of versions; track v.id) {
            <button type="button" class="t-row" [attr.aria-pressed]="v.id === store.s().version" (click)="pick(v.id)">
              <span>{{ store.t(v.label) }} <small>{{ store.t(v.date) }}</small></span>
              @if (v.id === store.s().version) { <i class="bi bi-check-lg" aria-hidden="true"></i> }
            </button>
          }
        </div>
      </details>
    </main>`,
})
export class TesterHome {
  readonly store = inject(TesterStore);
  readonly versions = VERSIONS;
  readonly loaded = signal(false);
  readonly isNewest = computed(() => this.store.s().version === VERSIONS[0].id);
  // A fix can only be confirmed in the version that contains it.
  readonly checks = computed(() => this.isNewest() ? this.store.problems().filter(p => p.status === 'check') : []);
  readonly open = computed(() => this.store.problems().filter(p => p.status === 'open' || !this.isNewest()));
  readonly showHint = computed(() => this.store.contributed() && !this.store.s().hintClosed);
  pick(version: string): void { this.loaded.set(false); this.store.set({ version }); window.scrollTo({ top: 0 }); }
}
