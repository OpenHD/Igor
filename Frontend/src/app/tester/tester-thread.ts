import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PostKind, STATUSES, Snapshot, Status } from './tester-data';
import { TesterSpecs } from './tester-specs';
import { TesterStore } from './tester-store';

/** One problem with everything people said about it. */
@Component({
  selector: 'app-tester-thread',
  imports: [RouterLink, TesterSpecs],
  template: `
    <main class="t-flow">
      <nav class="t-pickcol t-wide-only" [attr.aria-label]="store.l('Known problems', 'Bekannte Probleme')">
        <div class="t-tiles">
          @for (x of store.problems(); track x.id) {
            <a class="t-tile" [class.on]="x.id === id()" [routerLink]="['/test/problems', x.id]">{{ store.t(x.text) }}</a>
          }
        </div>
      </nav>
      <div class="t-detail t-card t-thread">
        <a class="t-back" routerLink="/test"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</a>
        @if (thread(); as t) {
          <h1>{{ t.title }}</h1>
          <p class="t-state {{ group() }}"><b>{{ groupName() }}</b> {{ store.isDone(t.problem) ? store.t(states.confirmed.say) : store.say(t.problem) }}</p>
          @if (needsUpdate()) { <p class="t-quiet">{{ store.l('Install test version 12 to check it.', 'Zum Testen erst Testversion 12 installieren.') }}</p> }
          @if (store.s().team) {
            <div class="t-team"><h2>{{ store.l('Team: what is the state?', 'Team: Wie ist der Stand?') }}</h2>
              <div class="t-chips">
                @for (s of statusList; track s) {
                  <button type="button" class="t-pick" [attr.aria-pressed]="t.problem.status === s" (click)="store.setState(id(), s, '')">{{ store.t(states[s].team) }}</button>
                }
              </div>
              @if (states[t.problem.status].group === 'need') {
                <input maxlength="140" [attr.aria-label]="store.l('Question to the testers', 'Frage an die Tester')" [placeholder]="store.l('Your question to the testers', 'Deine Frage an die Tester')" [value]="t.problem.ask ? store.t(t.problem.ask) : ''" (change)="store.setState(id(), t.problem.status, $any($event.target).value.trim())" />
              }
            </div>
          }
          @if (t.mine) { <p class="t-quiet">{{ used(t.mine.used) }}@if (store.extras(t.mine.used).length) { · {{ store.extras(t.mine.used).join(' · ') }} }@if (t.mine.file) { · {{ t.mine.file }} }</p> }
          <ol class="t-posts" aria-live="polite">
            @for (p of t.posts; track p.id) {
              <li [class.team]="p.team">
                <div><b>{{ p.name }}</b> <span class="t-kind {{ p.kind }}">{{ p.team ? 'OpenHD' : label(p.kind) }}</span>
                  @if (p.own) { <button type="button" class="t-link" (click)="store.removePost(p.id)">{{ store.l('Delete', 'Löschen') }}</button> }</div>
                @if (p.text) { <p>{{ p.text }}</p> }
                @if (p.file) { <p><i class="bi bi-paperclip" aria-hidden="true"></i> {{ p.file }}</p> }
                @if (p.used) { <small>{{ p.used }}</small> }
                @if (p.extras.length) { <details><summary>{{ store.l('More about the setup', 'Mehr zum Aufbau') }}</summary><small class="t-extras">{{ p.extras.join('\n') }}</small></details> }
              </li>
            } @empty { <li class="t-quiet">{{ store.l('No replies yet.', 'Noch keine Antworten.') }}</li> }
          </ol>
          <form class="t-reply" (submit)="send($event)">
            <h2>{{ t.test ? store.l('Is it fixed for you?', 'Ist es bei dir behoben?') : store.l('How is it for you?', 'Wie ist es bei dir?') }}</h2>
            <div class="t-chips">
              @for (k of kinds; track k) {
                <button type="button" class="t-pick" [attr.aria-pressed]="kind() === k" (click)="kind.set(kind() === k ? 'note' : k)">{{ ask(k) }}</button>
              }
            </div>
            <textarea rows="2" [attr.aria-label]="store.l('Your reply', 'Deine Antwort')" [value]="text()" (input)="text.set($any($event.target).value)"
              [placeholder]="kind() === 'but' ? store.l('But what? One sentence is enough', 'Aber was? Ein Satz reicht') : store.l('Say more (optional)', 'Mehr dazu (freiwillig)')"></textarea>
            <small>{{ store.l('Sent along:', 'Wird mitgeschickt:') }} {{ used(store.used()!) }}@if (store.extras(store.used()!).length) { · {{ store.l('parts and notes', 'Teile und Anmerkungen') }} }</small>
            <div class="t-sendrow">
              <label class="t-btn t-second t-file"><i class="bi bi-paperclip" aria-hidden="true"></i> {{ file() || store.l('Photo, video or log', 'Foto, Video oder Log') }}<input type="file" (change)="pickFile($event)" /></label>
              <button class="t-btn t-primary" type="submit" [disabled]="!ready()">{{ store.l('Send', 'Absenden') }}</button>
            </div>
          </form>
        } @else {
          <h1>{{ store.l('This problem no longer exists.', 'Dieses Problem gibt es nicht mehr.') }}</h1>
        }
      </div>
      <aside class="t-aside t-card"><app-tester-specs [u]="store.used()!" [title]="store.setupName(store.setup())" /></aside>
    </main>`,
})
export class TesterThread {
  readonly store = inject(TesterStore);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  readonly kinds: PostKind[] = ['same', 'but', 'not'];
  readonly id = computed(() => this.params().get('id') ?? '');
  readonly thread = computed(() => this.store.thread(this.id()));
  readonly states = STATUSES;
  readonly statusList = Object.keys(STATUSES) as Status[];
  readonly group = computed(() => { const p = this.thread()!.problem; return this.store.isDone(p) ? 'done' : STATUSES[p.status].group; });
  readonly groupName = computed(() => {
    const l = this.store.l.bind(this.store);
    return { need: l('We need you:', 'Wir brauchen dich:'), test: l('Please test:', 'Bitte testen:'), open: l('Open', 'Offen'), later: l('Later:', 'Später:'), done: l('Fixed:', 'Behoben:') }[this.group()];
  });
  readonly needsUpdate = computed(() => { const t = this.thread()!; return STATUSES[t.problem.status].group === 'test' && !t.test; });
  readonly kind = signal<PostKind>('note');
  readonly text = signal('');
  readonly file = signal('');
  readonly ready = computed(() => !!this.text().trim() || this.kind() !== 'but' && (this.kind() !== 'note' || !!this.file()));

