import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterSpecs } from './tester-specs';
import { Mission, TesterStore } from './tester-store';

/** The cockpit: the setup on top, one list of things to do below. */
@Component({
  selector: 'app-tester-home',
  imports: [RouterLink, NgTemplateOutlet, TesterSpecs],
  template: `
    <main class="t-cockpit">
      <header class="t-head">
        <h1>{{ store.l('Hi', 'Hallo') }} {{ store.s().name }}</h1>
        <div class="t-tabs" role="group" [attr.aria-label]="store.l('My setups', 'Meine Aufbauten')">
          @for (x of store.s().setups; track x.id) {
            <button type="button" [attr.aria-pressed]="x.id === store.setup().id" (click)="store.set({ active: x.id })">{{ store.setupName(x) }}</button>
          }
          <a class="t-icon" [routerLink]="['/test/setups', store.setup().id]" [attr.aria-label]="store.l('Edit setup', 'Aufbau bearbeiten')"><i class="bi bi-pencil" aria-hidden="true"></i></a>
          <a class="t-icon" routerLink="/test/setups/new" [attr.aria-label]="store.l('New setup', 'Neuer Aufbau')"><i class="bi bi-plus-lg" aria-hidden="true"></i></a>
        </div>
      </header>

      @if (store.alarm(); as a) {
        <section class="t-alarm" role="alert"><i class="bi bi-exclamation-octagon" aria-hidden="true"></i><div><h2>{{ store.l('Do not fly with', 'Nicht fliegen mit') }} {{ store.versionName(a.version) }}</h2><p>{{ a.text }}</p></div>
          @if (store.best().id !== a.version) { <button type="button" class="t-btn t-second" (click)="view.set('version')">{{ store.l('Switch to', 'Wechseln zu') }} {{ store.t(store.best().label) }}</button> }</section>
      }

      <section class="t-bridge" [class.good]="store.works()">
        <app-tester-specs [u]="store.used()!">
          <div class="t-console">
            <div class="t-beam" aria-hidden="true"></div>
            <h2>{{ store.l('How is it going?', 'Wie läuft es?') }}</h2>
            <div class="t-two">
              <button type="button" class="t-big t-good" [class.on]="store.works()" [attr.aria-pressed]="store.works()" (click)="store.toggleWorks()">
                <i class="bi" [class.bi-hand-thumbs-up]="!store.works()" [class.bi-check-lg]="store.works()" aria-hidden="true"></i>{{ store.l('Works', 'Läuft') }}</button>
              <a class="t-big t-bad" routerLink="/test/problem"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>{{ store.l('Problem', 'Problem') }}</a>
            </div>
            <p class="t-note" aria-live="polite">{{ store.works() ? store.l('Thanks! Tap again to undo.', 'Danke! Nochmal tippen zum Zurücknehmen.') : store.l('One tap is enough.', 'Einmal tippen reicht.') }}</p>
          </div>
        </app-tester-specs>
      </section>

      <div class="t-views" role="group" [attr.aria-label]="store.l('View', 'Ansicht')">
        @for (v of views(); track v.id) {
          <button type="button" [attr.aria-pressed]="view() === v.id" (click)="view.set(v.id)">{{ v.label }}@if (v.count) { <b class="t-count">{{ v.count }}</b> }</button>
        }
        @if (view() === 'missions' && store.missions().length) {
          <div class="t-prog" role="img" [attr.aria-label]="doneCount() + ' / ' + store.missions().length">@for (m of store.missions(); track m.id) { <span [class.on]="$index < doneCount()"></span> }</div>
        }
      </div>

      @switch (view()) {
        @case ('missions') {
          <section class="t-missions">
            @for (m of list(); track m.id) {
              <button type="button" class="t-mission {{ m.kind }}" [class.sel]="m.id === current()?.id" [class.done]="m.done" [class.locked]="m.locked" [attr.aria-expanded]="m.id === current()?.id" (click)="selected.set(m.id); note.set('')">
                <i class="bi {{ m.done ? 'bi-check-lg' : m.locked ? 'bi-lock' : m.icon }}" aria-hidden="true"></i><span>{{ m.title }}<small>{{ m.sub }}</small></span></button>
              @if (m.id === current()?.id) {
                <div class="t-brief t-card"><div class="t-briefbody">
                  <small class="t-label">{{ kindName(m) }}</small>
                  <h2>{{ m.title }}</h2><p class="t-quiet">{{ m.sub }}</p>
                  @if (m.locked) {
                    <p class="t-first">{{ m.locked }}</p>
                  } @else if (m.kind === 'update') {
                    <ng-container [ngTemplateOutlet]="version" />
                  } @else if (m.done) {
                    <p class="t-answer" aria-live="polite"><i class="bi bi-check-lg" aria-hidden="true"></i> {{ thanks(m) }}
                      @if (m.kind === 'check' || m.task?.kind === 'try') { <button type="button" class="t-link" (click)="undo(m)">{{ store.l('Undo', 'Zurücknehmen') }}</button> }</p>
                  } @else if (m.kind === 'need') {
                    <form (submit)="answer($event, m)"><textarea rows="3" [attr.aria-label]="store.l('Your reply', 'Deine Antwort')" [placeholder]="store.l('One sentence is enough', 'Ein Satz reicht')" [value]="note()" (input)="note.set($any($event.target).value)"></textarea>
                      <button type="submit" class="t-btn t-primary" [disabled]="!note().trim()">{{ store.l('Send', 'Absenden') }}</button></form>
                  } @else if (m.task && m.task.kind !== 'try') {
                    <a class="t-btn t-primary" routerLink="/test/measure" [queryParams]="{ type: m.task.kind }">{{ store.l('Start', 'Los geht’s') }}</a>
                  } @else {
                    @if (m.task) { <textarea rows="2" [attr.aria-label]="store.l('Say more (optional)', 'Mehr dazu (freiwillig)')" [placeholder]="store.l('Say more (optional)', 'Mehr dazu (freiwillig)')" [value]="note()" (input)="note.set($any($event.target).value)"></textarea> }
                    <div class="t-two">
                      <button type="button" class="t-big t-good" (click)="say(m, 'yes')"><i class="bi bi-check-lg" aria-hidden="true"></i>{{ word(m, 'yes') }}</button>
                      <button type="button" class="t-big t-bad" (click)="say(m, 'no')"><i class="bi bi-x-lg" aria-hidden="true"></i>{{ word(m, 'no') }}</button>
                    </div>
                  }
                  @if (m.problem) {
                    <div class="t-brieffoot">
                      @if (m.kind === 'check' && !m.locked && !m.done) { <a class="t-textlink" [routerLink]="['/test/problems', m.id]" [queryParams]="{ but: 1 }">{{ store.l('Yes, but …', 'Ja, aber …') }}</a> }
                      <a class="t-textlink" [routerLink]="['/test/problems', m.id]">{{ store.l('What others say', 'Was andere sagen') }}</a>
                    </div>
                  }
                </div></div>
              }
            } @empty { <p class="t-card t-quiet">{{ store.l('Nothing to do. Enjoy flying!', 'Gerade nichts zu tun. Guten Flug!') }}</p> }
          </section>
        }
        @case ('known') {
          <section class="t-card t-kno">
            <ul class="t-known">
              @for (p of store.inGroup('open'); track p.id) {
                <li><a [routerLink]="['/test/problems', p.id]">{{ store.t(p.text) }}<small>{{ p.status === 'failed' ? store.say(p) + ' · ' : '' }}{{ store.replies(p.id) }}</small></a>
                  @if (p.mine) { <span class="t-tag">{{ store.l('From you', 'Von dir') }}</span> } @else {
                  <span class="t-mebuttons">
                  <button type="button" class="t-me" [class.on]="store.isMeToo(p)" [attr.aria-pressed]="store.isMeToo(p)" (click)="store.toggleMeToo(p)">
                    @if (store.isMeToo(p)) { <i class="bi bi-check-lg" aria-hidden="true"></i> }{{ store.l('Me too', 'Ich auch') }}</button>
                  <a class="t-me" [routerLink]="['/test/problems', p.id]" [queryParams]="{ but: 1 }">{{ store.l('But …', 'Aber …') }}</a></span> }</li>
              } @empty { <li class="t-quiet">{{ store.l('Nothing known for your devices.', 'Für deine Geräte ist nichts bekannt.') }}</li> }
            </ul>
            @for (g of folded; track g.group) {
              @if (store.inGroup(g.group).length) {
                <details><summary>{{ store.l(g.en, g.de) }} ({{ store.inGroup(g.group).length }})</summary>
                  <ul class="t-known">@for (p of store.inGroup(g.group); track p.id) { <li><a [routerLink]="['/test/problems', p.id]">{{ store.t(p.text) }}<small>{{ store.say(p) }}</small></a></li> }</ul>
                </details>
              }
            }
          </section>
        }
        @default { <section class="t-card t-version"><h2>{{ store.t(store.best().label) }}</h2><ng-container [ngTemplateOutlet]="version" /></section> }
      }

      <ng-template #version>
        <p class="t-quiet">{{ store.t(store.best().date) }} · {{ store.outdated() || store.alarm() ? store.l('Available', 'Verfügbar') : store.l('You have the newest version', 'Du hast die neueste Version') }}</p>
        <ul>@for (n of store.best().news; track n.en) { <li>{{ store.t(n) }}</li> }</ul>
        <div class="t-loads">
          @for (d of downloads(); track d) { <button type="button" class="t-btn t-second" (click)="loaded.set(d)"><i class="bi bi-download" aria-hidden="true"></i> {{ d }}</button> }
          @if (store.outdated() || store.alarm()) { <button type="button" class="t-btn t-primary" (click)="store.installed()">{{ store.l('I installed it on both units', 'Auf beiden Geräten installiert') }}</button> }
        </div>
        <p class="t-note" aria-live="polite">@if (loaded()) { {{ store.l('The download would start now.', 'Jetzt würde der Download starten.') }} }</p>
      </ng-template>

      @if (store.contributed() && !store.s().hintClosed) {
        <aside class="t-hint">
          <p>{{ store.l('Your access only works in this browser. Later you can keep it with an account.', 'Dein Zugang gilt nur in diesem Browser. Später kannst du ihn mit einem Konto sichern.') }}</p>
          <button type="button" (click)="store.set({ hintClosed: true })">{{ store.l('Got it', 'Verstanden') }}</button>
        </aside>
      }
    </main>`,
})
export class TesterHome {
  readonly store = inject(TesterStore);
  readonly folded = [{ group: 'later', en: 'Later', de: 'Später' }, { group: 'done', en: 'Fixed', de: 'Behoben' }] as const;
  readonly loaded = signal('');
  readonly note = signal('');
  readonly view = signal<'missions' | 'known' | 'version'>('missions');
  readonly views = computed(() => [
    { id: 'missions' as const, label: this.store.l('Missions', 'Missionen'), count: this.store.openMissions() },
    { id: 'known' as const, label: this.store.l('Known problems', 'Bekannte Probleme'), count: 0 },
    { id: 'version' as const, label: this.store.t(this.store.best().label), count: 0 },
  ]);
  /** Another setup starts with its own first mission. */
  readonly selected = linkedSignal<string, string>({ source: () => this.store.setup().id, computation: () => '' });
  readonly current = computed<Mission | undefined>(() => {
    const all = this.store.missions();
    return all.find(m => m.id === this.selected()) ?? all.find(m => !m.done && !m.locked) ?? all[0];
  });
  /** What can be done now comes first. The open one keeps its place, so it does not jump away when answered. */
  readonly list = computed(() => {
    const rank = (m: Mission) => m.id === this.current()?.id ? 0 : m.done ? 2 : m.locked ? 1 : 0;
    return [...this.store.missions()].sort((a, b) => rank(a) - rank(b));
  });
  readonly doneCount = computed(() => this.store.missions().filter(m => m.done).length);
  readonly downloads = computed(() => [...new Set([this.store.used()!.air.device, this.store.used()!.ground.device])]);

