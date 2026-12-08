import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, Router } from '@angular/router';
import { Location } from '@angular/common';
import { TesterSpecs } from './tester-specs';
import { TesterStore } from './tester-store';
import { AREAS } from './tester-data';

// The steps live in the URL so the phone's back button works.
@Component({
  selector: 'app-tester-problem',
  imports: [RouterLink, TesterSpecs],
  template: `
    @if (done()) {
      <main class="t-done" aria-live="polite">
        <i class="bi bi-check-circle" aria-hidden="true"></i>
        <h1>{{ store.l('Thanks, got it!', 'Danke, ist notiert!') }}</h1>
        <p>{{ store.l('We will ask you again once it should be fixed.', 'Wir fragen dich wieder, sobald es behoben sein sollte.') }}</p>
        <div class="t-donebuttons"><a class="t-btn t-primary" routerLink="/test" replaceUrl>{{ store.l('Done', 'Fertig') }}</a>
        <a class="t-btn t-second" routerLink="/test/problems" [queryParams]="{ view: 'mine' }" replaceUrl>{{ store.l('My reports', 'Meine Meldungen') }}</a></div>
      </main>
    } @else {
      <main class="t-flow" [class.start]="step() === 'area'">
        <div class="t-pickcol" [class.t-wide-only]="step() !== 'area'">
          <a class="t-ctx" routerLink="/test/setups" [queryParams]="{ back: '/test/problems/new' }">{{ store.setupName(store.setup()) }} <b>{{ store.l('Switch', 'Wechseln') }}</b></a>
          <h1>{{ store.l('What is wrong?', 'Wo klemmt es?') }}</h1>
          <div class="t-tiles">
            @for (a of areas; track a.id) {
              <a class="t-tile" [class.on]="areaId() === a.id" routerLink="/test/problems/new" [queryParams]="{ area: a.id }" (click)="clear()"><i class="bi {{ a.icon }}" aria-hidden="true"></i>{{ store.t(a.label) }}</a>
            }
            <a class="t-tile" [class.on]="areaId() === 'other'" routerLink="/test/problems/new" [queryParams]="{ area: 'other', new: 1 }" (click)="clear()"><i class="bi bi-three-dots" aria-hidden="true"></i>{{ store.l('Something else', 'Etwas anderes') }}</a>
          </div>
        </div>
        @if (step() !== 'area') {
        <div class="t-detail t-card">
        <button type="button" class="t-back" (click)="back()"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</button>
        @switch (step()) {
          @case ('known') {
            <h2>{{ store.l('Is it one of these?', 'Ist es eines davon?') }}</h2>
            <div class="t-list">
              @for (p of known(); track p.id) {
                <a class="t-row" [routerLink]="['/test/problems', p.id]"><span>{{ store.t(p.text) }}<small>{{ store.replies(p.id) }}</small></span><i class="bi bi-chevron-right" aria-hidden="true"></i></a>
              }
            </div>
            <a class="t-btn t-outline" routerLink="/test/problems/new" [queryParams]="{ area: areaId(), new: 1 }">{{ store.l('No, something different', 'Nein, etwas anderes') }}</a>
          }
          @default {
            <h2><label for="t-what">{{ store.l('What happens?', 'Was passiert?') }}</label></h2>
            <form (submit)="send($event)">
              <textarea id="t-what" rows="4" [value]="text()" (input)="typed.set($any($event.target).value)"
                [placeholder]="store.l('One sentence is enough', 'Ein Satz reicht')"></textarea>
              <label class="t-btn t-outline t-file"><i class="bi bi-camera" aria-hidden="true"></i> {{ file() || store.l('Add photo, video or log', 'Foto, Video oder Log anhängen') }}
                <input type="file" (change)="pickFile($event)" /></label>
              <label class="t-check1"><input type="checkbox" [checked]="flight()" (change)="flight.set($any($event.target).checked)" /> <span>{{ store.l('It was dangerous in flight', 'Es war im Flug gefährlich') }}<small>{{ store.l('For example: link or picture lost', 'Zum Beispiel Verbindung oder Bild weg') }}</small></span></label>
              <button class="t-btn t-primary" type="submit" [disabled]="!text().trim() && !file()">{{ store.l('Send', 'Absenden') }}</button>
            </form>
          }
        }
        </div>
        }
        <aside class="t-aside t-card"><app-tester-specs [u]="store.used()!" [title]="store.setupName(store.setup())" back="/test/problems/new" /></aside>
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
  readonly flight = signal(false);
  readonly areaId = computed(() => this.params().get('area') ?? '');
  readonly text = computed(() => this.typed() ?? this.params().get('text') ?? '');
  readonly known = computed(() => this.store.problems().filter(p => p.area === this.areaId()));
  readonly step = computed(() => !this.areaId() ? 'area' : this.params().get('new') || !this.known().length ? 'write' : 'known');

  // Opened directly (no page before this one in the app): go home instead of leaving the site.
  back(): void {
    if (this.router.lastSuccessfulNavigation()?.previousNavigation) this.location.back();
    else this.router.navigate(['/test']);
  }
  clear(): void { this.typed.set(null); this.file.set(''); this.flight.set(false); }
  pickFile(event: Event): void { this.file.set((event.target as HTMLInputElement).files?.[0]?.name ?? ''); }
  send(event: Event): void {
    event.preventDefault();
    const text = this.text().trim();
    if (!text && !this.file()) return;
    this.store.report(AREAS.find(a => a.id === this.areaId())?.id ?? 'ui', text, this.file(), this.flight());
    this.finish();
  }
  private finish(): void { this.done.set(true); window.scrollTo({ top: 0 }); }
}
