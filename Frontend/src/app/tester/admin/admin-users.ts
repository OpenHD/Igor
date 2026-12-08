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
          <p class="t-quiet">{{ isNew() ? t.l('In the real Igor you set a password here (6 characters or more).', 'Im echten Igor vergibst du hier ein Passwort (mindestens 6 Zeichen).') : '' }}</p>
          @if (problem()) { <p class="t-error">{{ problem() }}</p> }
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary" [disabled]="!!problem()">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      <p class="t-note" aria-live="polite">{{ said() }}</p>
      <ul class="a-list">
        @for (u of a.s().users; track u.id) {
          <li><span class="a-name"><i class="bi bi-person-circle" aria-hidden="true"></i><span><strong>{{ u.username }}@if (u.id === a.s().me) { <span class="t-tag"> {{ t.l('you', 'du') }}</span> }</strong><small>{{ roleText(u) }}</small></span></span>
            <span class="a-row"><button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + u.username" (click)="start(u)"><i class="bi bi-pencil" aria-hidden="true"></i></button>
              <button type="button" class="t-icon" [disabled]="!a.isOwner()" [attr.aria-label]="t.l('New password', 'Neues Passwort') + ': ' + u.username" (click)="said.set(t.l('Here you would set a new password for', 'Hier würdest du ein neues Passwort vergeben für') + ' ' + u.username)"><i class="bi bi-key" aria-hidden="true"></i></button>
              <button type="button" class="t-btn t-danger" [disabled]="!a.canDelete(u)" [attr.aria-label]="(sure() === u.id ? t.l('Really delete', 'Wirklich löschen') : t.l('Delete', 'Löschen')) + ': ' + u.username" (click)="remove(u)">@if (sure() === u.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span></li>
        }
      </ul>
      <dl class="t-facts a-roles">@for (r of roles(); track r.id) { <div><dt>{{ r.name }}</dt><dd>{{ r.can }}</dd></div> }</dl>
    </main>`,
})
export class AdminUsers {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore);
  readonly edit = signal<User | null>(null); readonly sure = signal(''); readonly said = signal('');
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
      : !e!.roles.length ? this.t.l('Choose at least one role.', 'Wähle mindestens eine Rolle.') : '';
  });
  roleText(u: User): string { return this.roles().filter(r => u.roles.includes(r.id)).map(r => r.name).join(', '); }
  start(u: User): void { this.edit.set(u); this.said.set(''); }
  /** An owner stays an owner, as in Igor. */
  locked(r: Role): boolean { return r === 'OWNER' && !!this.old()?.roles.includes('OWNER'); }
  toggle(r: Role): void { this.edit.update(e => e && { ...e, roles: e.roles.includes(r) ? e.roles.filter(x => x !== r) : [...e.roles, r] }); }
  remove(u: User): void { if (this.sure() !== u.id) { this.sure.set(u.id); return; } this.a.set({ users: this.a.s().users.filter(x => x.id !== u.id) }); this.sure.set(''); if (this.edit()?.id === u.id) this.edit.set(null); }
  save(event: Event): void { event.preventDefault(); const e = this.edit(); if (!e || this.problem()) return; this.a.set({ users: this.a.put(this.a.s().users, { ...e, username: e.username.trim() }) }); this.edit.set(null); }
}
