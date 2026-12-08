import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TesterStore } from './tester-store';
import { DEVICES } from './tester-data';

@Component({
  selector: 'app-tester-join',
  template: `
    <main class="t-join">
      <h1>{{ store.l('Help test OpenHD', 'Hilf mit, OpenHD zu testen') }}</h1>
      <p>{{ store.l('Try new versions and tell us what works.', 'Probiere neue Versionen aus und sag uns, was läuft.') }}</p>
      <form (submit)="go($event)">
        <label for="t-name">{{ store.l('What should we call you?', 'Wie dürfen wir dich nennen?') }}</label>
        <input id="t-name" autocomplete="nickname" maxlength="30" [value]="name()" (input)="name.set($any($event.target).value)" />
        <button class="t-btn t-primary" type="submit" [disabled]="!name().trim()">{{ store.l('Continue', 'Weiter') }}</button>
      </form>
      <p class="t-quiet">{{ store.l('No password, no email.', 'Kein Passwort, keine E-Mail.') }}</p>
    </main>`,
})
export class TesterJoin {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly name = signal('');
  go(event: Event): void {
    event.preventDefault();
    if (!this.name().trim()) return;
    this.store.set({ name: this.name().trim() });
    this.router.navigate(['/test/device']);
  }
}

@Component({
  selector: 'app-tester-device',
  imports: [RouterLink],
  template: `
    @if (store.s().device) {
      <a class="t-back" routerLink="/test"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</a>
    }
    <main>
      <h1>{{ store.l('What are you testing on?', 'Womit testest du?') }}</h1>
      <div class="t-list">
        @for (d of devices; track d) {
          <button type="button" class="t-row" (click)="pick(d)">
            <span>{{ d }}</span>
            <i class="bi" [class.bi-check-lg]="d === store.s().device" [class.bi-chevron-right]="d !== store.s().device" aria-hidden="true"></i>
          </button>
        }
      </div>
    </main>`,
})
export class TesterDevice {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly devices = DEVICES;
  pick(device: string): void { this.store.set({ device }); this.router.navigate(['/test']); }
}
