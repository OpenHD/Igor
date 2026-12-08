import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AREAS, Group, Problem, STATUSES } from './tester-data';
import { TesterStore } from './tester-store';

/** Everything about problems in one place: report one, follow your own, see what is known. */
@Component({
  selector: 'app-tester-problems',
  imports: [RouterLink],
  template: `
    <main>
      <header class="t-head t-end">
        <a class="t-btn t-primary" routerLink="/test/problems/new"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ store.s().draft ? store.l('Continue your report', 'Meldung fortsetzen') : store.l('Report a problem', 'Problem melden') }}</a></header>
      <nav class="t-views" [attr.aria-label]="store.l('View', 'Ansicht')">
        @for (v of views(); track v.id) {
          <a routerLink="/test/problems" [queryParams]="{ view: v.id }" [attr.aria-current]="view() === v.id ? 'page' : null">{{ v.label }} <b class="t-count">{{ v.count }}</b></a>
        }
      </nav>
      <input class="t-search" type="search" [attr.aria-label]="store.l('Search', 'Suchen')" [placeholder]="store.l('Search', 'Suchen')" [value]="search()" (input)="search.set($any($event.target).value)" />
      @if (view() !== 'mine') { <p class="t-quiet">{{ store.l('For your setup', 'Für deinen Aufbau') }}: {{ store.setupName(store.setup()) }}</p> }
      <ul class="t-plist">
        @for (p of list(); track p.id) {
          <li class="g-{{ group(p) }}">
            <i class="t-topic bi {{ icon(p) }}" aria-hidden="true"></i>
            <a [routerLink]="['/test/problems', p.id]"><strong>{{ store.t(p.text) }}</strong>
              @if (view() === 'mine') { <small>{{ store.reported(p) ? store.l('Reported by you', 'Von dir gemeldet') : store.l('You joined in', 'Du machst mit') }} · {{ store.replies(p.id) }}</small> }
              @else { <small><span class="t-pill">{{ groupName(p) }}</span> {{ p.status === 'failed' ? store.say(p) + ' · ' : '' }}{{ store.replies(p.id) }}</small> }
            </a>
            @if (view() === 'mine') {
              <div class="t-track4 {{ store.queue(p) }}"><span class="t-prog" aria-hidden="true">@for (n of [1, 2, 3, 4]; track n) { <span [class.on]="n <= store.step(p)"></span> }</span><b>{{ progress(p) }}</b></div>
            } @else if (view() === 'known') {
              @if (store.reported(p)) { <span class="t-tag">{{ store.l('From you', 'Von dir') }}</span> } @else {
                <span class="t-mebuttons">
                  <button type="button" class="t-me" [class.on]="store.isMeToo(p)" [attr.aria-pressed]="store.isMeToo(p)" (click)="store.toggleMeToo(p)">@if (store.isMeToo(p)) { <i class="bi bi-check-lg" aria-hidden="true"></i> }{{ store.l('Me too', 'Ich auch') }}</button>
                  <a class="t-me" [routerLink]="['/test/problems', p.id]" [queryParams]="{ but: 1 }">{{ store.l('But …', 'Aber …') }}</a></span> }
            }
          </li>
        } @empty { <li class="t-quiet">{{ search() ? store.l('Nothing found.', 'Nichts gefunden.') : view() === 'mine' ? store.l('You have not reported anything yet.', 'Du hast noch nichts gemeldet.') : store.l('Nothing here.', 'Hier ist nichts.') }}</li> }
      </ul>
    </main>`,
})
export class TesterProblems {
  readonly store = inject(TesterStore);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly search = signal('');
  private readonly lists = computed(() => ({
    mine: this.store.myProblems(),
    known: this.store.problems().filter(p => ['todo', 'waiting'].includes(this.store.queue(p))),
    rest: this.store.problems().filter(p => ['later', 'done'].includes(this.store.queue(p))),
  }));
  readonly view = computed(() => {
    const v = this.params().get('view');
    return v === 'mine' || v === 'known' || v === 'rest' ? v : this.lists().mine.length ? 'mine' : 'known';
  });
  readonly views = computed(() => [
    { id: 'mine', label: this.store.l('My reports', 'Meine Meldungen'), count: this.lists().mine.length },
    { id: 'known', label: this.store.l('Known', 'Bekannt'), count: this.lists().known.length },
    { id: 'rest', label: this.store.l('Later or fixed', 'Später oder behoben'), count: this.lists().rest.length },
  ]);
  readonly list = computed(() => { const q = this.search().trim().toLowerCase(); return this.lists()[this.view()].filter(p => this.store.t(p.text).toLowerCase().includes(q)); });
  group(p: Problem): Group { return this.store.isDone(p) ? 'done' : STATUSES[p.status].group; }
  groupName(p: Problem): string {
    const l = this.store.l.bind(this.store);
    return { need: l('We need you', 'Wir brauchen dich'), test: l('Please test', 'Bitte testen'), open: l('Open', 'Offen'), later: this.store.say(p), done: l('Fixed', 'Behoben') }[this.group(p)];
  }
  icon(p: Problem): string { return AREAS.find(a => a.id === this.store.areas(p)[0])!.icon; }
  progress(p: Problem): string {
    const l = this.store.l.bind(this.store);
    if (this.store.queue(p) === 'later') return this.store.say(p);
    if (p.status === 'failed') return this.store.say(p);
    if (p.status === 'info' || p.status === 'reproduce') return l('The team has a question', 'Das Team hat eine Frage');
    return [l('Reported', 'Gemeldet'), l('The team is on it', 'Das Team ist dran'), l('Please test the fix', 'Bitte Fix testen'), l('Fixed, with your help', 'Behoben, dank deiner Hilfe')][this.store.step(p) - 1];
  }
}
