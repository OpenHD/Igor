import { Component, OnInit, inject, signal } from '@angular/core';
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
        @if (github()) {
          <a class="t-btn t-primary a-github" [href]="githubHref()"><i class="bi bi-github" aria-hidden="true"></i> {{ t.l('Sign in with GitHub', 'Mit GitHub anmelden') }}</a>
          <p class="t-quiet">{{ t.l('For members of the GitHub organisation', 'Für Mitglieder der GitHub-Organisation') }} {{ github() }}.</p>
          @if (githubProblem()) { <p class="t-error" role="alert">{{ githubProblem() }}</p> }
          <p class="t-quiet">{{ t.l('Or with an Igor account:', 'Oder mit einem Igor-Konto:') }}</p>
        }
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
export class AdminLogin implements OnInit {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  private readonly tester = inject(TesterLive);
  private readonly router = inject(Router);
  private readonly next = inject(ActivatedRoute).snapshot.queryParamMap.get('next') ?? '';
  readonly busy = signal(false); readonly problem = signal('');
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  /** The organisation, when Igor offers sign-in with GitHub. */
  readonly github = signal('');
  readonly githubProblem = signal(({
    denied: this.t.l('This GitHub account is not a member of the organisation.', 'Dieses GitHub-Konto ist kein Mitglied der Organisation.'),
    expired: this.t.l('The sign-in took too long or was started elsewhere. Please try again.', 'Die Anmeldung hat zu lange gedauert oder wurde woanders begonnen. Bitte noch einmal.'),
    cancelled: this.t.l('The sign-in with GitHub was cancelled.', 'Die Anmeldung mit GitHub wurde abgebrochen.'),
    error: this.t.l('GitHub could not be asked. Please try again later.', 'GitHub war nicht erreichbar. Bitte später noch einmal.'),
  } as Record<string, string>)[this.query.get('github') ?? ''] ?? '');
  githubHref(): string { return '/api/auth/github/start' + (this.next ? '?next=' + encodeURIComponent(this.next) : ''); }
  async ngOnInit(): Promise<void> {
    if (!this.a.live || typeof window === 'undefined') return;
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (token) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
      this.a.useToken(token);
      await this.tester.refresh();
      this.router.navigateByUrl(this.target());
      return;
    }
    try {
      const r = await fetch('/api/auth/github');
      const info = r.ok ? await r.json() as { enabled?: boolean; org?: string } : {};
      if (info.enabled) this.github.set(info.org ?? 'GitHub');
    } catch { /* Igor not reachable: only the password form */ }
  }
  private target(): string { return this.next.startsWith('/test/') && !this.next.startsWith('/test/admin/login') ? this.next : '/test/admin/catalog'; }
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
    this.router.navigateByUrl(this.target());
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
