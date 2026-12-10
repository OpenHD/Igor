import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TesterStore } from '../tester-store';

/** What the team asks testers to do, and what came back: two views of one tab. */
@Component({
  selector: 'app-team-tests',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <nav class="w-subtabs" [attr.aria-label]="t.l('Tests', 'Tests')">
      <a routerLink="/test/team/tests" routerLinkActive #a="routerLinkActive" [routerLinkActiveOptions]="{ exact: true }" [attr.aria-current]="a.isActive ? 'page' : null"><i class="bi bi-crosshair" aria-hidden="true"></i>&nbsp;{{ t.l('Requests', 'Aufträge') }}</a>
      <a routerLink="/test/team/tests/results" routerLinkActive #b="routerLinkActive" [attr.aria-current]="b.isActive ? 'page' : null"><i class="bi bi-graph-up" aria-hidden="true"></i>&nbsp;{{ t.l('Results', 'Messwerte') }}</a>
    </nav>
    <router-outlet />`,
})
export class TeamTests { readonly t = inject(TesterStore); }
