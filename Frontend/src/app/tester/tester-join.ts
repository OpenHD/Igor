import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TesterStore } from './tester-store';

@Component({
  selector: 'app-tester-join',
  template: `
    <main class="t-join"><div class="t-card">
      <img class="t-joinpic" src="tester/craft-racer.webp" alt="" />
      <h1>{{ store.l('Help test OpenHD', 'Hilf mit, OpenHD zu testen') }}</h1>
      <p>{{ store.l('Try new versions and tell us what works.', 'Probiere neue Versionen aus und sag uns, was läuft.') }}</p>
      <form (submit)="go($event)">
        <label for="t-name">{{ store.l('What should we call you?', 'Wie dürfen wir dich nennen?') }}</label>
        <input id="t-name" autocomplete="nickname" maxlength="30" [value]="name()" (input)="name.set($any($event.target).value)" />
        <button class="t-btn t-primary" type="submit" [disabled]="!name().trim()">{{ store.l('Continue', 'Weiter') }}</button>
      </form>
      <p class="t-quiet">{{ store.l('No password, no email.', 'Kein Passwort, keine E-Mail.') }}</p>
    </div></main>`,
})
export class TesterJoin {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly name = signal('');
  go(event: Event): void {
    event.preventDefault();
    if (!this.name().trim()) return;
    this.store.set({ name: this.name().trim() });
    this.router.navigate(['/test/setups/new']);
  }
}
