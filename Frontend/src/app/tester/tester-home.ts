import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterSpecs } from './tester-specs';
import { NEWEST, TesterStore } from './tester-store';
import { BENCHMARKS, VERSIONS } from './tester-data';

@Component({
  selector: 'app-tester-home',
  imports: [RouterLink, TesterSpecs],
  template: `
    <main class="t-home">
      <header class="t-head">
        <h1>{{ store.l('Hi', 'Hallo') }} {{ store.s().name }}</h1>
        <div class="t-tabs" role="group" [attr.aria-label]="store.l('My setups', 'Meine Aufbauten')">
          @for (x of store.s().setups; track x.id) {
            <button type="button" [attr.aria-pressed]="x.id === store.setup().id" (click)="store.set({ active: x.id })">{{ store.setupName(x) }}</button>
          }
          <a routerLink="/test/setups/new"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ store.l('New setup', 'Neuer Aufbau') }}</a>
        </div>
      </header>
      <section class="t-card t-hero"><app-tester-specs [u]="store.used()!" /><a class="t-icon" [routerLink]="['/test/setups', store.setup().id]" [attr.aria-label]="store.l('Edit setup', 'Aufbau bearbeiten')"><i class="bi bi-pencil" aria-hidden="true"></i></a></section>

      <div class="t-act">
      <section class="t-card">
        <h2>{{ store.l('How is it going?', 'Wie läuft es?') }}</h2>
        <div class="t-two">
          <button type="button" class="t-big t-good" [class.on]="store.works()" [attr.aria-pressed]="store.works()" (click)="store.toggleWorks()">
            <i class="bi" [class.bi-hand-thumbs-up]="!store.works()" [class.bi-check-lg]="store.works()" aria-hidden="true"></i>{{ store.l('Works', 'Läuft') }}
          </button>
          <a class="t-big t-bad" routerLink="/test/problem"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>{{ store.l('Problem', 'Problem') }}</a>
        </div>
        <p class="t-note" aria-live="polite">@if (store.works()) { {{ store.l('Thanks! Tap again to undo.', 'Danke! Nochmal tippen zum Zurücknehmen.') }} }</p>
      </section>

      @if (showHint()) {
        <aside class="t-hint">
          <p>{{ store.l('Your access only works in this browser. Later you can keep it with an account.', 'Dein Zugang gilt nur in diesem Browser. Später kannst du ihn mit einem Konto sichern.') }}</p>
          <button type="button" (click)="store.set({ hintClosed: true })">{{ store.l('Got it', 'Verstanden') }}</button>
        </aside>
      }

      @if (store.inGroup('need').length) {
        <section class="t-card t-need">
          <h2>{{ store.l('We need you', 'Wir brauchen dich') }}</h2>
          @for (p of store.inGroup('need'); track p.id) {
            <a class="t-line" [routerLink]="['/test/problems', p.id]"><span>{{ store.say(p) }}<small>{{ store.t(p.text) }}</small></span><b>{{ store.l('Answer', 'Antworten') }}</b></a>
          }
        </section>
      }
      @if (store.inGroup('test').length) {
        <section class="t-card t-check">
          <h2>{{ store.l('Please test', 'Bitte testen') }}</h2>
          @for (p of store.inGroup('test'); track p.id) {
            <div class="t-testitem">
              <a [routerLink]="['/test/problems', p.id]">{{ store.t(p.text) }}<small>{{ store.say(p) }}</small></a>
              @if (!store.hasFix(p)) {
                <small class="t-first">{{ store.l('First install test version 12.', 'Erst Testversion 12 installieren.') }}</small>
              } @else if (store.check(p); as a) {
                <p class="t-answer"><i class="bi bi-check-lg" aria-hidden="true"></i> {{ store.isDone(p) ? store.l('Thanks! Enough testers confirmed it: fixed.', 'Danke! Genug Tester haben bestätigt: behoben.') : a === 'yes' ? store.l('Thanks, it is gone for you.', 'Danke, bei dir ist es weg.') : store.l('Thanks, we tell the team.', 'Danke, das Team bekommt Bescheid.') }}
                  <button type="button" class="t-link" (click)="store.answer(p)">{{ store.l('Undo', 'Zurücknehmen') }}</button></p>
              } @else {
                <div class="t-two t-three">
                  @if (p.status === 'retest') {
                    <button type="button" class="t-btn t-second" (click)="store.answer(p, 'no')">{{ store.l('Still there', 'Noch da') }}</button>
                    <button type="button" class="t-btn t-second" (click)="store.answer(p, 'yes')">{{ store.l('Gone', 'Weg') }}</button>
                  } @else {
                    <button type="button" class="t-btn t-second" (click)="store.answer(p, 'yes')">{{ store.l('Fixed', 'Behoben') }}</button>
                    <button type="button" class="t-btn t-second" (click)="store.answer(p, 'no')">{{ store.l('Not fixed', 'Nicht behoben') }}</button>
                  }
                  <a class="t-btn t-second" [routerLink]="['/test/problems', p.id]" [queryParams]="{ but: 1 }">{{ store.l('But …', 'Aber …') }}</a>
                </div>
              }
            </div>
          }
        </section>
      }
      </div>
      <section class="t-card t-version">
        <p class="t-quiet">{{ outdated() ? store.l('New version available', 'Neue Version verfügbar') : store.l('You have the newest version', 'Du hast die neueste Version') }}</p>
        <h2>{{ store.t(newest.label) }} <small>{{ store.t(newest.date) }}</small></h2>
        <ul>@for (n of newest.news; track n.en) { <li>{{ store.t(n) }}</li> }</ul>
        <div class="t-loads">
          @for (d of downloads(); track d) {
            <button type="button" class="t-btn t-second" (click)="loaded.set(d)"><i class="bi bi-download" aria-hidden="true"></i> {{ d }}</button>
          }
        </div>
        <p class="t-note" aria-live="polite">@if (loaded()) { {{ store.l('The download would start now.', 'Jetzt würde der Download starten.') }} }</p>
        @if (outdated()) {
          <button type="button" class="t-btn t-primary" (click)="store.installed()">{{ store.l('I installed it on both units', 'Auf beiden Geräten installiert') }}</button>
        }
      </section>

      <section class="t-card t-mea">
        <h2>{{ store.l('Measure', 'Messen') }}</h2>
        @for (b of benchmarks; track b.id) {
          <a class="t-line" routerLink="/test/measure" [queryParams]="{ type: b.id }"><i class="bi {{ b.icon }}" aria-hidden="true"></i><span>{{ store.t(b.label) }}<small>{{ store.t(b.hint) }}</small></span>
            @if (store.last(b.id) !== undefined) { <b>{{ store.last(b.id)!.toLocaleString(store.s().lang) }} {{ b.unit }}</b> } @else { <i class="bi bi-chevron-right" aria-hidden="true"></i> }</a>
        }
      </section>

      <section class="t-card t-kno">
        <h2>{{ store.l('Known problems', 'Bekannte Probleme') }}</h2>
        <ul class="t-known">
          @for (p of store.inGroup('open'); track p.id) {
            <li><a [routerLink]="['/test/problems', p.id]">{{ store.t(p.text) }}<small>{{ p.status === 'failed' ? store.say(p) + ' · ' : '' }}{{ store.replies(p.id) }}</small></a>
              @if (p.mine) { <span class="t-tag">{{ store.l('From you', 'Von dir') }}</span> } @else {
              <span class="t-mebuttons">
              <button type="button" class="t-me" [class.on]="store.isMeToo(p)" [attr.aria-pressed]="store.isMeToo(p)" (click)="store.toggleMeToo(p)">
                @if (store.isMeToo(p)) { <i class="bi bi-check-lg" aria-hidden="true"></i> }{{ store.l('Me too', 'Ich auch') }}</button>
              <a class="t-me" [routerLink]="['/test/problems', p.id]" [queryParams]="{ but: 1 }">{{ store.l('But …', 'Aber …') }}</a></span> }</li>
          }
        </ul>
        @for (g of folded; track g.group) {
          @if (store.inGroup(g.group).length) {
            <details><summary>{{ store.l(g.en, g.de) }} ({{ store.inGroup(g.group).length }})</summary>
              <ul class="t-known">@for (p of store.inGroup(g.group); track p.id) { <li><a [routerLink]="['/test/problems', p.id]">{{ store.t(p.text) }}<small>{{ store.say(p) }}</small></a></li> }</ul>
            </details>
          }
        }
      </section>

    </main>`,
})
export class TesterHome {
  readonly store = inject(TesterStore);
  readonly newest = VERSIONS[0];
  readonly benchmarks = BENCHMARKS;
  readonly folded = [{ group: 'later', en: 'Later', de: 'Später' }, { group: 'done', en: 'Fixed', de: 'Behoben' }] as const;
  readonly loaded = signal('');
  readonly downloads = computed(() => [...new Set([this.store.used()!.air.device, this.store.used()!.ground.device])]);
  readonly outdated = computed(() => [this.store.used()!.air, this.store.used()!.ground].some(x => x.version !== NEWEST));
  readonly showHint = computed(() => this.store.contributed() && !this.store.s().hintClosed);
}
