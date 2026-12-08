import { Component, ViewEncapsulation, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { TesterStore } from './tester-store';

@Component({
  selector: 'app-tester-shell',
  imports: [RouterOutlet],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './tester.scss',
  template: `
    <div class="tester" [attr.lang]="store.s().lang">
      <div class="t-col">
        <router-outlet />
        <footer class="t-foot">
          <span>{{ store.l('Preview. Nothing is sent.', 'Vorschau. Es wird nichts gesendet.') }}</span>
          <span class="t-foot-links">
            <button type="button" (click)="store.set({ lang: store.s().lang === 'de' ? 'en' : 'de' })">{{ store.s().lang === 'de' ? 'English' : 'Deutsch' }}</button>
            @if (store.s().name) {
              <button type="button" (click)="restart()">{{ store.l('Start over', 'Neu anfangen') }}</button>
            }
          </span>
        </footer>
      </div>
    </div>`,
})
export class TesterShell {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  restart(): void { this.store.reset(); this.router.navigate(['/test/join']); }
}