  constructor() {
    // Another thread: never carry over a half-written reply.
    effect(() => { this.id(); untracked(() => this.clear(this.route.snapshot.queryParamMap.get('but') ? 'but' : 'note')); });
  }
  label(k: PostKind): string {
    const l = this.store.l.bind(this.store);
    return { same: l('Same here', 'Genau so'), but: l('Yes, but', 'Ja, aber'), not: l('Not for me', 'Bei mir nicht'), fixed: l('Fixed', 'Behoben'), almost: l('Almost, but', 'Fast, aber'), broken: l('Not fixed', 'Nicht behoben'), note: '' }[k];
  }
  /** On the buttons; for a problem that should be fixed the question is the other way round. */
  ask(k: PostKind): string {
    if (this.thread()?.test && this.thread()?.problem.status === 'retest') return { same: this.store.l('Still there', 'Noch da'), but: this.store.l('Yes, but', 'Ja, aber') + ' …', not: this.store.l('Gone', 'Weg') }[k as 'same' | 'but' | 'not'];
    const label = this.label(this.real(k)); return k === 'but' ? label + ' …' : label;
  }
  private real(k: PostKind): PostKind { return !this.thread()?.test ? k : k === 'same' ? 'broken' : k === 'but' ? 'almost' : k === 'not' ? 'fixed' : k; }
  used(u: Snapshot): string { return this.store.usedText(u); }
  pickFile(event: Event): void { this.file.set((event.target as HTMLInputElement).files?.[0]?.name ?? ''); }
  send(event: Event): void {
    event.preventDefault();
    if (!this.ready()) return;
    this.store.reply(this.id(), this.real(this.kind()), this.text().trim(), this.file());
    this.clear('note');
  }
  private clear(kind: PostKind): void { this.kind.set(kind); this.text.set(''); this.file.set(''); }
}