  kindName(m: Mission): string {
    const l = this.store.l.bind(this.store);
    return { update: l('Update', 'Update'), need: l('We need you', 'Wir brauchen dich'), check: l('Please test', 'Bitte testen'), task: l('Request', 'Auftrag') }[m.kind];
  }
  word(m: Mission, v: 'yes' | 'no'): string {
    const l = this.store.l.bind(this.store);
    if (m.task) return v === 'yes' ? l('Works', 'Klappt') : l('Does not work', 'Klappt nicht');
    if (m.problem?.status === 'retest') return v === 'yes' ? l('Gone', 'Weg') : l('Still there', 'Noch da');
    return v === 'yes' ? l('Fixed', 'Behoben') : l('Not fixed', 'Nicht behoben');
  }
  thanks(m: Mission): string {
    const l = this.store.l.bind(this.store);
    if (!m.problem || m.kind !== 'check') return l('Thanks, the team has it.', 'Danke, das Team hat es bekommen.');
    return this.store.isDone(m.problem) ? l('Thanks! Enough testers confirmed it: fixed.', 'Danke! Genug Tester haben bestätigt: behoben.')
      : this.store.check(m.problem) === 'yes' ? l('Thanks, it is gone for you.', 'Danke, bei dir ist es weg.') : l('Thanks, we tell the team.', 'Danke, das Team bekommt Bescheid.');
  }
  // The answered mission stays open, so the thanks and the undo button are seen.
  say(m: Mission, v: 'yes' | 'no'): void {
    this.selected.set(m.id);
    if (m.task) this.store.answerTask(m.id, v, this.note().trim()); else this.store.answer(m.problem!, v);
    this.note.set('');
  }
  undo(m: Mission): void { if (m.task) this.store.answerTask(m.id); else this.store.answer(m.problem!); }
  answer(event: Event, m: Mission): void {
    event.preventDefault();
    if (!this.note().trim()) return;
    this.selected.set(m.id);
    this.store.reply(m.id, 'note', this.note().trim(), '');
    this.note.set('');
  }
}
