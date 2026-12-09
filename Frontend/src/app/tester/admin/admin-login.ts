import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterLive } from '../tester-live';
import { TesterStore } from '../tester-store';
import { AdminStore } from './admin-store';

/** Igor's login, for the team and the admins. The demo asks for no password. */
@Component({
  selector: 'app-admin-login',
  imports: [RouterLink],
  template: `
    <main class="t-join"><div class="t-card">
      <img class="t-joinpic" src="tester/craft-racer.webp" alt="" />
      <h2>{{ t.l('Sign in to Igor', 'Bei Igor anmelden') }}</h2>
      <p class="t-quiet">{{ t.l('For the OpenHD team.', 'Für das OpenHD-Team.') }} <a routerLink="/test">{{ t.l('Testers do not need this.', 'Tester brauchen das nicht.') }}</a></p>
      @if (a.live) {
        <form (submit)="go($event, name.value, pass.value)">
          <label>{{ t.l('Username', 'Benutzername') }}<input #name name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required /></label>
          <label>{{ t.l('Password', 'Passwort') }}<input #pass name="password" type="password" autocomplete="current-password" required /></label>
          @if (problem()) { <p class="t-error" role="alert">{{ problem() }}</p> }
          <button type="submit" class="t-btn t-primary" [disabled]="busy()">{{ busy() ? t.l('Signing in …', 'Anmelden …') : t.l('Sign in', 'Anmelden') }}</button>
        </form>
      } @else {
        <p class="t-quiet">{{ t.l('Preview without a password', 'Vorschau ohne Passwort') }}</p>
        <form (submit)="pick($event, who.value)"><label>{{ t.l('Username', 'Benutzername') }}<select #who>@for (u of a.s().users; track u.id) { <option [value]="u.id">{{ u.username }}</option> }</select></label>
          <button type="submit" class="t-btn t-primary">{{ t.l('Sign in', 'Anmelden') }}</button></form>
      }
    </div></main>`,
})
export class AdminLogin {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly tester = inject(TesterLive);
  private readonly router = inject(Router);
  private readonly next = inject(ActivatedRoute).snapshot.queryParamMap.get('next') ?? '';
  readonly busy = signal(false); readonly problem = signal('');
  async go(event: Event, name: string, password: string): Promise<void> {
    event.preventDefault();
    if (this.busy() || !name.trim() || !password) return;
    this.busy.set(true); this.problem.set('');
    const r = await this.a.signIn(name.trim(), password);
    if (r !== 'ok') {
      this.busy.set(false);
      this.problem.set(r === 'wrong' ? this.t.l('Username or password is wrong.', 'Benutzername oder Passwort stimmt nicht.') : this.t.l('Igor cannot be reached. Please try again later.', 'Igor ist nicht erreichbar. Bitte später noch einmal versuchen.'));
      return;
    }
    // The team pages ask Igor whether this is someone from the team.
    await this.tester.refresh();
    this.busy.set(false);
    this.router.navigateByUrl(this.next.startsWith('/test/') && !this.next.startsWith('/test/admin/login') ? this.next : '/test/admin/catalog');
  }
  pick(event: Event, id: string): void { event.preventDefault(); this.a.set({ me: id }); this.router.navigateByUrl(this.next.startsWith('/test/') ? this.next : '/test/admin/catalog'); }
}

/** Who is signed in, above every admin page. */
@Component({
  selector: 'app-admin-me',
  template: `<i class="bi bi-person-circle" aria-hidden="true"></i> {{ a.me()?.username }} <button type="button" class="t-link" (click)="out()">{{ t.l('Sign out', 'Abmelden') }}</button>`,
  host: { class: 'a-me' },
})
export class AdminMe {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly tester = inject(TesterLive);
  private readonly router = inject(Router);
  out(): void { this.a.signOut(); this.tester.team.set(false); this.router.navigate(['/test/admin/login']); }
}
