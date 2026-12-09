import { Component, computed, inject, signal } from '@angular/core';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { AdminStore, Role, User } from './admin-store';

@Component({
  selector: 'app-admin-users',
  imports: [AdminMe],
  template: `
    <main>
      <header class="t-head"><app-admin-me /><button type="button" class="t-btn t-primary" (click)="start({ id: a.newId(), username: '', roles: ['USER'] })"><i class="bi bi-person-plus" aria-hidden="true"></i> {{ t.l('New user', 'Neuer Benutzer') }}</button></header>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Username', 'Benutzername') }}<input autocomplete="off" [value]="e.username" (input)="edit.set({ id: e.id, roles: e.roles, username: $any($event.target).value })" /></label>
          <fieldset><legend>{{ t.l('Roles', 'Rollen') }}</legend><div class="t-chips">@for (r of roles(); track r.id) { <button type="button" class="t-pick" [attr.aria-pressed]="e.roles.includes(r.id)" [disabled]="locked(r.id)" (click)="toggle(r.id)">{{ r.name }}</button> }</div></fieldset>
          @if (isNew()) { <label>{{ t.l('Password', 'Passwort') }}<input type="password" autocomplete="new-password" [value]="password()" (input)="password.set($any($event.target).value)" /></label> }
          @if (problem()) { <p class="t-error">{{ problem() }}</p> }
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary" [disabled]="!!problem() || busy()">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (keyFor(); as k) {
        <form class="t-card a-edit" (submit)="savePassword($event)">
          <label>{{ t.l('New password for', 'Neues Passwort für') }} {{ k.username }}<input type="password" autocomplete="new-password" [value]="password()" (input)="password.set($any($event.target).value)" /></label>
          @if (password() && password().length < 6) { <p class="t-error">{{ t.l('At least 6 characters.', 'Mindestens 6 Zeichen.') }}</p> }
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="keyFor.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary" [disabled]="password().length < 6 || busy()">{{ t.l('Set password', 'Passwort setzen') }}</button></div>
        </form>
      }
      @if (a.error()) { <p class="t-error" role="alert">{{ a.error() }}</p> }
      <p class="t-note" aria-live="polite">{{ said() }}</p>
      <ul class="a-list">
        @for (u of a.s().users; track u.id) {
          <li><span class="a-name"><i class="bi bi-person-circle" aria-hidden="true"></i><span><strong>{{ u.username }}@if (u.id === a.me()?.id) { <span class="t-tag"> {{ t.l('you', 'du') }}</span> }</strong><small>{{ roleText(u) }}@if (u.githubLogin) { · <i class="bi bi-github" aria-hidden="true"></i> {{ t.l('roles from GitHub', 'Rollen aus GitHub') }} }</small></span></span>
            <span class="a-row"><button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + u.username" (click)="start(u)"><i class="bi bi-pencil" aria-hidden="true"></i></button>
              <button type="button" class="t-icon" [disabled]="!a.isOwner()" [attr.aria-label]="t.l('New password', 'Neues Passwort') + ': ' + u.username" (click)="startPassword(u)"><i class="bi bi-key" aria-hidden="true"></i></button>
              <button type="button" class="t-btn t-danger" [disabled]="!a.canDelete(u)" [attr.aria-label]="(sure() === u.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + u.username" (click)="remove(u)">@if (sure() === u.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span></li>
        }
      </ul>
      <dl class="t-facts a-roles">@for (r of roles(); track r.id) { <div><dt>{{ r.name }}</dt><dd>{{ r.can }}</dd></div> }</dl>
    </main>`,
})
export class AdminUsers {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  readonly edit = signal<User | null>(null); readonly sure = signal(''); readonly said = signal('');
  readonly keyFor = signal<User | null>(null); readonly password = signal(''); readonly busy = signal(false);
  readonly roles = computed<{ id: Role; name: string; can: string }[]>(() => [
    { id: 'OWNER', name: this.t.l('Owner', 'Inhaber'), can: this.t.l('May do everything, cannot be deleted', 'Darf alles, kann nicht gelöscht werden') },
    { id: 'ADMIN', name: this.t.l('Administrator', 'Administrator'), can: this.t.l('Manages images and users', 'Verwaltet Images und Benutzer') },
    { id: 'USER', name: this.t.l('User', 'Benutzer'), can: this.t.l('Basic access', 'Einfacher Zugang') }]);
  private readonly old = computed(() => this.a.s().users.find(u => u.id === this.edit()?.id));
  readonly isNew = computed(() => !this.old());
  readonly problem = computed(() => {
    const e = this.edit(), name = e?.username.trim().toLowerCase() ?? '';
    return name.length < 3 ? this.t.l('The name needs at least 3 characters.', 'Der Name braucht mindestens 3 Zeichen.')
      : this.a.s().users.some(u => u.id !== e!.id && u.username.toLowerCase() === name) ? this.t.l('This name is taken.', 'Diesen Namen gibt es schon.')
      : !e!.roles.length ? this.t.l('Choose at least one role.', 'Wähle mindestens eine Rolle.')
      : this.isNew() && this.password().length < 6 ? this.t.l('The password needs at least 6 characters.', 'Das Passwort braucht mindestens 6 Zeichen.') : '';
  });
  roleText(u: User): string { return this.roles().filter(r => u.roles.includes(r.id)).map(r => r.name).join(', '); }
  start(u: User): void { this.edit.set(u); this.keyFor.set(null); this.password.set(''); this.said.set(''); }
  startPassword(u: User): void { this.keyFor.set(u); this.edit.set(null); this.password.set(''); this.said.set(''); }
  async savePassword(event: Event): Promise<void> {
    event.preventDefault(); const u = this.keyFor(); if (!u || this.password().length < 6 || this.busy()) return;
    this.busy.set(true); const ok = await this.a.setPassword(u.id, this.password()); this.busy.set(false);
    if (ok) { this.keyFor.set(null); this.password.set(''); this.said.set(this.t.l('New password set for', 'Neues Passwort gesetzt für') + ' ' + u.username); }
  }
  /** An owner stays an owner, as in Igor. */
  locked(r: Role): boolean { return r === 'OWNER' && !!this.old()?.roles.includes('OWNER'); }
  toggle(r: Role): void { this.edit.update(e => e && { ...e, roles: e.roles.includes(r) ? e.roles.filter(x => x !== r) : [...e.roles, r] }); }
  async remove(u: User): Promise<void> { if (this.sure() !== u.id) { this.sure.set(u.id); return; } this.sure.set(''); if (await this.a.removeUser(u.id) && this.edit()?.id === u.id) this.edit.set(null); }
  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.edit(); if (!e || this.problem() || this.busy()) return;
    this.busy.set(true); const ok = await this.a.saveUser({ ...e, username: e.username.trim() }, this.password()); this.busy.set(false);
    if (ok) { this.edit.set(null); this.password.set(''); }
  }
}
