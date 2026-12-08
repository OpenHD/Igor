import { Component, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterSpecs } from './tester-specs';
import { TesterStore } from './tester-store';

@Component({
  selector: 'app-tester-setups',
  imports: [RouterLink, TesterSpecs],
  template: `
    <main>
      <div class="t-head"><h1>Hangar <small>{{ store.l('Your setups', 'Deine Aufbauten') }}</small></h1>
        <a class="t-btn t-primary" routerLink="/test/setups/new"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ store.l('New setup', 'Neuer Aufbau') }}</a></div>
      <div class="t-cards">
        @for (x of store.s().setups; track x.id) {
          <article class="t-card" [class.on]="x.id === store.setup().id">
            <app-tester-specs [u]="store.parts(x)" [title]="store.setupName(x)" />
            <div class="t-cardfoot">
              <button type="button" class="t-btn" [class.t-primary]="x.id !== store.setup().id" [class.t-second]="x.id === store.setup().id" [attr.aria-pressed]="x.id === store.setup().id" [attr.aria-label]="store.l('Use', 'Benutzen') + ': ' + store.setupName(x)" (click)="pick(x.id)">
                @if (x.id === store.setup().id) { <i class="bi bi-check-lg" aria-hidden="true"></i> {{ store.l('In use', 'In Benutzung') }} } @else { {{ store.l('Use', 'Benutzen') }} }</button>
              <a class="t-btn t-second" [routerLink]="['/test/setups', x.id]" [attr.aria-label]="store.l('Edit', 'Bearbeiten') + ': ' + store.setupName(x)"><i class="bi bi-pencil" aria-hidden="true"></i> {{ store.l('Edit', 'Bearbeiten') }}</a>
            </div>
          </article>
        }
      </div>
    </main>`,
})
export class TesterSetups {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  // Only known pages, never an address from the link itself.
  readonly back = ['/test/problems/new', '/test/measure'].find(p => p === inject(ActivatedRoute).snapshot.queryParamMap.get('back')) ?? '/test';
  pick(id: string): void { this.store.set({ active: id }); this.router.navigate([this.back]); }
}
