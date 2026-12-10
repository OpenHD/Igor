import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { LIVE, TesterLive } from './tester-live';
import { TesterStore } from './tester-store';

@Component({
  selector: 'app-tester-join',
  template: `
    <main class="t-join"><div class="t-card">
      <img class="t-joinpic" src="tester/craft-racer.webp" alt="" />
      <h1>{{ store.l('Help test OpenHD', 'Hilf mit, OpenHD zu testen') }}</h1>
      <p>{{ store.l('Try new versions and tell us what works.', 'Probiere neue Versionen aus und sag uns, was läuft.') }}</p>
      @if (live && !code) { <p class="t-first">{{ store.l('You need an invitation link from the team.', 'Du brauchst einen Einladungslink vom Team.') }}</p> } @else {
      <form (submit)="go($event)">
        <label for="t-name">{{ store.l('What should we call you?', 'Wie dürfen wir dich nennen?') }}</label>
        <input id="t-name" autocomplete="nickname" maxlength="30" [value]="name()" (input)="name.set($any($event.target).value)" />
        <button class="t-btn t-primary" type="submit" [disabled]="!name().trim() || busy()">{{ store.l('Continue', 'Weiter') }}</button>
        @if (error()) { <p class="t-error" role="alert">{{ error() }}</p> }
      </form> }
      <p class="t-quiet">{{ store.l('No password, no email.', 'Kein Passwort, keine E-Mail.') }}@if (live) { {{ store.l('Other testers see your name, your setups and what you write.', 'Andere Tester sehen deinen Namen, deine Aufbauten und was du schreibst.') }} }</p>
    </div></main>`,
})
export class TesterJoin {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly live = LIVE;
  private readonly server = inject(TesterLive);
  readonly code = inject(ActivatedRoute).snapshot.paramMap.get('code') ?? '';
  readonly name = signal(''); readonly busy = signal(false); readonly error = signal('');
  async go(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.name().trim() || this.busy()) return;
    if (LIVE) {
      this.busy.set(true); this.error.set('');
      const l = this.store.l.bind(this.store), answer = await this.server.join(this.code, this.name().trim());
      this.busy.set(false);
      if (answer !== 'ok') {
        this.error.set({ code: l('This invitation is no longer valid. Please ask for a new one.', 'Diese Einladung gilt nicht mehr. Bitte frag nach einer neuen.'), name: l('Please choose another name.', 'Bitte wähle einen anderen Namen.'),
          later: l('That did not work. Please try again in a minute.', 'Das hat nicht geklappt. Bitte versuche es in einer Minute noch einmal.') }[answer]);
        return;
      }
    }
    this.store.set({ name: this.name().trim() });
    if (LIVE) this.server.refresh();
    this.router.navigate(['/test/setups/new']);
  }
}
