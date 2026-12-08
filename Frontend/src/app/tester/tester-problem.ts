import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, Router } from '@angular/router';
import { Location } from '@angular/common';
import { TesterStore } from './tester-store';
import { AREAS, Problem } from './tester-data';

// The steps live in the URL so the phone's back button works.
@Component({
  selector: 'app-tester-problem',
  imports: [RouterLink],
  template: `
    @if (done()) {
      <main class="t-done" aria-live="polite">
        <i class="bi bi-check-circle" aria-hidden="true"></i>
        <h1>{{ store.l('Thanks, got it!', 'Danke, ist notiert!') }}</h1>
        <p>{{ store.l('We will ask you again once it should be fixed.', 'Wir fragen dich wieder, sobald es behoben sein sollte.') }}</p>
        <a class="t-btn t-primary" routerLink="/test" replaceUrl>{{ store.l('Done', 'Fertig') }}</a>
      </main>
    } @else {
      <button type="button" class="t-back" (click)="back()"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</button>
      <main>
        @if (step() === 'area') {
          <a class="t-ctx" routerLink="/test/setups" [queryParams]="{ back: '/test/problem' }">{{ store.setupName(store.setup()) }} <b>{{ store.l('Switch', 'Wechseln') }}</b></a>
        } @else { <p class="t-quiet">{{ store.setupName(store.setup()) }} · {{ store.versionsText(store.used()!) }}</p> }
        @switch (step()) {
          @case ('area') {
            <h1>{{ store.l('What is wrong?', 'Wo klemmt es?') }}</h1>
            <div class="t-tiles">
              @for (a of areas; track a.id) {
                <a class="t-tile" routerLink="/test/problem" [queryParams]="{ area: a.id }"><i class="bi {{ a.icon }}" aria-hidden="true"></i>{{ store.t(a.label) }}</a>
              }
            </div>
            <a class="t-textlink" routerLink="/test/problem" [queryParams]="{ area: 'other', new: 1 }">{{ store.l('Something else', 'Etwas anderes') }}</a>
          }
          @case ('known') {
            <h1>{{ store.l('Is it one of these?', 'Ist es eines davon?') }}</h1>
            <div class="t-list">
              @for (p of known(); track p.id) {
                <button type="button" class="t-row" (click)="same(p)"><span>{{ store.t(p.text) }}</span><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
              }
            </div>
            <a class="t-btn t-outline" routerLink="/test/problem" [queryParams]="{ area: areaId(), new: 1 }">{{ store.l('No, something different', 'Nein, etwas anderes') }}</a>
          }
          @default {
            <h1><label for="t-what">{{ store.l('What happens?', 'Was passiert?') }}</label></h1>
            <form (submit)="send($event)">
              <textarea id="t-what" rows="4" [value]="text()" (input)="typed.set($any($event.target).value)"
                [placeholder]="store.l('One sentence is enough', 'Ein Satz reicht')"></textarea>
              <label class="t-btn t-outline t-file"><i class="bi bi-camera" aria-hidden="true"></i> {{ file() || store.l('Add photo, video or log', 'Foto, Video oder Log anhängen') }}
                <input type="file" (change)="pickFile($event)" /></label>
              <button class="t-btn t-primary" type="submit" [disabled]="!text().trim() && !file()">{{ store.l('Send', 'Absenden') }}</button>
            </form>
          }
        }
      </main>
    }`,
})
export class TesterProblem {
  readonly store = inject(TesterStore);
  private readonly location = inject(Location);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly areas = AREAS;
  readonly done = signal(false);
  readonly typed = signal<string | null>(null);
  readonly file = signal('');
  readonly areaId = computed(() => this.params().get('area') ?? '');
  readonly text = computed(() => this.typed() ?? this.params().get('text') ?? '');
  readonly known = computed(() => this.store.problems().filter(p => p.area === this.areaId()));
  readonly step = computed(() => !this.areaId() ? 'area' : this.params().get('new') || !this.known().length ? 'write' : 'known');

  // Opened directly (no page before this one in the app): go home instead of leaving the site.
  back(): void {
    if (this.router.lastSuccessfulNavigation()?.previousNavigation) this.location.back();
    else this.router.navigate(['/test']);
  }
  same(p: Problem): void {
    // Still seeing a problem that this version should fix means: the fix does not work.
    if (this.store.hasFix(p)) this.store.answer(p, 'no');
    else this.store.addMeToo(p);
    this.finish();
  }
  pickFile(event: Event): void { this.file.set((event.target as HTMLInputElement).files?.[0]?.name ?? ''); }
  send(event: Event): void {
    event.preventDefault();
    const text = this.text().trim();
    if (!text && !this.file()) return;
    this.store.report(AREAS.find(a => a.id === this.areaId())?.id ?? 'ui', text, this.file());
    this.finish();
  }
  private finish(): void { this.done.set(true); window.scrollTo({ top: 0 }); }
}
