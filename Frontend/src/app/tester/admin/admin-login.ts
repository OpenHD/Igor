import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { TesterStore } from '../tester-store';
import { AdminStore } from './admin-store';

/** Stands for Igor's login. A preview must not ask for a real password. */
@Component({
  selector: 'app-admin-login',
  template: `
    <main class="t-join"><div class="t-card">
      <h2>{{ t.l('Sign in', 'Anmelden') }}</h2>
      <p class="t-quiet">{{ t.l('Preview without a password', 'Vorschau ohne Passwort') }}</p>
      <form (submit)="go($event, who.value)"><label>{{ t.l('Username', 'Benutzername') }}<select #who>@for (u of a.s().users; track u.id) { <option [value]="u.id">{{ u.username }}</option> }</select></label>
        <button type="submit" class="t-btn t-primary">{{ t.l('Sign in', 'Anmelden') }}</button></form>
    </div></main>`,
})
export class AdminLogin {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly router = inject(Router);
  go(event: Event, id: string): void { event.preventDefault(); this.a.set({ me: id }); this.router.navigate(['/test/admin/images']); }
}

/** Who is signed in, above every admin page. */
@Component({
  selector: 'app-admin-me',
  template: `<i class="bi bi-person-circle" aria-hidden="true"></i> {{ a.me()?.username }} <button type="button" class="t-link" (click)="out()">{{ t.l('Sign out', 'Abmelden') }}</button>`,
  host: { class: 'a-me' },
})
export class AdminMe {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly router = inject(Router);
  out(): void { this.a.set({ me: '' }); this.router.navigate(['/test/admin/login']); }
}
