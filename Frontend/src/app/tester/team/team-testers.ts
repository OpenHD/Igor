import { Component, inject, signal } from '@angular/core';
import { Invite, Member, TesterLive } from '../tester-live';
import { TesterStore } from '../tester-store';

/** Invitation links, and everyone who joined with one. */
@Component({
  selector: 'app-team-testers',
  template: `
    <main class="t-tasks">
      <section class="t-card">
        <h2>{{ store.l('Invite testers', 'Tester einladen') }}</h2>
        <form class="t-inline" (submit)="add($event)"><input maxlength="60" [attr.aria-label]="store.l('For whom?', 'Für wen?')" [placeholder]="store.l('For whom? For example: Telegram group', 'Für wen? Zum Beispiel: Telegram-Gruppe')" [value]="label()" (input)="label.set($any($event.target).value)" />
          <button type="submit" class="t-btn t-primary" [disabled]="!label().trim()">{{ store.l('Create link', 'Link erstellen') }}</button></form>
        <p class="t-quiet">{{ store.l('Anyone with the link can join, for 60 days.', 'Wer den Link hat, kann mitmachen. Er gilt 60 Tage.') }}</p>
        <p class="t-error" role="alert">@if (failed()) { {{ store.l('That did not work. Please try again.', 'Das hat nicht geklappt. Bitte versuche es noch einmal.') }} }</p>
        <ul class="t-rows">
          @for (x of invites(); track x.id) {
            <li class="t-result1"><b>{{ x.label }}</b> <small>{{ old(x) ? store.l('Expired', 'Abgelaufen') : store.l('Until', 'Bis') + ' ' + day(x.expiresAt) }} · {{ x.joined }} {{ store.l('joined', 'dabei') }}</small>
              <input readonly [attr.aria-label]="store.l('Link', 'Link') + ': ' + x.label" [value]="link(x)" (focus)="$any($event.target).select()" />
              <div class="t-chips"><button type="button" class="t-btn t-second" (click)="copy(x)"><i class="bi bi-clipboard" aria-hidden="true"></i> {{ copied() === x.id ? store.l('Copied', 'Kopiert') : store.l('Copy link', 'Link kopieren') }}</button>
                <button type="button" class="t-btn t-second t-danger" (click)="remove(x.id)">{{ sure() === x.id ? store.l('Really? The link stops working.', 'Wirklich? Der Link gilt dann nicht mehr.') : store.l('Delete', 'Löschen') }}</button></div></li>
          } @empty { <li class="t-quiet">{{ store.l('No invitations yet.', 'Noch keine Einladungen.') }}</li> }
        </ul>
      </section>
      <section class="t-card">
        <h2>{{ store.l('Testers', 'Tester') }} <small>{{ members().length }}</small></h2>
        <ul class="t-rows">
          @for (x of members(); track x.id) {
            <li class="t-result1"><b>{{ x.name }}</b> <small>{{ x.invitedBy }} · {{ store.l('since', 'seit') }} {{ day(x.createdAt) }} · {{ x.entries }} {{ x.entries === 1 ? store.l('contribution', 'Beitrag') : store.l('contributions', 'Beiträge') }}</small>
              <button type="button" class="t-btn t-second t-danger" (click)="kick(x.id)">{{ sure() === x.id ? store.l('Really delete the tester and all contributions?', 'Wirklich Tester und alle Beiträge löschen?') : store.l('Remove', 'Entfernen') }}</button></li>
          } @empty { <li class="t-quiet">{{ store.l('Nobody has joined yet.', 'Noch ist niemand dabei.') }}</li> }
        </ul>
      </section>
    </main>`,
})
export class TeamTesters {
  readonly store = inject(TesterStore);
  private readonly live = inject(TesterLive);
  readonly invites = signal<Invite[]>([]); readonly members = signal<Member[]>([]);
  readonly label = signal(''); readonly copied = signal(''); readonly sure = signal(''); readonly failed = signal(false);
  constructor() { this.run(() => Promise.resolve()); }
  link(x: Invite): string { return `${location.origin}/test/join/${x.code}`; }
  day(d: string): string { return new Date(d).toLocaleDateString(this.store.s().lang === 'de' ? 'de' : 'en-GB'); }
  old(x: Invite): boolean { return Date.parse(x.expiresAt) < Date.now(); }
  async copy(x: Invite): Promise<void> { try { await navigator.clipboard.writeText(this.link(x)); this.copied.set(x.id); } catch { this.failed.set(true); } }
  add(event: Event): void { event.preventDefault(); const label = this.label().trim(); if (label) this.run(async () => { await this.live.invite(label); this.label.set(''); }); }
  remove(id: string): void { this.confirm(id, () => this.live.removeInvite(id)); }
  kick(id: string): void { this.confirm(id, () => this.live.removeMember(id)); }
  private confirm(id: string, job: () => Promise<void>): void { if (this.sure() === id) this.run(job); else this.sure.set(id); }
  private async run(job: () => Promise<unknown>): Promise<void> {
    this.sure.set(''); this.failed.set(false);
    try { await job(); const [i, m] = await Promise.all([this.live.invites(), this.live.members()]); this.invites.set(i); this.members.set(m); } catch { this.failed.set(true); }
  }
}
